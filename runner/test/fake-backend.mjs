import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

// An in-process stand-in for the Legan backend's runner protocol (LEGAN-BETA-ARCHITECTURE.md, "The runner protocol"),
// with the rules the runner depends on: pairing codes are single use, a revoked token gets 401, a claim gives a lease
// that each event batch renews, (run, seq) is unique so a resent batch changes nothing, a lost lease answers
// 409 lease_lost, and the same run, path and content uploaded twice gives the same file id.
// Faults for tests: dropEvents('before' | 'after') cuts the connection of the next event post before or after
// saving it, loseLease(runId), revoke(), askStop(runId, { via }).
export async function fakeBackend({ holdMs = 25000, leaseMs = 60000 } = {}) {
  const codes = new Map()
  const tokens = new Map()
  const machines = new Map()
  const runs = new Map()
  const files = new Map()
  const artifacts = new Map()
  const commands = []
  const waiters = new Set()
  const drops = []
  const log = []
  const listeners = new Set()
  let ids = 0
  const id = prefix => `${prefix}_${String(++ids).padStart(4, '0')}`

  const wake = () => { for (const w of waiters) w(); waiters.clear() }
  const changed = () => { for (const l of listeners) l() }

  function machineOf(req) {
    const token = req.headers.authorization?.replace(/^Bearer /, '')
    const machineId = tokens.get(token)
    return machineId && !machines.get(machineId).revoked ? machineId : null
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x')
    const parts = url.pathname.split('/').filter(Boolean)
    const route = `${req.method} /${parts.map((p, i) => (i === 3 && parts[2] === 'runs') || (i === 5 && parts[4] === 'inputs') ? ':' : p).join('/')}`
    const raw = await read(req)
    const json = () => { try { return JSON.parse(raw.toString('utf8')) } catch { return {} } }

    if (route === 'POST /api/runner/pair') {
      const { code, name, os } = json()
      if (!codes.has(code) || codes.get(code).used) return send(res, 400, error('pairing_code_invalid', 'That pairing code is not valid.'))
      codes.get(code).used = true
      const machineId = id('mch')
      const token = randomBytes(32).toString('base64url')
      tokens.set(token, machineId)
      machines.set(machineId, { id: machineId, name, os, revoked: false, polls: 0, agents: [] })
      return send(res, 200, { token, machineId })
    }
    const machineId = machineOf(req)
    log.push({ route, machineId, at: Date.now() })
    if (!machineId) return send(res, 401, error('unauthorized', 'Sign in again.'))
    const machine = machines.get(machineId)

    if (route === 'GET /api/runner/me') return send(res, 200, { machineId, name: machine.name })

    if (route === 'POST /api/runner/poll') {
      const { agents, running } = json()
      Object.assign(machine, { agents, running, polls: machine.polls + 1, seenAt: Date.now() })
      changed()
      if (!commands.length) await new Promise(ok => { waiters.add(ok); setTimeout(ok, holdMs) })
      const out = commands.splice(0)
      for (const command of out) {
        if (command.type !== 'run') continue
        const run = runs.get(command.run.id)
        Object.assign(run, { status: 'running', leaseUntil: Date.now() + leaseMs, machineId })
      }
      changed()
      return send(res, 200, { commands: out })
    }

    const run = runs.get(parts[3])
    if (!run || run.machineId !== machineId) return send(res, 404, error('not_found', 'No such run.'))

    if (route === 'POST /api/runner/runs/:/events') {
      const { leaseToken, events = [] } = json()
      const drop = drops.shift()
      if (drop === 'before') return req.socket.destroy()
      if (leaseToken !== run.leaseToken || run.status === 'lost' || Date.now() > run.leaseUntil) {
        if (run.status === 'running' || run.status === 'stopping') run.status = 'lost'
        run.refused++
        changed()
        return send(res, 409, error('lease_lost', 'This run’s lease is gone.'))
      }
      run.posts++
      run.leaseUntil = Date.now() + leaseMs
      for (const event of events) {
        if (run.events.has(event.seq)) { run.duplicates++; continue }
        run.events.set(event.seq, event)
        log.push({ route: 'event', runId: run.id, seq: event.seq, type: event.type, at: Date.now() })
        if (['done', 'failed', 'stopped', 'question'].includes(event.type)) run.status = event.type === 'question' ? 'waiting_input' : event.type
        for (const hook of run.onEvent) hook(event)
      }
      changed()
      if (drop === 'after') return req.socket.destroy()
      return send(res, 200, run.status === 'stopping' && run.stopVia !== 'poll' ? { stop: true } : {})
    }

    if (route === 'GET /api/runner/runs/:/inputs/:') {
      const input = run.spec.inputs.find(i => i.fileId === parts[5])
      if (!input) return send(res, 404, error('not_found', 'No such input.'))
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      return res.end(files.get(input.fileId).bytes)
    }

    if (route === 'POST /api/runner/runs/:/artifacts') {
      const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body: raw }).formData()
      if (form.get('leaseToken') !== run.leaseToken || run.status === 'lost') return send(res, 409, error('lease_lost', 'This run’s lease is gone.'))
      const path = form.get('path')
      const bytes = Buffer.from(await form.get('file').arrayBuffer())
      const key = `${run.id}:${path}:${createHash('sha256').update(bytes).digest('hex')}`
      if (!artifacts.has(key)) {
        const fileId = id('fil')
        artifacts.set(key, fileId)
        files.set(fileId, { name: path, bytes })
      }
      const fileId = artifacts.get(key)
      run.uploads.push({ path, fileId })
      log.push({ route: 'artifact', runId: run.id, path, fileId, at: Date.now() })
      changed()
      return send(res, 200, { fileId })
    }
    send(res, 404, error('not_found', 'Unknown endpoint.'))
  }

  const server = createServer((req, res) => handle(req, res).catch(e => send(res, 500, error('internal', e.message))))
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${server.address().port}`

  // Resolves once check() is true, checked after every change the backend sees.
  function until(check, ms = 15000, label = 'a backend change') {
    return new Promise((ok, no) => {
      const test = () => {
        const value = check()
        if (!value) return
        listeners.delete(test); clearTimeout(timer); ok(value)
      }
      const timer = setTimeout(() => { listeners.delete(test); no(new Error(`Timed out waiting for ${label}`)) }, ms)
      listeners.add(test)
      test()
    })
  }

  return {
    url, log, machines, runs, files,
    pairingCode() {
      const code = randomBytes(4).toString('hex').toUpperCase()
      codes.set(code, { used: false })
      return code
    },
    addFile(name, content) {
      const fileId = id('fil')
      files.set(fileId, { name, bytes: Buffer.from(content) })
      return fileId
    },
    // Saves a run and hands it to the next poll. The spec is the protocol's run, minus id and leaseToken.
    queueRun(spec) {
      const run = {
        id: spec.id ?? id('run'), leaseToken: randomBytes(16).toString('hex'), status: 'queued',
        events: new Map(), uploads: [], duplicates: 0, posts: 0, refused: 0, onEvent: [],
      }
      run.spec = { id: run.id, leaseToken: run.leaseToken, sessionId: 'ses_1', agent: 'claude', model: null, folder: 'work-1', inputs: [], ...spec }
      runs.set(run.id, run)
      commands.push({ type: 'run', run: run.spec })
      wake()
      return run
    },
    askStop(runId, { via = 'poll' } = {}) {
      const run = runs.get(runId)
      if (run.status === 'queued') { run.status = 'stopped'; return }
      run.status = 'stopping'
      run.stopVia = via
      if (via === 'poll') { commands.push({ type: 'stop', runId }); wake() }
      changed()
    },
    loseLease(runId) { runs.get(runId).status = 'lost'; changed() },
    revoke() { for (const m of machines.values()) m.revoked = true; wake(); changed() },
    dropEvents(when) { drops.push(when) },
    events: runId => [...runs.get(runId).events.values()].sort((a, b) => a.seq - b.seq),
    until,
    settled: (runId, ms) => until(() => ['done', 'failed', 'stopped', 'waiting_input'].includes(runs.get(runId).status) && runs.get(runId), ms, `run ${runId} to settle`),
    close: () => { wake(); server.closeAllConnections(); return new Promise(ok => server.close(ok)) },
  }
}

const error = (code, message) => ({ error: { code, message } })
function send(res, status, body) {
  if (res.headersSent || res.destroyed) return
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
async function read(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}
