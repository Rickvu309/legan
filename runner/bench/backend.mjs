import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const now = () => performance.timeOrigin + performance.now()
const TERMINAL = new Set(['done', 'failed', 'stopped', 'question'])

const TOOLS = { path: '/api/runs/tools', token: 'bench-tools', allow: ['mcp__legan__find_chats'] }

export async function benchBackend({ holdMs = 25000, tools = null } = {}) {
  const token = randomBytes(24).toString('base64url')
  const machineId = 'mch_bench'
  const requests = []
  const runs = new Map()
  const commands = []
  const waiters = new Set()
  const listeners = new Set()
  const machine = { agents: [], polls: [] }
  let ids = 0

  const wake = () => { for (const w of waiters) w(); waiters.clear() }
  const changed = () => { for (const l of listeners) l() }

  async function handle(req, res, entry) {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks)
    entry.bytesIn = raw.length + headerBytes(req)
    const send = (status, body, type = 'application/json') => {
      const bytes = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
      entry.status = status
      entry.bytesOut = bytes.length
      res.writeHead(status, { 'content-type': type, 'content-length': bytes.length })
      res.end(bytes)
      entry.end = now()
    }
    const refuse = (status, code) => send(status, { error: { code, message: `The bench refused this: ${code}.` } })
    if (req.url === TOOLS.path) {
      entry.route = 'tools'
      if (tools === 'refuses') return req.socket.destroy()
      if (tools === 'silent') return
      const { id, method } = JSON.parse(raw.toString('utf8'))
      return send(200, { jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: 'find_chats' }] } : {} })
    }
    if (req.headers.authorization !== `Bearer ${token}`) return refuse(401, 'device_unauthorized')
    const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean)
    const json = () => { try { return JSON.parse(raw.toString('utf8')) } catch { return {} } }

    if (req.method === 'GET' && parts.join('/') === 'api/runner/me') {
      entry.route = 'me'
      return send(200, { machineId, name: 'bench' })
    }
    if (req.method === 'POST' && parts.join('/') === 'api/runner/poll') {
      entry.route = 'poll'
      const body = json()
      machine.agents = body.agents ?? []
      machine.polls.push({ at: entry.arrive, running: body.running ?? [] })
      changed()
      if (!commands.length) await new Promise(ok => { waiters.add(ok); setTimeout(ok, holdMs).unref() })
      const out = commands.splice(0)
      const at = now()
      for (const c of out) Object.assign(runs.get(c.run.id), { status: 'running', claimAt: at })
      send(200, { commands: out })
      changed()
      return
    }
    const run = runs.get(parts[3])
    entry.runId = run?.id
    if (!run) return refuse(404, 'not_found')
    if (req.method === 'POST' && parts[4] === 'events') {
      entry.route = 'events'
      const { leaseToken, events = [] } = json()
      if (leaseToken !== run.leaseToken) return refuse(409, 'lease_lost')
      run.posts.push({ arrive: entry.arrive, count: events.length })
      for (const event of events) {
        if (run.events.has(event.seq)) { run.duplicates++; continue }
        run.events.set(event.seq, { ...event, arrive: entry.arrive })
        if (TERMINAL.has(event.type)) run.status = event.type
      }
      send(200, {})
      changed()
      return
    }
    if (req.method === 'GET' && parts[4] === 'inputs') {
      entry.route = 'input'
      const input = run.files.get(parts[5])
      if (!input) return refuse(404, 'not_found')
      return send(200, input.bytes, 'application/octet-stream')
    }
    if (req.method === 'POST' && parts[4] === 'artifacts') {
      entry.route = 'artifact'
      const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body: raw }).formData()
      if (form.get('leaseToken') !== run.leaseToken) return refuse(409, 'lease_lost')
      const bytes = Buffer.from(await form.get('file').arrayBuffer())
      const fileId = `fil_out_${++ids}`
      run.uploads.push({ path: form.get('path'), fileId, bytes, arrive: entry.arrive })
      send(200, { fileId })
      changed()
      return
    }
    refuse(404, 'not_found')
  }

  const server = createServer((req, res) => {
    const entry = { arrive: now(), method: req.method, url: req.url, route: 'other', status: 0, bytesIn: 0, bytesOut: 0 }
    requests.push(entry)
    handle(req, res, entry).catch(error => {
      entry.status = 500
      entry.error = error.message
      if (!res.headersSent) res.writeHead(500).end()
    })
  })
  server.keepAliveTimeout = 60000
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${server.address().port}`

  function until(check, ms, label) {
    return new Promise((ok, no) => {
      const test = () => {
        const value = check()
        if (!value) return
        listeners.delete(test)
        clearTimeout(timer)
        ok(value)
      }
      const timer = setTimeout(() => { listeners.delete(test); no(new Error(`Timed out after ${ms} ms waiting for ${label}`)) }, ms)
      listeners.add(test)
      test()
    })
  }

  return {
    url, token, machineId, requests, runs, machine, until,
    queueRun({ prompt, agent = 'claude', folder, inputs = [], model = null, resumeSessionId = null }) {
      const id = `run_${++ids}`
      const files = new Map(inputs.map((input, i) => [`fil_in_${i + 1}`, input]))
      const run = {
        id, leaseToken: randomBytes(16).toString('hex'), status: 'queued', queuedAt: now(), files,
        events: new Map(), posts: [], uploads: [], duplicates: 0,
      }
      runs.set(id, run)
      commands.push({ type: 'run', run: { id, leaseToken: run.leaseToken, agent, model, folder, prompt, resumeSessionId, ...(tools && { tools: TOOLS }), streams: ['textDelta', 'writeDelta'], inputs: [...files].map(([fileId, f]) => ({ fileId, path: f.path })) } })
      wake()
      return run
    },
    events: id => [...runs.get(id).events.values()].sort((a, b) => a.seq - b.seq),
    close: () => { wake(); server.closeAllConnections(); return new Promise(ok => server.close(ok)) },
  }
}

const headerBytes = req => req.rawHeaders.reduce((sum, h) => sum + h.length + 2, 0) + req.method.length + req.url.length + 12
