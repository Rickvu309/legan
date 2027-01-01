import type { AgentSession, PlanItem, SessionActivity } from '../../../../shared/index.ts'
import { applyEvent, isLive, latestRun, opensTurn } from '../agent/agentSession.ts'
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

const foldEach = (folded: Folding, runId: string, events: readonly RunEvent[]): Folding =>
  events.reduce((next, event) => applyEvent(next, runId, event as RunEvent & AgentEvent, event.at), folded)

const MIN_STEPS = 16
const isStep = (event: RunEvent) => (event['type'] === 'step' || event['type'] === 'stepDone') && typeof event['id'] === 'string'

function foldSteps(folded: Folding, runId: string, events: readonly RunEvent[]): Folding {
  if (folded.runs.find(run => run.id === runId)?.state !== 'running') return folded
  const byId = new Map<string, LiveActivity>()
  for (const activity of folded.activities) byId.set(activity.id, activity)
  if (byId.size !== folded.activities.length) return foldEach(folded, runId, events)
  const empty = { ...folded, activities: [] }
  let changed = false
  for (const event of events) {
    const previous = byId.get(`${runId}:${event['id']}`)
    const target = previous ? { ...folded, activities: [previous] } : empty
    const result = applyEvent(target, runId, event as RunEvent & AgentEvent, event.at)
    if (result === target) continue
    changed = true
    const [activity] = result.activities
    if (activity) byId.set(activity.id, activity)
  }
  return changed ? { ...folded, activities: [...byId.values()] } : folded
}

export function foldMore(folded: Folding, runId: string, events: readonly RunEvent[]): Folding {
  if (events.length < MIN_STEPS) return foldEach(folded, runId, events)
  let next = folded
  let pending = 0
  for (let from = 0; from < events.length;) {
    let to = from
    while (to < events.length && isStep(events[to]!)) to++
    if (to - from >= MIN_STEPS) {
      if (from > pending) next = foldEach(next, runId, events.slice(pending, from))
      next = foldSteps(next, runId, events.slice(from, to))
      pending = to
    }
    from = to + 1
  }
  return pending < events.length ? foldEach(next, runId, events.slice(pending)) : next
}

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

function between(steps: readonly LiveActivity[], messages: readonly LiveActivity[]): LiveActivity[] {
  const placed = [...steps]
  for (const message of messages) {
    const next = placed.findIndex(step => !step.inside && step.at > message.at)
    placed.splice(next < 0 ? placed.length : next, 0, message)
  }
  return placed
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
    activities: [...session.activities.filter(a => a.runId !== run.id || opensTurn(a)), ...between(withoutMarkers(folded.activities, !live.events.some(event => ENDS.has(String(event['type'])))), session.activities.filter(a => a.runId === run.id && a.inside)), ...session.activities.filter(a => a.runId === run.id && a.about)],
    ...(folded.plan !== undefined && { plan: folded.plan }),
  }
}
