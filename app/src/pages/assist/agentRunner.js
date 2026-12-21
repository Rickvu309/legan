import { TERMINAL, addRun, applyEvent, folderOf, isLive, latestRun, nextPrompt, sessionFor } from '../../lib/agent/agentSession.ts'

export const STOP_FAILED = 'Legan couldn’t stop this run. Try again.'
const showStopFailed = () => import('../../design-system/index.ts').then(ds => ds.toast(STOP_FAILED))

export function createRunner({ transport, read, write, request = () => '', model = () => null, settled = () => {}, stopFailed = showStopFailed }) {
  const starting = new Set()
  const watching = new Set()
  const change = (sessionId, fn) => write(sessions => sessions.map(s => s.id === sessionId ? fn(s) : s))
  const now = () => new Date().toISOString()

  async function start(sessionId, options = {}) {
    const { ask, attach, agent } = options
    const session = read().find(s => s.id === sessionId)
    if (!session || starting.has(sessionId) || isLive(latestRun(session))) return null
    const using = agent ?? session.agent
    const chosen = 'model' in options ? options.model : model(using)
    starting.add(sessionId)
    let runId, error
    try {
      runId = await transport.start({
        taskId: folderOf(session), agent: using, prompt: nextPrompt(session, ask, using, request(session)), sessionId: sessionFor(session, using), ...(chosen && { model: chosen }),
      })
    } catch (e) {
      runId = 'run-' + Math.random().toString(36).slice(2, 10)
      error = e.message
    } finally {
      starting.delete(sessionId)
    }
    change(sessionId, s => addRun(s, runId, { ask, attach, agent: using, model: chosen, now: now() }))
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
      if (!TERMINAL.has(before) && TERMINAL.has(state())) { watching.delete(runId); settled(sessionId, runId) }
    })
    return runId
  }

  async function stop(sessionId) {
    const run = latestRun(read().find(s => s.id === sessionId) ?? { runs: [] })
    if (!isLive(run)) return
    try {
      await transport.stop(run.id)
    } catch {
      stopFailed(sessionId, run.id)
      return
    }
    if (watching.has(run.id)) return
    change(sessionId, s => applyEvent(s, run.id, { type: 'stopped' }, now()))
    settled(sessionId, run.id)
  }

  return { start, stop }
}
