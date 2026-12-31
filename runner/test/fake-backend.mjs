import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { subscribe } from 'node:diagnostics_channel'
import { createServer } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import { pollReport } from '../report.mjs'

const unnamed = new Set()
const allNamed = () => {
  const paths = [...unnamed]
  unnamed.clear()
  assert.deepEqual(paths, [], 'a new report field must be named in runner/report.mjs')
}
subscribe('legan.report.unnamed', path => unnamed.add(path))
process.on('exit', allNamed)

export async function fakeBackend({ beatMs = 0, buffered = false, holdMs = 25000, leaseMs = 60000, transferMs = 0, cutUploads = 0, cutInputs = 0, cutDraft = null, newest, sameAccount = true, signs = true, me = {}, joins = true, hears = true, stopAgainMs = 10_000, knownAgents = null, refusesAgent = null, answersHeld = false, answersTools = null, onArtifact = () => {}, onSending = () => {} } = {}) {
  const hub = fakeHub(() => { wake(); changed() })
  const codes = new Map()
  const tokens = new Map()
  const machines = new Map()
  const runs = new Map()
  const files = new Map()
  const artifacts = new Map()
  const commands = []
  const asked = new Map()
  const waiters = new Set()
  let loseStop = false
  const drops = []
  const pollModes = []
  const unlisted = []
  const pollTimes = []
  const naming = []
  const given = []
  let lookGivenAt = null
  const log = []
  const listeners = new Set()
  const answers = { hold: null }
  let forgetting = null
  const stranger = { now: null, sent: [] }
  const grants = { asked: [], refuse: {}, answer: () => ({}) }
  const unfinished = { asked: [], refuse: null, lose: () => false }
  const transfers = { input: { now: 0, peak: 0, held: null }, artifact: { now: 0, peak: 0, held: null } }
  const busy = async (kind, work) => {
    const count = transfers[kind]
    count.peak = Math.max(count.peak, ++count.now)
    changed()
    try {
      await count.held
      await new Promise(ok => setTimeout(ok, transferMs))
      return await work()
    } finally {
      count.now--
    }
  }
  let ids = 0
  const id = prefix => `${prefix}_${String(++ids).padStart(4, '0')}`

  const wake = () => { for (const w of waiters) w(); waiters.clear() }
  const changed = () => { for (const l of listeners) l() }

  function machineOf(req) {
    const token = req.headers.authorization?.replace(/^Bearer /, '')
    const machineId = tokens.get(token)
    return machineId && !machines.get(machineId).revoked ? machineId : null
  }

  async function codeAnswer(res, asked) {
    grants.asked.push(asked)
    changed()
    if (grants.refuse[asked.step]) return send(res, 403, error(...grants.refuse[asked.step]))
    return send(res, 200, await grants.answer(asked))
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x')
    const parts = url.pathname.split('/').filter(Boolean)
    const route = `${req.method} /${parts.map((p, i) => (i === 3 && parts[2] === 'runs') || (i === 5 && parts[4] === 'inputs') ? ':' : p).join('/')}`
    if (route === 'POST /api/runner/runs/:/artifacts') onSending()
    const raw = await read(req)
    const json = () => { try { return JSON.parse(raw.toString('utf8')) } catch { return {} } }

    if (answersTools && url.pathname === '/api/runs/tools') return answersTools(json(), req, res)
    if (stranger.now?.only.test(route)) {
      const { status, to, type, headers, body = '' } = stranger.now
      stranger.sent.push(route)
      changed()
      res.writeHead(status, { ...(to && { location: to + req.url }), ...(type && { 'content-type': type }), ...headers })
      return res.end(body)
    }
    if (signs) res.setHeader('x-legan-answer', '1')

    if (route === 'POST /api/runner/pair') {
      const { code, name, os, previousToken } = json()
      if (!codes.has(code) || codes.get(code).used) return send(res, 400, error('pairing_code_invalid', 'That pairing code is not valid.'))
      codes.get(code).used = true
      const earlier = machines.get(tokens.get(previousToken))
      if (earlier) { earlier.revoked = true; wake() }
      const machineId = id('mch')
      const token = `_${randomBytes(32).toString('base64url')}`
      tokens.set(token, machineId)
      machines.set(machineId, { id: machineId, name, os, revoked: false, polls: 0, agents: [] })
      return send(res, 200, { token, machineId, ...(sameAccount !== undefined && { sameAccount: earlier ? sameAccount : false }) })
    }
    const machineId = machineOf(req)
    log.push({ route, machineId, at: Date.now(), line: req.socket.remotePort })
    if (!machineId) return send(res, 401, error('device_unauthorized', 'This computer is not linked to Legan, or it was removed.'))
    const machine = machines.get(machineId)

    if (route === 'GET /api/runner/me') return send(res, 200, { machineId, name: machine.name, ...me })
    if (route === 'DELETE /api/runner/me') {
      await forgetting
      machine.revoked = true
      machine.forgotten = true
      wake()
      changed()
      res.writeHead(204)
      return res.end()
    }

    const hubStep = joins && { 'GET /api/runner/hub': 'wanted', 'POST /api/runner/hub/offer': 'offer', 'POST /api/runner/hub/answer': 'answer', 'POST /api/runner/hub/moved': 'moved' }[route]
    if (hubStep) {
      const body = json()
      hub.asked.push({ step: hubStep, machineId, ...body })
      const fault = hub.faults[hubStep]?.shift()
      if (fault === 'before') return req.socket.destroy()
      if (typeof fault === 'number') return send(res, fault, error('gap', 'Not now.'))
      if (fault?.say) return send(res, 200, fault.say)
      const { status = 200, code, ...answer } = hub[hubStep](machine, body)
      return fault === 'after' ? req.socket.destroy() : send(res, status, code ? error(code, 'Refused.') : answer)
    }

    if (route === 'GET /api/runner/accounts') return send(res, 200, { accounts: machine.connected ?? [] })
    if (route.startsWith('DELETE /api/runner/accounts/')) {
      const agent = route.split('/').at(-1)
      machine.connected = (machine.connected ?? []).map(a => (a.agent === agent ? { ...a, state: 'disconnected' } : a))
      res.writeHead(204)
      return res.end()
    }

    const [, step] = /^POST \/api\/runner\/grants\/(\w+)$/.exec(route) ?? []
    if (step) {
      const asked = { step, machineId, ...json() }
      grants.asked.push(asked)
      changed()
      if (grants.refuse[step]) return send(res, 403, error(...grants.refuse[step]))
      if (step === 'finish') return res.writeHead(204).end()
      return send(res, 200, grants.answer(asked))
    }

    const [, codeStep] = /^POST \/api\/runner\/code\/(\w+)$/.exec(route) ?? []
    if (codeStep) return codeAnswer(res, { step: `code-${codeStep}`, machineId, ...json() })

    if (route === 'POST /api/runner/checks') {
      machine.checks = [...(machine.checks ?? []), json()]
      asked.delete(json().check)
      changed()
      return res.writeHead(204).end()
    }

    if (route === 'POST /api/runner/poll') {
      pollTimes.push(Date.now())
      const { agents, accounts, running, version, repos, commands: runsCommands, closes, proxy, github, looked, left, network, staysOn, checking, hub: hubNow, sources, sourcesHeld, agentsHeld, stopping, looking, silence, notTaken } = json()
      if (!isDeepStrictEqual(pollReport(json(), []), json())) unlisted.push(json())
      machine.told = [...(machine.told ?? []), JSON.stringify({ agents, accounts })]
      const names = agentsHeld?.length && knownAgents ? { agents: knownAgents } : {}
      const refused = !!agents?.some(({ id }) => id === refusesAgent)
      if (agentsHeld?.length || refused) naming.push({ pollNo: pollTimes.length, agentsHeld, refused })
      Object.assign(machine, { agents, accounts, running, version, repos, runsCommands, closes, proxy, github, looked, left, network, staysOn, checking, hub: hubNow, sources, sourcesHeld, agentsHeld, stopping, looking, notTaken, silences: [...(machine.silences ?? []), silence ?? null], polls: machine.polls + 1, seenAt: Date.now() })
      if (sources?.length) machine.named = [...(machine.named ?? []), ...sources.map(({ name }) => name)]
      changed()
      const at = Date.now()
      const pollNo = pollTimes.length
      const tellsHeard = hears && !!stopping
      for (const run of runs.values()) {
        const unheard = run.machineId === machineId && run.status === 'running' && run.claimedAt <= at && !run.events.size && !running?.includes(run.id)
        if (!unheard) continue
        run.leaseToken = randomBytes(16).toString('hex')
        run.spec = { ...run.spec, leaseToken: run.leaseToken }
        run.givenOut++
        commands.push({ type: 'run', run: run.spec })
      }
      for (const run of runs.values()) {
        const again = run.machineId === machineId && run.status === 'stopping' && running?.includes(run.id) && (tellsHeard ? run.stopSentAt < at && !stopping.includes(run.id) : run.stopSentAt <= at - stopAgainMs)
        if (again) commands.push({ type: 'stop', runId: run.id })
      }
      if (looking || (looked && looked.agoMs <= at - lookGivenAt)) lookGivenAt = null
      if (tellsHeard && lookGivenAt !== null) commands.push({ type: 'look' })
      const mode = pollModes.shift()
      if (mode === 'closes') res.once('finish', () => req.socket.destroy())
      if (mode === 'silent') return
      if (refused) return send(res, 400, error('invalid', 'Not this agent.'))
      if (mode?.status) return send(res, mode.status, error('gap', 'Not now.'))
      if (beatMs) res.setHeader('x-legan-poll-beat', String(beatMs))
      let beating
      const mine = ({ run, runId = run?.id }) => (runs.get(runId)?.target ?? machineId) === machineId
      const due = () => [...asked.values()].filter(({ check }) => !checking?.includes(check))
      const hubNews = () => (joins && hubNow && hub.wanted(machine).rev !== hubNow.rev ? { hub: hub.wanted(machine).rev } : {})
      if (!commands.some(mine) && !due().length && !hubNews().hub && !agentsHeld?.some(id => answersHeld || knownAgents?.includes(id))) {
        if (beatMs && !buffered) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.write(' ')
          if (mode === 'quiet') return
          if (mode === 'cut') return setTimeout(() => res.destroy(), 100)
          beating = setInterval(() => res.write(' '), beatMs)
        }
        await new Promise(ok => { waiters.add(ok); res.once('close', ok); setTimeout(ok, holdMs).unref() })
        clearInterval(beating)
        if (res.destroyed) return
      }
      const out = [...commands.filter(mine), ...due()]
      commands.splice(0, commands.length, ...commands.filter(command => !mine(command)))
      for (const command of out) {
        given.push([pollNo, command.type])
        if (command.type === 'look') lookGivenAt = Date.now()
        if (command.type === 'stop') Object.assign(runs.get(command.runId) ?? {}, { stopSentAt: tellsHeard ? at : Date.now() })
        if (command.type !== 'run') continue
        const run = runs.get(command.run.id)
        Object.assign(run, { status: 'running', leaseUntil: Date.now() + leaseMs, machineId, claimedAt: Date.now(), broughtOver: req.socket.remotePort })
      }
      changed()
      if (out.length) await answers.hold
      if (loseStop && out.some(({ type }) => type === 'stop')) {
        loseStop = false
        return res.destroy()
      }
      const answer = { commands: out, ...names, ...hubNews(), ...(newest && { newestRunner: newest }), ...((sourcesHeld || sources?.length) && 'sources' in me && { sources: me.sources }) }
      if (res.headersSent) return res.end(JSON.stringify(answer))
      return send(res, 200, answer)
    }

    const run = runs.get(parts[3])
    if (!run || run.machineId !== machineId) return send(res, 404, error('not_found', 'No such run.'))

    if (route === 'POST /api/runner/runs/:/events') {
      const { leaseToken, events = [] } = json()
      const drop = drops.shift()
      if (drop === 'before') return req.socket.destroy()
      if (drop === 'hang') return
      if (leaseToken !== run.leaseToken || run.status === 'lost' || Date.now() > run.leaseUntil) {
        if (leaseToken === run.leaseToken && (run.status === 'running' || run.status === 'stopping')) run.status = 'lost'
        run.refused++
        changed()
        return send(res, 409, error('lease_lost', 'This run’s lease is gone.'))
      }
      if (events.some(event => Buffer.byteLength(JSON.stringify(event)) > 256 * 1024)) return send(res, 413, error('event_too_large', 'One event is too large.'))
      let fault
      if (run.onPost.some(hook => (fault = hook(events)))) return fault.status ? send(res, fault.status, error(fault.code ?? 'internal', 'Refused.')) : req.socket.destroy()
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

    if (route === 'POST /api/runner/runs/:/code') {
      if (json().leaseToken !== run.leaseToken) return send(res, 409, error('lease_lost', 'This run’s lease is gone.'))
      return codeAnswer(res, { step: 'code', machineId, runId: run.id })
    }

    if (route === 'POST /api/runner/runs/:/unfinished') {
      const { leaseToken, ...told } = json()
      unfinished.asked.push({ run: run.id, at: Date.now(), ...told })
      const answered = () => {
        if (leaseToken !== run.leaseToken) return [409, error('lease_lost', 'This run’s lease is gone.')]
        if (unfinished.refuse) return [403, error(unfinished.refuse, 'Refused.')]
        if (['running', 'stopping'].includes(run.status)) return [409, error('run_going_on', 'It goes on.')]
        if (run.status === 'done' || (run.unfinished?.commit && told.commit && run.unfinished.commit !== told.commit)) return [409, error('unfinished_refused', 'No.')]
        if (told.commit || told.why) run.unfinished ??= told
        return [200, { keep: true }]
      }
      const answer = answered()
      changed()
      return unfinished.lose(told) ? req.socket.destroy() : send(res, ...answer)
    }

    if (route === 'POST /api/runner/runs/:/names') {
      if (json().leaseToken !== run.leaseToken) return send(res, 409, error('lease_lost', 'This run’s lease is gone.'))
      if (!run.spec.names) return send(res, 404, error('not_found', 'Nothing here.'))
      return send(res, 200, { files: run.spec.names })
    }

    if (route === 'GET /api/runner/runs/:/inputs/:') {
      const input = run.spec.inputs.find(i => i.fileId === parts[5])
      if (!input || !files.has(input.fileId)) return send(res, 404, error('not_found', 'No such input.'))
      return busy('input', () => {
        const { bytes } = files.get(input.fileId)
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': bytes.length })
        if (cutInputs-- > 0) return res.write(bytes.subarray(0, 1), () => res.destroy())
        res.end(bytes)
      })
    }

    if (route === 'POST /api/runner/runs/:/artifacts') {
      onArtifact(run)
      if (cutUploads > 0) {
        cutUploads--
        return send(res, 503, error('upload_cut_off', 'The file was cut off on its way here. Send it again.'))
      }
      const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body: raw }).formData()
      if (form.get('leaseToken') !== run.leaseToken || run.status === 'lost') return send(res, 409, error('lease_lost', 'This run’s lease is gone.'))
      const path = form.get('path')
      if (cutDraft && path === cutDraft && form.get('draft')) return send(res, 503, error('upload_cut_off', 'The file was cut off on its way here. Send it again.'))
      const bytes = Buffer.from(await form.get('file').arrayBuffer())
      await busy('artifact', () => {})
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const key = `${run.id}:${path}:${sha256}`
      if (!artifacts.has(key)) {
        const fileId = id('fil')
        artifacts.set(key, fileId)
        files.set(fileId, { name: path, bytes })
      }
      const fileId = artifacts.get(key)
      run.uploads.push({ path, fileId, hint: form.get('sha256'), sha256, ...(form.get('draft') === '1' && { draft: true }) })
      log.push({ route: 'artifact', runId: run.id, path, fileId, at: Date.now() })
      changed()
      return send(res, 200, { fileId, sha256 })
    }
    send(res, 404, error('not_found', 'Unknown endpoint.'))
  }

  const server = createServer((req, res) => handle(req, res).catch(e => send(res, 500, error('internal', e.message))))
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${server.address().port}`

  function until(check, ms = 30000, label = 'a backend change') {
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
    url, log, hub, answers, stranger, grants, unfinished, machines, runs, files, transfers,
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
    input(fileId, path) {
      const { bytes } = files.get(fileId)
      return { fileId, path, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
    },
    downloads: () => log.filter(l => l.route === 'GET /api/runner/runs/:/inputs/:').length,
    queueRun({ target, ...spec }) {
      const run = {
        id: spec.id ?? id('run'), leaseToken: randomBytes(16).toString('hex'), status: 'queued',
        events: new Map(), uploads: [], duplicates: 0, posts: 0, refused: 0, givenOut: 0, onEvent: [], onPost: [], target,
      }
      run.spec = { id: run.id, leaseToken: run.leaseToken, sessionId: 'ses_1', agent: 'claude', model: null, folder: 'work-1', inputs: [], noSkills: false, ...spec }
      runs.set(run.id, run)
      commands.push({ type: 'run', run: run.spec })
      wake()
      return run
    },
    send(command) { commands.push(command); wake() },
    endPolls: wake,
    check(check, source) { asked.set(check, { type: 'check', check, source }); wake() },
    askStop(runId, { via = 'poll', lost = false } = {}) {
      loseStop = lost
      const run = runs.get(runId)
      if (run.status === 'queued') { run.status = 'stopped'; return }
      run.status = 'stopping'
      run.stopVia = via
      if (via === 'poll') { commands.push({ type: 'stop', runId }); wake() }
      changed()
    },
    loseLease(runId) { runs.get(runId).status = 'lost'; changed() },
    revoke() { for (const m of machines.values()) m.revoked = true; wake(); changed() },
    holdTransfers(kind) {
      const { promise, resolve } = Promise.withResolvers()
      transfers[kind].held = promise
      return resolve
    },
    dropEvents(when) { drops.push(when) },
    pollModes, pollTimes, naming, given,
    holdForget() {
      const { promise, resolve } = Promise.withResolvers()
      forgetting = promise
      return resolve
    },
    behave(next) { ({ beatMs, holdMs, newest, cutUploads, sameAccount, knownAgents, refusesAgent } = { beatMs, holdMs, newest, cutUploads, sameAccount, knownAgents, refusesAgent, ...next }) },
    events: runId => [...runs.get(runId).events.values()].sort((a, b) => a.seq - b.seq),
    until,
    settled: (runId, ms) => until(() => ['done', 'failed', 'stopped', 'waiting_input'].includes(runs.get(runId).status) && runs.get(runId), ms, `run ${runId} to settle`),
    async close() {
      wake()
      server.closeAllConnections()
      await new Promise(ok => server.close(ok))
      allNamed()
      assert.deepEqual(unlisted.map(body => pollReport(body, [])), unlisted, 'every field of a poll report is named in report.mjs')
    },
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

function fakeHub(changed) {
  const rows = new Map()
  let ids = 0
  const mine = (machine, id) => { const row = rows.get(id); return row && [row.caller.id, row.hub.id].includes(machine.id) ? row : null }
  const set = (row, next) => {
    if (JSON.stringify(row) !== JSON.stringify({ ...row, ...next })) { Object.assign(row, next); changed() }
    return { join: row.id, state: row.state }
  }
  const at = { address: null }
  return {
    rows, at, asked: [], faults: {},
    press(caller, hub) {
      for (const [id, row] of rows) if (row.caller === caller) rows.delete(id)
      return this.prepare(caller, hub, 'current')
    },
    prepare(caller, hub, place = 'next') {
      const id = `join_${String(++ids).padStart(26, '0')}`
      rows.set(id, { id, caller, hub, place, go: false, state: 'asked', hash: null, address: null, refusal: null })
      changed()
      return rows.get(id)
    },
    change(row, next) { Object.assign(row, next); changed() },
    off: new Map(),
    stop(row) { rows.delete(row.id); changed() },
    move(address) { at.address = address; changed() },
    wanted(machine) {
      const all = [...rows.values()]
      const callers = all.filter(row => row.hub === machine && row.hash).map(row => ({ join: row.id, name: row.caller.name, hash: row.hash, address: row.address, state: row.state }))
      const of = place => all.filter(row => row.caller === machine && row.place === place)
      const half = own => own ? { id: own.id, hub: { name: own.hub.name, address: at.address ?? own.hub.hub?.state?.address ?? '' }, state: own.state, hash: own.hash } : null
      const [next] = of('next')
      const leaving = of('leaving').map(({ id }) => id)
      const own = { callers, join: half(of('current')[0]), ...(next && { next: { ...half(next), go: next.go } }), ...(leaving.length && { leaving }) }
      const off = this.off.get(machine)
      return { rev: createHash('sha256').update(JSON.stringify(own)).digest('hex').slice(0, 32), ...own, ...(off && { off }) }
    },
    moved(machine, { join }) {
      const row = mine(machine, join)
      if (row?.place === 'current') return { join, state: row.state }
      if (!row?.go) return { status: 404, code: 'hub_join_gone' }
      for (const one of rows.values()) if (one.caller === machine && one.place === 'current') one.place = 'leaving'
      Object.assign(row, { place: 'current', go: false })
      changed()
      return { join, state: row.state }
    },
    offer(machine, { join, hash, address }) {
      const row = mine(machine, join)
      if (!row || row.caller !== machine) return { status: 404, code: 'hub_join_gone' }
      if (row.state === 'refused') return { status: 409, code: 'hub_join_refused' }
      if (!/^[0-9a-f]{64}$/.test(hash) || !/^[0-9a-f.:]+$/.test(address)) return { status: 400, code: 'invalid_request' }
      return row.hash === hash && (row.state === 'joined' || row.address === address) ? { join, state: row.state } : set(row, { state: 'offered', hash, address })
    },
    answer(machine, { join, joined, refused }) {
      const row = mine(machine, join)
      if (!row) return { status: 404, code: 'hub_join_gone' }
      if (refused) return row.state === 'refused' ? { join, state: row.state } : set(row, { state: 'refused', hash: null, address: null, refusal: { by: row.hub === machine && (row.caller !== machine || row.state !== 'asked') ? 'hub' : 'caller', reason: refused } })
      if (!joined || row.hub !== machine) return { status: 403, code: 'hub_only' }
      if (row.state === 'refused') return { status: 409, code: 'hub_join_refused' }
      if (row.state === 'asked') return { status: 409, code: 'hub_not_offered' }
      return set(row, { state: 'joined' })
    },
  }
}
