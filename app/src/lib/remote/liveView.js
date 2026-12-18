import { applyEvent, isLive, latestRun } from '../agent/agentSession.js'

export function foldEvents(runId, events) {
  let scratch = { sessionId: null, activities: [], plan: undefined, runs: [{ id: runId, state: 'running' }] }
  for (const event of events) scratch = applyEvent(scratch, runId, event, event.at)
  return { activities: scratch.activities, plan: scratch.plan }
}

const STEP_RANK = { active: 0, done: 1, failed: 1 }
const behind = (stored, folded) => !folded || (stored.action && STEP_RANK[folded.action?.state] < STEP_RANK[stored.action.state])

const views = new WeakMap()

export function liveView(session, live) {
  if (!session || !live?.events.length) return session
  const kept = views.get(session)
  if (kept?.live === live) return kept.view
  const view = fold(session, live)
  views.set(session, { live, view })
  return view
}

function fold(session, live) {
  const run = latestRun(session)
  if (!run || run.id !== live.runId || !isLive(run)) return session
  const folded = foldEvents(run.id, live.events)
  const byId = new Map(folded.activities.map(a => [a.id, a]))
  const stored = session.activities.filter(a => a.runId === run.id && a.type !== 'prompt')
  if (stored.some(a => behind(a, byId.get(a.id)))) return session
  return {
    ...session,
    activities: [...session.activities.filter(a => a.runId !== run.id || a.type === 'prompt'), ...folded.activities],
    ...(folded.plan !== undefined && { plan: folded.plan }),
  }
}
