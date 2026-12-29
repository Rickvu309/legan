import { TERMINAL, addRun, applyEvent, folderOf, isLive, latestRun } from '../../lib/agent/agentSession.ts'
import type { transport as liveTransport } from '../../lib/agent/agentTransport.ts'
import type { AgentId, AgentSession } from '../../../../shared/index.ts'

type RunStart = Parameters<typeof addRun>[2]

type StartOptions = Pick<RunStart, 'ask' | 'attach' | 'agent'> & { model?: string | null | undefined }

export const sessionFor = (session: Pick<AgentSession, 'runs' | 'agent'>, agent: AgentId = session.agent): string | null => session.runs.findLast(r => r.agent === agent && r.sessionId)?.sessionId ?? null

export function nextPrompt(session: Pick<AgentSession, 'runs' | 'agent' | 'activities'>, ask: string | null | undefined, agent: AgentId = session.agent, request = ''): string {
  const message = ask ?? session.activities.findLast(a => a.type === 'prompt')?.body
  if (!message) return request
  return sessionFor(session, agent) ? message : [request, message].filter(Boolean).join('\n\n')
}

type RunnerDeps = {
  transport: Pick<typeof liveTransport, 'start' | 'subscribe' | 'stop'>
  read: () => AgentSession[]
  write: (fn: (sessions: AgentSession[]) => AgentSession[]) => void
  request?: (session: AgentSession) => string
  model?: (agent: AgentId) => string | null | undefined
  settled?: (sessionId: string, runId: string) => void
  stopFailed?: (sessionId: string, runId: string) => void
}

export const STOP_FAILED = 'Legan couldn’t stop. Try again.'
const showStopFailed = () => import('../../design-system/index.ts').then(ds => ds.toast(STOP_FAILED))

export function createRunner({ transport, read, write, request = () => '', model = () => null, settled = () => {}, stopFailed = showStopFailed }: RunnerDeps): { start: (sessionId: string, options?: StartOptions) => Promise<string | null>; stop: (sessionId: string) => Promise<void> } {
  const starting = new Set<string>()
  const watching = new Set<string>()
  const change = (sessionId: string, fn: (session: AgentSession) => AgentSession): void => write(sessions => sessions.map(s => s.id === sessionId ? fn(s) : s))
  const now = (): string => new Date().toISOString()

  async function start(sessionId: string, options: StartOptions = {}): Promise<string | null> {
    const { ask, attach, agent } = options
    const session = read().find(s => s.id === sessionId)
    if (!session || starting.has(sessionId) || isLive(latestRun(session))) return null
    const using = agent ?? session.agent
    const chosen = 'model' in options ? options.model : model(using)
    starting.add(sessionId)
    let runId: string, error: string | undefined
    try {
      runId = await transport.start({
        taskId: folderOf(session), agent: using, prompt: nextPrompt(session, ask, using, request(session)), sessionId: sessionFor(session, using), ...(chosen && { model: chosen }),
      })
    } catch (e) {
      runId = 'run-' + Math.random().toString(36).slice(2, 10)
      error = (e as Error).message
    } finally {
      starting.delete(sessionId)
    }
    change(sessionId, s => addRun(s, runId, { ask, attach, agent: using, model: chosen ?? undefined, now: now() }))
    if (error) {
      change(sessionId, s => applyEvent(s, runId, { type: 'failed', error }, now()))
      settled(sessionId, runId)
      return runId
    }
    watching.add(runId)
    transport.subscribe(runId, event => {
      const state = () => read().find(s => s.id === sessionId)?.runs.find(r => r.id === runId)?.state
      const before = state()
      change(sessionId, s => applyEvent(s, runId, event, now()))
      if (!TERMINAL.has(before ?? '') && TERMINAL.has(state() ?? '')) { watching.delete(runId); settled(sessionId, runId) }
    })
    return runId
  }

  async function stop(sessionId: string): Promise<void> {
    const run = latestRun(read().find(s => s.id === sessionId) ?? { runs: [] })
    if (!isLive(run)) return
    const runId = run!.id
    try {
      await transport.stop(runId)
    } catch {
      stopFailed(sessionId, runId)
      return
    }
    if (watching.has(runId)) return
    change(sessionId, s => applyEvent(s, runId, { type: 'stopped' }, now()))
    settled(sessionId, runId)
  }

  return { start, stop }
}
