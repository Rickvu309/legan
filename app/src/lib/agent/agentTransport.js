import { AGENT_NAME, TERMINAL } from './agentSession.js'
import { preview } from './agentPreview.js'
import { remoteMode } from '../mode.js'

const API = '/api/worker'

async function call(path, init) {
  const res = await fetch(API + path, init)
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error || `The local worker answered ${res.status}.`)
  }
  return res
}
const post = body => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const task = id => `/tasks/${encodeURIComponent(id)}`
const run = id => `/runs/${encodeURIComponent(id)}`

const local = {
  async start(args) {
    return (await (await call('/runs', post(args))).json()).runId
  },
  subscribe(runId, onEvent) {
    const source = new EventSource(API + run(runId) + '/events')
    source.onmessage = message => {
      const event = JSON.parse(message.data)
      if (TERMINAL.has(event.type)) source.close()
      onEvent(event)
    }
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) onEvent({ type: 'failed', error: 'The local worker lost this run. It may have restarted.' })
    }
    return () => source.close()
  },
  async stop(runId) {
    await call(run(runId) + '/stop', post({}))
  },
  async files(taskId) {
    return (await call(task(taskId) + '/files')).json()
  },
  async readFile(taskId, name) {
    return (await call(task(taskId) + '/file?name=' + encodeURIComponent(name))).text()
  },
}

async function probe(again = false) {
  if (!import.meta.env.DEV) return { available: false }
  try {
    const res = await fetch(API + '/probe' + (again ? '?again' : ''), { signal: AbortSignal.timeout(again ? 30000 : 3000) })
    const info = res.ok && await res.json()
    return info?.available === true ? info : { available: false }
  } catch {
    return { available: false }
  }
}

const notConnected = {
  start: () => Promise.reject(new Error('Legan can’t run work from the web app yet.')),
  subscribe: () => () => {},
  stop: async () => {},
  files: async () => [],
  readFile: async () => '',
}

const probed = probe()
const simulated = Object.entries(AGENT_NAME).map(([id, name]) => ({ id, name, available: true }))
let engineInfo = { kind: 'checking', agents: simulated, defaultAgent: 'claude' }
const listeners = new Set()
const learn = info => {
  engineInfo = info.available
    ? { kind: 'local', agents: info.agents, defaultAgent: info.defaultAgent, computer: info.computer, worker: info.worker }
    : { kind: 'preview', agents: simulated, defaultAgent: 'claude' }
  listeners.forEach(listener => listener())
}
const ready = probed.then(info => {
  learn(info)
  if (info.available) return local
  return remoteMode() ? notConnected : preview
})

export const engine = {
  get: () => engineInfo,
  subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
  async refresh() {
    if (engineInfo.kind !== 'local') return engineInfo
    const info = await probe(true)
    if (info.available) learn(info)
    return engineInfo
  },
}

export const transport = {
  probe: () => probed,
  start: async args => (await ready).start(args),
  subscribe(runId, onEvent) {
    let off = null, cancelled = false
    ready.then(e => { if (!cancelled) off = e.subscribe(runId, onEvent) })
    return () => { cancelled = true; off?.() }
  },
  stop: async runId => (await ready).stop(runId),
  files: async taskId => (await ready).files(taskId),
  readFile: async (taskId, name) => (await ready).readFile(taskId, name),
}
