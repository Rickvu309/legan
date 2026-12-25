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

export function markChecked(sessions: AgentSession[], rows: readonly Need[]): { sessions: AgentSession[]; before: Marks } {
  const since = new Map(rows.flatMap(one => one.session ? [[one.session, one.since] as const] : []))
  const before = new Map<string, { was: string; set: string }>()
  const marked = sessions.map(one => {
    const end = since.get(one.id)
    if (end === undefined) return one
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

export function todayGroups(needs: readonly Need[], issues: readonly Dated[]): TodayGroup[] {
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
