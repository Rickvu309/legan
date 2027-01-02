import { execFileSync, fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { percentile } from './score.mjs'

const now = () => performance.timeOrigin + performance.now()
const ROOT = resolve(import.meta.dirname, '..', '..')
const ENDED = new Set(['done', 'failed', 'stopped', 'waiting_input', 'lost'])

export const E2E_ROWS = [
  ['claimToSpawn', 'claim → agent spawned', 'ms'],
  ['screenStarted', 'send → started on screen', 'ms'],
  ['screenFirstStep', 'send → first step on screen', 'ms'],
  ['screenFirstText', 'send → first text on screen', 'ms'],
  ['screenDone', 'send → done on screen', 'ms'],
  ['lineToPostP50', 'agent line → runner POST p50', 'ms'],
  ['postToStreamP50', 'runner POST → stream change p50', 'ms'],
  ['postToStreamP95', 'runner POST → stream change p95', 'ms'],
  ['lineToStreamP50', 'agent line → stream change p50', 'ms'],
  ['lineToStreamMax', 'agent line → stream change max', 'ms'],
  ['streamToFetchedP50', 'stream change → events fetched p50', 'ms'],
  ['lineToScreenP50', 'agent line → on screen p50', 'ms'],
  ['lineToScreenP95', 'agent line → on screen p95', 'ms'],
  ['lineToScreenMax', 'agent line → on screen max', 'ms'],
  ['resultToDone', 'agent result line → done on screen', 'ms'],
  ['exitToDone', 'agent exit → done on screen', 'ms'],
  ['posts', 'event POSTs', ''],
  ['events', 'events on screen', ''],
  ['eventsExpected', 'events expected', ''],
  ['errors', 'errors', ''],
  ['work', 'result files on server', ''],
]

const up = args => JSON.parse(execFileSync(process.execPath, ['ci/dev.mjs', 'up', ...args, '--json'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim().split('\n').at(-1))

const cookieOf = file => {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(l => l && (!l.startsWith('#') || l.startsWith('#HttpOnly_')))
      .map(l => l.split('\t')).filter(f => f.length >= 7).map(f => `${f[5]}=${f[6]}`).join('; ')
  } catch {
    return ''
  }
}

export async function stackUp(account = 'bench@example.com') {
  const info = up([])
  const cookie = cookieOf(join(ROOT, '.legan', 'cookie'))
  const res = cookie && await fetch(`${info.site}/api/machines`, { headers: { cookie, origin: info.site }, signal: AbortSignal.timeout(30_000) })
  if (res?.ok) return { site: info.site, cookie }
  const signed = up(['--account', account])
  return { site: signed.site, cookie: cookieOf(signed.cookie) }
}

export function openStack({ site, cookie }) {
  const self = { site }
  const headers = extra => ({ cookie, origin: site, ...extra })
  async function call(method, path, body, extra = {}, { signal } = {}) {
    const json = body !== undefined && !(body instanceof FormData)
    const signals = [AbortSignal.timeout(30_000), signal].filter(Boolean)
    const res = await fetch(site + path, { method, headers: headers({ ...(json && { 'content-type': 'application/json' }), ...extra }), body: json ? JSON.stringify(body) : body, signal: AbortSignal.any(signals) })
    const text = await res.text()
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${text.slice(0, 300)}`)
    return text ? JSON.parse(text) : {}
  }
  const watchers = new Set()
  const stream = { cursor: 0, ready: false, abort: new AbortController() }
  const readyOnce = new Promise((ok, no) => {
    void (async () => {
      const res = await fetch(`${site}/api/sync/stream?after=0`, { headers: headers({ accept: 'text/event-stream' }), signal: stream.abort.signal })
      if (!res.ok) return no(new Error(`The change stream answered ${res.status}.`))
      const decoder = new TextDecoder()
      let buffer = ''
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true })
        let end
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const at = now()
          const type = /^event: (.*)$/m.exec(block)?.[1]
          const data = /^data: (.*)$/m.exec(block)?.[1]
          if (type === 'ready') { stream.ready = true; ok() }
          if (type === 'change' && data) for (const w of watchers) w(JSON.parse(data), at)
        }
      }
    })().catch(error => { if (!stream.abort.signal.aborted) no(error) })
  })
  return Object.assign(self, {
    call,
    ready: () => readyOnce,
    watch: fn => { watchers.add(fn); return () => watchers.delete(fn) },
    close: () => stream.abort.abort(),
    async upload(path, bytes) {
      const form = new FormData()
      form.set('file', new Blob([bytes]), path.split('/').at(-1))
      return (await call('POST', '/api/files', form)).id
    },
  })
}

export async function e2eOnce({ stack, runnerDir, timeline, timelineFile, eventLines, bins, inputs }) {
  const scratch = mkdtempSync(join(tmpdir(), 'legan-bench-e2e-'))
  const home = join(scratch, 'home')
  const agentLog = join(scratch, 'agent.json')
  let child
  let machineId
  const stop = []
  const pullAbort = new AbortController()
  try {
    const [{ createApi }, { legan }] = await Promise.all(['api.mjs', 'home.mjs'].map(f => import(pathToFileURL(join(runnerDir, f)).href)))
    const { code } = await stack.call('POST', '/api/machines/pairing', {})
    const server = stack.site
    const paired = await createApi({ server }).pair({ code, name: 'bench', os: 'Linux' })
    machineId = paired.machineId
    let accountReady = false
    stop.push(stack.watch(change => {
      if (change.collection === 'agentAccounts' && !change.deleted && change.data?.machine === machineId && change.data?.agent === timeline.agent && change.data?.state === 'ready') accountReady = true
    }))
    legan(home).writeConfig({ server, machineId, name: 'bench', token: paired.token })
    const fakes = bins(scratch, { LEGAN_BENCH_TIMELINE: timelineFile, LEGAN_BENCH_LOG: agentLog })
    child = fork(join(import.meta.dirname, 'runner-child.mjs'), [resolve(runnerDir), home, fakes.claude, fakes.codex], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000) })
    const message = type => new Promise((ok, no) => {
      const on = m => { if (m.type === type) { child.off('message', on); ok(m) } }
      child.on('message', on)
      child.once('exit', c => no(new Error(`The runner exited (${c}) before "${type}": ${stderr}`)))
    })
    await message('ready')
    for (const end = performance.now() + 30000; ; await sleep(100)) {
      const { computers = [] } = await stack.call('GET', '/api/machines')
      if (accountReady && computers.some(m => m.id === machineId && m.status === 'online' && m.agents?.length)) break
      if (performance.now() > end) throw new Error('The runner did not come online with its agents within 30 s.')
    }
    const files = []
    for (const input of inputs) files.push({ fileId: await stack.upload(input.path, input.bytes) })

    const seen = { stream: new Map(), screen: new Map(), state: null, stateAt: null, events: [], record: null }
    let runId = null
    let have = 0
    let fetching = false
    let wanted = 0
    let streamed = 0
    let tailing = false
    const pull = async () => {
      if (fetching) return
      fetching = true
      try {
        while (!pullAbort.signal.aborted && (tailing || have < wanted)) {
          const page = await stack.call('GET', `/api/runs/${runId}/events?after=${have}&wait=1`, undefined, {}, { signal: pullAbort.signal })
          const at = now()
          let added = false
          for (const e of (page.events ?? []).sort((a, b) => a.seq - b.seq)) {
            if (e.seq <= have) continue
            seen.events.push(e)
            seen.screen.set(e.seq, at)
            have = e.seq
            added = true
          }
          if (typeof page.lastSeq === 'number' && page.lastSeq > wanted) wanted = page.lastSeq
          tailing = page.live === true
          if (!added && !tailing) break
        }
      } catch (error) {
        if (!pullAbort.signal.aborted) throw error
      } finally {
        fetching = false
      }
    }
    const backlog = []
    const onChange = (change, at) => {
      if (!runId) return backlog.push([change, at])
      if (change.id !== runId && change.data?.id !== runId) return
      seen.record = change.data ?? seen.record
      const last = Number(change.data?.events) || 0
      for (let s = streamed + 1; s <= last; s++) seen.stream.set(s, at)
      if (last > streamed) streamed = last
      if (last > wanted) { wanted = last; void pull() }
      if (ENDED.has(change.data?.state) && !seen.state) { seen.state = change.data.state; seen.stateAt = at }
    }
    stop.push(stack.watch(onChange))
    child.send({ type: 'mark', name: 'queue' })
    const queuedAt = now()
    const { run } = await stack.call('POST', '/api/runs', { requestId: `bench-${randomBytes(6).toString('hex')}`, sessionId: `bench-${randomBytes(6).toString('hex')}`, agent: timeline.agent, model: timeline.model, machineId, pick: { agent: timeline.agent, model: timeline.model, machine: machineId }, message: timeline.prompt, files })
    runId = run.id
    for (const [change, at] of backlog.splice(0)) onChange(change, at)
    const deadline = performance.now() + timeline.exitMs + 90000
    const onScreen = () => seen.state && have >= wanted && !fetching
    while (!onScreen()) {
      if (performance.now() > deadline) throw new Error(`Run ${runId} did not end on screen: ${stderr}`)
      await sleep(20)
    }
    const report = message('report')
    child.send({ type: 'report' })
    const { posts } = await report
    const agent = JSON.parse(readFileSync(agentLog, 'utf8'))
    const final = (await stack.call('GET', `/api/runs/${runId}`)).run
    return scoreE2e({ queuedAt, claimAt: final.claimedAt ? Date.parse(final.claimedAt) : null, agent, posts, seen, eventLines, expectedFiles: timeline.files ?? {}, final })
  } finally {
    pullAbort.abort()
    for (const s of stop) s()
    if (child && child.exitCode === null) {
      const exited = new Promise(ok => child.once('exit', ok))
      child.send({ type: 'close' })
      await Promise.race([exited, sleep(10000, null, { ref: false })])
      if (child.exitCode === null) child.kill('SIGKILL')
    }
    if (machineId) await stack.call('DELETE', `/api/machines/${machineId}`, undefined, { 'content-type': 'application/json' }).catch(() => {})
    rmSync(scratch, { recursive: true, force: true })
  }
}

export function scoreE2e({ queuedAt, claimAt, agent, posts, seen, eventLines, expectedFiles, final }) {
  const live = seen.events.filter(e => !['done', 'failed', 'stopped', 'question', 'textDelta', 'writeDelta'].includes(e.type))
  const postOf = seq => posts.find(p => p.seqs.includes(seq))?.at
  const pairs = live.slice(0, eventLines.length).map((e, k) => ({ line: agent.emitted[eventLines[k]], post: postOf(e.seq), stream: seen.stream.get(e.seq), screen: seen.screen.get(e.seq) }))
  const diffs = (a, b) => pairs.map(p => p[b] - p[a]).filter(Number.isFinite)
  const firstOn = types => { const e = live.find(x => types.includes(x.type)); return e ? seen.screen.get(e.seq) - queuedAt : null }
  const lineToStream = diffs('line', 'stream')
  const lineToScreen = diffs('line', 'screen')
  const endEvent = seen.events.find(e => ['done', 'failed', 'stopped', 'question'].includes(e.type))
  const doneAt = endEvent ? seen.screen.get(endEvent.seq) : seen.stateAt
  return {
    status: final.state,
    claimToSpawn: claimAt ? agent.start - claimAt : null,
    screenStarted: firstOn(['started']),
    screenFirstStep: firstOn(['step', 'plan']),
    screenFirstText: firstOn(['text']),
    screenDone: doneAt - queuedAt,
    lineToPostP50: percentile(diffs('line', 'post'), 50),
    postToStreamP50: percentile(diffs('post', 'stream'), 50),
    postToStreamP95: percentile(diffs('post', 'stream'), 95),
    lineToStreamP50: percentile(lineToStream, 50),
    lineToStreamMax: lineToStream.length ? Math.max(...lineToStream) : null,
    streamToFetchedP50: percentile(diffs('stream', 'screen'), 50),
    lineToScreenP50: percentile(lineToScreen, 50),
    lineToScreenP95: percentile(lineToScreen, 95),
    lineToScreenMax: lineToScreen.length ? Math.max(...lineToScreen) : null,
    resultToDone: eventLines.end != null ? doneAt - agent.emitted[eventLines.end] : null,
    exitToDone: doneAt - agent.exitAt,
    posts: posts.length,
    events: seen.events.length,
    eventsExpected: eventLines.length + 1,
    errors: (final.state === 'done' ? 0 : 1),
    work: (final.files ?? []).filter(f => Object.hasOwn(expectedFiles, f.path)).length,
  }
}
