import type { AgentId } from '../../../../shared/index.ts'
import { AGENT_NAME, TERMINAL } from './agentSession.ts'
import type { Engine, EngineInfo, FolderFile, OnEvent, Probe, StartArgs, WorkerAgent } from './agentPreview.ts'
import { preview } from './agentPreview.ts'
import { remoteMode } from '../mode.ts'

const API = '/api/worker'

async function call(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(API + path, init)
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error || 'Your computer didn’t answer Legan. Check that it’s on, then try again.')
  }
  return res
}
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const task = (id: string): string => `/tasks/${encodeURIComponent(id)}`
const run = (id: string): string => `/runs/${encodeURIComponent(id)}`

const local: Engine = {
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
      if (source.readyState === EventSource.CLOSED) onEvent({ type: 'failed', error: 'Legan lost contact with your computer, so this work stopped. Check that it’s on, then try again.' })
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

async function probe(again = false): Promise<Probe> {
  if (!import.meta.env.DEV) return { available: false }
  try {
    const res = await fetch(API + '/probe' + (again ? '?again' : ''), { signal: AbortSignal.timeout(again ? 30000 : 3000) })
    const info = res.ok && await res.json()
    return info?.available === true ? info : { available: false }
  } catch {
    return { available: false }
  }
}

const notConnected: Engine = {
  start: () => Promise.reject(new Error('Legan can’t run work from the web app yet.')),
  subscribe: () => () => {},
  stop: async () => {},
  files: async () => [],
  readFile: async () => '',
}

const probed = probe()
const simulated: WorkerAgent[] = Object.entries(AGENT_NAME).map(([id, name]) => ({ id, name, available: true }))
let engineInfo: EngineInfo = { kind: 'checking', agents: simulated, defaultAgent: 'claude' }
const listeners = new Set<() => void>()
const learn = (info: Probe): void => {
  engineInfo = info.available
    ? { kind: 'local', agents: info.agents, defaultAgent: info.defaultAgent, computer: info.computer, worker: info.worker }
    : { kind: 'preview', agents: simulated, defaultAgent: 'claude' }
  listeners.forEach(listener => listener())
}
const ready: Promise<Engine> = probed.then(info => {
  learn(info)
  if (info.available) return local
  return remoteMode() ? notConnected : preview
})

export const engine = {
  get: () => engineInfo,
  subscribe: (listener: () => void): (() => boolean) => { listeners.add(listener); return () => listeners.delete(listener) },
  async refresh(): Promise<EngineInfo> {
    if (engineInfo.kind !== 'local') return engineInfo
    const info = await probe(true)
    if (info.available) learn(info)
    return engineInfo
  },
}

export const transport = {
  probe: (): Promise<Probe> => probed,
  start: async (args: StartArgs): Promise<string> => (await ready).start(args),
  subscribe(runId: string, onEvent: OnEvent): () => void {
    let off: (() => void) | null = null, cancelled = false
    ready.then(e => { if (!cancelled) off = e.subscribe(runId, onEvent) })
    return () => { cancelled = true; off?.() }
  },
  stop: async (runId: string): Promise<void> => (await ready).stop(runId),
  files: async (taskId: string): Promise<FolderFile[]> => (await ready).files(taskId),
  readFile: async (taskId: string, name: string): Promise<string> => (await ready).readFile(taskId, name),
}
