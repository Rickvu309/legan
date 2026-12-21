import { applyEvent, isLive, latestRun } from '../agent/agentSession.js'
import type { RunEvent } from './follow.ts'

export interface LiveActivity {
  id: string
  runId?: string
  type: string
  action?: { state?: string, [field: string]: unknown }
  [field: string]: unknown
}

export interface LiveSession {
  runs: { id: string, state?: string, [field: string]: unknown }[]
  activities: LiveActivity[]
  plan?: unknown
  [field: string]: unknown
}

export interface LiveSnapshot {
  runId: string | null
  events: readonly RunEvent[]
}

export interface FoldedEvents {
  activities: LiveActivity[]
  plan: unknown
}

interface Scratch {
  sessionId: string | null
  activities: LiveActivity[]
  plan: unknown
  runs: { id: string, state: string }[]
}

export function foldEvents(runId: string, events: readonly RunEvent[]): FoldedEvents {
  let scratch: Scratch = { sessionId: null, activities: [], plan: undefined, runs: [{ id: runId, state: 'running' }] }
  for (const event of events) scratch = applyEvent(scratch, runId, event, event.at)
  return { activities: scratch.activities, plan: scratch.plan }
}

const STEP_RANK: Record<string, number> = { active: 0, done: 1, failed: 1 }
const rankOf = (state: string | undefined): number => STEP_RANK[String(state)] ?? NaN
const behind = (stored: LiveActivity, folded: LiveActivity | undefined) => !folded || (stored.action && rankOf(folded.action?.state) < rankOf(stored.action.state))

const views = new WeakMap<LiveSession, { live: LiveSnapshot, view: LiveSession }>()

export function liveView<S extends LiveSession | null | undefined>(session: S, live: LiveSnapshot | null | undefined): S
export function liveView(session: LiveSession | null | undefined, live: LiveSnapshot | null | undefined): LiveSession | null | undefined {
  if (!session || !live?.events.length) return session
  const kept = views.get(session)
  if (kept?.live === live) return kept.view
  const view = fold(session, live)
  views.set(session, { live, view })
  return view
}

function fold(session: LiveSession, live: LiveSnapshot): LiveSession {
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
