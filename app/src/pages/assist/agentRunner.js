import { addRun, applyEvent, folderOf, isLive, latestRun, nextPrompt, sessionFor } from './agentSession.js'

// Starts and stops runs and folds their events into the task list. Subscriptions live here, not in a page,
// so a run keeps updating its task while the person looks at something else.
// read() returns the current tasks; write(fn) replaces them with fn(tasks).
// brief(task) is what the task's project tells Legan; it goes with the request.
// model(agent) is the model the person chose for that agent. Without one the engine runs its own default.
export function createRunner({ transport, read, write, brief = () => '', model = () => null }) {
  const starting = new Set()
  const change = (taskId, fn) => write(tasks => tasks.map(t => t.id === taskId ? fn(t) : t))
  const now = () => new Date().toISOString()

  // ask: the person's follow-up message. Without it, the run repeats the latest request.
  // agent: run with this agent instead of the task's.
  async function start(taskId, { ask, agent } = {}) {
    const task = read().find(t => t.id === taskId)
    if (!task || starting.has(taskId) || isLive(latestRun(task))) return null
    const using = agent ?? task.agent
    const chosen = model(using)
    starting.add(taskId)
    let runId, error
    try {
      runId = await transport.start({
        taskId: folderOf(task), agent: using, prompt: nextPrompt(task, ask, using, brief(task)), sessionId: sessionFor(task, using), ...(chosen && { model: chosen }),
      })
    } catch (e) {
      runId = 'run-' + Math.random().toString(36).slice(2, 10)
      error = e.message
    } finally {
      starting.delete(taskId)
    }
    change(taskId, t => addRun(t, runId, { ask, agent: using, model: chosen, now: now() }))
    if (error) {
      change(taskId, t => applyEvent(t, runId, { type: 'failed', error }, now()))
      return runId
    }
    // A subscription ends by itself after the run's last event.
    transport.subscribe(runId, event => change(taskId, t => applyEvent(t, runId, event, now())))
    return runId
  }

  return { start, stop: runId => transport.stop(runId) }
}
