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

const QUESTION_MARK = 'LEGAN_QUESTION:'
const EMPHASIS = '(\\*\\*|__|`)?'
const MARKER = new RegExp(`^[ \\t]*${EMPHASIS}${QUESTION_MARK}\\1[ \\t]*`, 'gm')
const OPENING = /^[\s>*_`-]+/
const ENDS: ReadonlySet<string> = new Set(['done', 'question', 'failed', 'stopped'])

const AROUND = /^[\s>*_`"'“”‘’()[\].-]+|[\s*_`"'“”‘’()[\].]+$/g
const NOTHING = ['', 'none', 'no question', 'no questions', 'n/a', 'không', 'không có', 'không có câu hỏi']

function asksNothing(line: string, soFar = false): boolean {
  const at = line.indexOf(QUESTION_MARK)
  if (at < 0 || line.slice(0, at).replace(AROUND, '')) return false
  const said = line.slice(at + QUESTION_MARK.length).normalize('NFC').toLowerCase().replace(AROUND, '')
  return NOTHING.some(none => (soFar ? none.startsWith(said) : none === said))
}

const withoutMarker = (text: string): string =>
  text.includes(QUESTION_MARK) ? text.split('\n').filter(line => !asksNothing(line)).join('\n').replace(MARKER, '') : text

function withoutMarkerSoFar(text: string): string {
  const from = text.lastIndexOf('\n') + 1
  const line = text.slice(from)
  const last = line.replace(OPENING, '')
  return withoutMarker((line.trim() && QUESTION_MARK.startsWith(last)) || asksNothing(last, true) ? text.slice(0, from) : text)
}

function withoutMarkers(activities: readonly LiveActivity[], live: boolean): LiveActivity[] {
  const last = live ? activities.findLastIndex(a => a.type === 'thought') : -1
  return activities.flatMap((a, i) => {
    if (!a.body || (a.type !== 'thought' && a.type !== 'response')) return [a]
    const body = i === last ? withoutMarkerSoFar(a.body) : withoutMarker(a.body)
    if (body === a.body) return [a]
    return (a.type === 'thought' || i < activities.length - 1) && !body.trim() ? [] : [{ ...a, body }]
  })
}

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
  const stored = session.activities.filter(a => a.runId === run.id && a.type !== 'prompt' && !a.about && !a.action?.folded)
  if (stored.some(a => behind(a, byId.get(a.id)))) return session
  return {
    ...session,
    activities: [...session.activities.filter(a => a.runId !== run.id || a.type === 'prompt'), ...withoutMarkers(folded.activities, !live.events.some(event => ENDS.has(String(event['type'])))), ...session.activities.filter(a => a.runId === run.id && a.about)],
    ...(folded.plan !== undefined && { plan: folded.plan }),
  }
}
