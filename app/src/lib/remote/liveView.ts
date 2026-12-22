import type { AgentSession, PlanItem, SessionActivity } from '../../../../shared/index.ts'
import { applyEvent, isLive, latestRun } from '../agent/agentSession.ts'
import type { RunEvent } from './follow.ts'

export type Folding = Parameters<typeof applyEvent>[0]

type AgentEvent = Parameters<typeof applyEvent>[2]

export type LiveActivity = SessionActivity

export type LiveSession = Pick<AgentSession, 'runs' | 'activities'> & Partial<AgentSession>

export interface LiveSnapshot {
  runId: string | null
  events: readonly RunEvent[]
  folded?: Folding
}

export interface FoldedEvents {
  activities: LiveActivity[]
  plan: PlanItem[] | null | undefined
}

export const startFold = (runId: string): Folding => ({ sessionId: null, activities: [], plan: undefined, runs: [{ id: runId, state: 'running' }] })

export const foldMore = (folded: Folding, runId: string, events: readonly RunEvent[]): Folding =>
  events.reduce((next, event) => applyEvent(next, runId, event as RunEvent & AgentEvent, event.at), folded)

export function foldEvents(runId: string, events: readonly RunEvent[]): FoldedEvents {
  const { activities, plan } = foldMore(startFold(runId), runId, events)
  return { activities, plan }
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
  const folded = live.folded ?? foldEvents(run.id, live.events)
  const byId = new Map(folded.activities.map(a => [a.id, a]))
  const stored = session.activities.filter(a => a.runId === run.id && a.type !== 'prompt' && !a.action?.folded)
  if (stored.some(a => behind(a, byId.get(a.id)))) return session
  return {
    ...session,
    activities: [...session.activities.filter(a => a.runId !== run.id || a.type === 'prompt'), ...folded.activities],
    ...(folded.plan !== undefined && { plan: folded.plan }),
  }
}
