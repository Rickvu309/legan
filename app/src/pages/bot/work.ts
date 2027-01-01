import type { AgentSession, BotEntry, Issue, Need } from '../../../../shared/index.ts'
import { sessionState } from '../../lib/agent/agentSession.ts'
import type { AppState } from '../../lib/store.ts'

export type WorkState = 'Needs you' | 'Due' | 'Failed' | 'Working' | 'Queued' | 'Finished' | 'Stopped'

export type Work = { id: string; title: string; state: WorkState | null; to: string | null }

export const GROUPS: { title: string; states: WorkState[] }[] = [
  { title: 'Needs you', states: ['Needs you', 'Due', 'Failed'] },
  { title: 'Working', states: ['Working', 'Queued'] },
  { title: 'Done lately', states: ['Finished', 'Stopped'] },
]

const ORDER = GROUPS.flatMap(group => group.states)

const NEED_STATE: Record<Need['reason'], WorkState> = { waiting: 'Needs you', due: 'Due', failed: 'Failed', working: 'Working', finished: 'Finished' }

export const needState = (reason: Need['reason']): WorkState => Object.hasOwn(NEED_STATE, reason) ? NEED_STATE[reason] : 'Needs you'

const SESSION_STATE: Record<ReturnType<typeof sessionState>, WorkState> = {
  pending: 'Queued', active: 'Working', stopping: 'Working', awaitingInput: 'Needs you', complete: 'Finished', stopped: 'Stopped',
  error: 'Failed', stale: 'Failed', lost: 'Failed', interrupted: 'Failed',
}

export const nowRows = (needs: readonly Need[]): Work[] => needs
  .map(({ id, title, reason, step, path }): Work => ({ id, title, state: reason === 'working' && step === 'Starting' ? 'Queued' : needState(reason), to: path }))
  .sort((a, b) => ORDER.indexOf(a.state!) - ORDER.indexOf(b.state!))

type CardIssue = Pick<Issue, 'id' | 'title' | 'status'>
type CardSession = Pick<AgentSession, 'issue' | 'runs' | 'activities' | 'createdAt'>

export function itemWork(id: string, issues: readonly CardIssue[], sessions: readonly CardSession[]): Work {
  const issue = issues.find(one => one.id === id)
  if (!issue) return { id, title: id, state: null, to: null }
  const session = sessions.filter(one => one.issue === id && one.runs.length).reduce<(typeof sessions)[number] | null>((last, one) => (last && last.createdAt >= one.createdAt ? last : one), null)
  const state = session ? SESSION_STATE[sessionState(session)] : issue.status === 'done' ? 'Finished' : null
  return { id, title: issue.title.trim() || 'Untitled', state, to: `/issue/${encodeURIComponent(id)}` }
}

export const cardPlaces = (entries: readonly BotEntry[]): ReadonlyMap<string, string> => new Map(entries.flatMap(entry => (entry.itemId ? [[entry.itemId, entry.id]] : [])))

export function workFor(entries: readonly BotEntry[], issues: readonly CardIssue[], sessions: readonly CardSession[]) {
  const places = cardPlaces(entries)
  const byId = places.size > 1 ? Map.groupBy(issues.filter(issue => places.has(issue.id)), issue => issue.id) : null
  const byIssue = byId && Map.groupBy(sessions.filter(session => session.issue && byId.has(session.issue)), session => session.issue)
  return ({ id, itemId }: BotEntry): Work | null => {
    if (!itemId || places.get(itemId) !== id) return null
    if (!byId || !byIssue) return itemWork(itemId, issues, sessions)
    return itemWork(itemId, byId.get(itemId) ?? [], byIssue.get(itemId) ?? [])
  }
}

const WATCHED = ['issues', 'agentRuns', 'agentSessions', 'workAttempts', 'workReviews', 'workOrders', 'blueprints', 'requirements'] as const

const seen = new WeakMap<object, string>()

function printOf(slice: object, facts: (one: never) => unknown): string {
  const known = seen.get(slice)
  if (known !== undefined) return known
  const print = JSON.stringify((slice as never[]).map(facts))
  seen.set(slice, print)
  return print
}

export function workChanged(before: Partial<AppState>, after: Partial<AppState>): boolean {
  return WATCHED.some(key => {
    const [was, is] = [before[key], after[key]]
    if (was === is) return false
    if (!was || !is) return true
    if (key === 'agentRuns') return printOf(was, (run: { id: string; state?: string; queuedCause?: string }) => [run.id, run.state, run.queuedCause]) !== printOf(is, (run: { id: string; state?: string; queuedCause?: string }) => [run.id, run.state, run.queuedCause])
    if (key === 'agentSessions') return printOf(was, (one: AgentSession) => [one.id, one.title, one.seenAt, one.doneAt, one.archivedAt]) !== printOf(is, (one: AgentSession) => [one.id, one.title, one.seenAt, one.doneAt, one.archivedAt])
    return true
  })
}
