import { TERMINAL, addRun, applyEvent, folderOf, isLive, latestRun, nextPrompt, sessionFor } from './agentSession.js'

// Starts and stops runs and folds their events into the session list. Subscriptions live here, not in a page,
// so a run keeps updating its session while the person looks at something else.
// read() returns the current sessions; write(fn) replaces them with fn(sessions).
// request(session) is what the session was asked for, with its project's brief; it goes with the first run.
// model(agent) is the model the person chose for that agent. Without one the engine runs its own default.
// settled(sessionId, runId) runs once a run ends, after its last event is folded in.
export function createRunner({ transport, read, write, request = () => '', model = () => null, settled = () => {} }) {
  const starting = new Set()
  const watching = new Set()
  const change = (sessionId, fn) => write(sessions => sessions.map(s => s.id === sessionId ? fn(s) : s))
  const now = () => new Date().toISOString()

  // ask: the person's follow-up message. Without it, the run repeats the latest message or the request. attach: files and connection sent with it.
  // agent: run with this agent instead of the session's. options.model, when given, replaces model(agent); undefined runs the default.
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
    // A subscription ends by itself after the run's last event.
    watching.add(runId)
    transport.subscribe(runId, event => {
      const state = () => read().find(s => s.id === sessionId)?.runs.find(r => r.id === runId)?.state
      const before = state()
      change(sessionId, s => applyEvent(s, runId, event, now()))
      if (!TERMINAL.has(before) && TERMINAL.has(state())) { watching.delete(runId); settled(sessionId, runId) }
    })
    return runId
  }

  // Stops the session's live run, if it has one. A run this page isn't following (it started before the page loaded)
  // has no events left to wait for, so it stops here.
  async function stop(sessionId) {
    const run = latestRun(read().find(s => s.id === sessionId) ?? { runs: [] })
    if (!isLive(run)) return
    if (watching.has(run.id)) return transport.stop(run.id)
    await transport.stop(run.id).catch(() => {})
    change(sessionId, s => applyEvent(s, run.id, { type: 'stopped' }, now()))
    settled(sessionId, run.id)
  }

  return { start, stop }
}
