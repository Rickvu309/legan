import type { AgentSession, Issue, Need, NeedReason } from '../../../../../shared/index.ts'

export type TodayReason = Exclude<NeedReason, 'working'>
export type TodayRow = Need & { due: string | null }
export type TodayGroup = { reason: TodayReason; label: string; rows: TodayRow[]; count: number }

const GROUPS: { reason: TodayReason; label: string }[] = [
  { reason: 'waiting', label: 'Waiting for you' },
  { reason: 'finished', label: 'To check' },
  { reason: 'failed', label: 'Failed' },
  { reason: 'due', label: 'Due' },
]

type Dated = Pick<Issue, 'id' | 'dueDate'>
type Opened = Pick<AgentSession, 'id' | 'seenAt'>

const LEAVES_WHEN_OPENED: ReadonlySet<NeedReason> = new Set(['finished', 'failed'])

export function stillOpen(needs: readonly Need[], sessions: readonly Opened[]): Need[] {
  const seen = new Map(sessions.map(one => [one.id, one.seenAt ?? '']))
  return needs.filter(one => one.product !== 'office' || !LEAVES_WHEN_OPENED.has(one.reason) || !one.session || (seen.get(one.session) ?? '') < one.since)
}

type Marks = ReadonlyMap<string, { was: string; set: string }>

export function markChecked(sessions: AgentSession[], rows: readonly Need[], mine: (session: AgentSession) => boolean = () => true): { sessions: AgentSession[]; before: Marks } {
  const since = new Map(rows.flatMap(one => one.session ? [[one.session, one.since] as const] : []))
  const before = new Map<string, { was: string; set: string }>()
  const marked = sessions.map(one => {
    const end = since.get(one.id)
    if (end === undefined || !mine(one)) return one
    const set = [end, one.activities.at(-1)?.at ?? ''].toSorted().at(-1)!
    before.set(one.id, { was: one.seenAt ?? '', set })
    return { ...one, seenAt: set }
  })
  return { sessions: marked, before }
}

export const putBack = (sessions: AgentSession[], before: Marks): AgentSession[] => sessions.map(one => {
  const mark = before.get(one.id)
  return mark && one.seenAt === mark.set ? { ...one, seenAt: mark.was } : one
})

const KNOWN: ReadonlySet<NeedReason> = new Set([...GROUPS.map(one => one.reason), 'working'])

export function todayGroups(all: readonly Need[], issues: readonly Dated[]): TodayGroup[] {
  const needs = all.map((one): Need => KNOWN.has(one.reason) ? one : { ...one, reason: 'waiting' })
  const days = new Map(issues.map(one => [one.id, one.dueDate]))
  const due = new Map(needs.flatMap(one => one.reason === 'due' && one.issue ? [[one.issue, days.get(one.issue) ?? one.since.slice(0, 10)] as const] : []))
  const told = new Set(needs.flatMap(one => one.reason !== 'due' && one.reason !== 'working' && one.issue ? [one.issue] : []))
  return GROUPS.map(({ reason, label }) => {
    const rows = needs.filter(one => one.reason === reason && !(reason === 'due' && one.issue && told.has(one.issue)))
      .map(one => ({ ...one, due: one.issue ? due.get(one.issue) ?? null : null }))
    return { reason, label, rows, count: rows.reduce((sum, one) => sum + one.count, 0) }
  }).filter(group => group.rows.length)
}

const FEW = 3
const STEP = 20

export const shownAtFirst = (total: number): number => total <= FEW + 1 ? total : FEW
export const shownNext = (shown: number, total: number): number => Math.min(total, shown + STEP)
export const moreLabel = (shown: number, total: number): string => {
  const next = shownNext(shown, total) - shown, left = total - shown
  return next < left ? `Show ${next} more of ${left.toLocaleString('en-US')}` : `Show ${next} more`
}

type ChatFact = Pick<AgentSession, 'id' | 'title' | 'project' | 'seenAt' | 'doneAt' | 'archivedAt' | 'runs'>
type IssueFact = Pick<Issue, 'id' | 'title' | 'project' | 'status' | 'dueDate' | 'draft' | 'declined'>

export function chatsDiffer(before: readonly ChatFact[], now: readonly ChatFact[]): boolean {
  if (before === now) return false
  if (before.length !== now.length) return true
  for (let i = 0; i < before.length; i++) {
    const a = before[i]!, b = now[i]!
    if (a === b) continue
    const aRun = a.runs.at(-1), bRun = b.runs.at(-1)
    if (
      (a.id ?? null) !== (b.id ?? null)
      || (a.title ?? null) !== (b.title ?? null)
      || (a.project ?? null) !== (b.project ?? null)
      || (a.seenAt ?? null) !== (b.seenAt ?? null)
      || (a.doneAt ?? null) !== (b.doneAt ?? null)
      || (a.archivedAt ?? null) !== (b.archivedAt ?? null)
      || (aRun?.id ?? null) !== (bRun?.id ?? null)
      || (aRun?.state ?? null) !== (bRun?.state ?? null)
    ) return true
  }
  return false
}

export function issuesDiffer(before: readonly IssueFact[], now: readonly IssueFact[]): boolean {
  if (before === now) return false
  if (before.length !== now.length) return true
  for (let i = 0; i < before.length; i++) {
    const a = before[i]!, b = now[i]!
    if (a === b) continue
    if (
      (a.id ?? null) !== (b.id ?? null)
      || (a.title ?? null) !== (b.title ?? null)
      || (a.project ?? null) !== (b.project ?? null)
      || (a.status ?? null) !== (b.status ?? null)
      || (a.dueDate ?? null) !== (b.dueDate ?? null)
      || (a.draft ?? null) !== (b.draft ?? null)
      || !!a.declined !== !!b.declined
    ) return true
  }
  return false
}
