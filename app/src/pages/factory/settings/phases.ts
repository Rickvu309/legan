import type { FactoryPhase, WorkOrder } from '../../../../../shared/index.ts'
import { FIRST_WEEKS } from '../phases/phases.ts'

export type PhaseDates = Pick<FactoryPhase, 'start' | 'end'>
export type PhaseDraft = PhaseDates & Pick<FactoryPhase, 'name' | 'order'>
export type PhaseMove = { id: string; name: string; from: PhaseDates; to: PhaseDates; days: number }
type Dated = FactoryPhase & { start: string; end: string }

const DAY = 86_400_000
const NUMBERED = /^Phase (\d+)$/i
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const stamp = (day: string): number => Date.parse(`${day}T00:00:00Z`)
export const addDays = (day: string, n: number): string => new Date(stamp(day) + n * DAY).toISOString().slice(0, 10)
const daysBetween = (from: string, to: string): number => Math.round((stamp(to) - stamp(from)) / DAY)
const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

export const daysText = (days: number): string => days % 7 === 0 ? counted(days / 7, 'week') : counted(days, 'day')

const isDated = (phase: FactoryPhase): phase is Dated => !!phase.start && !!phase.end
const lengthOf = (phase: Dated): number => daysBetween(phase.start, phase.end) + 1

export const byOrder = (a: FactoryPhase, b: FactoryPhase): number => a.order - b.order || (a.start ?? '9').localeCompare(b.start ?? '9') || a.id.localeCompare(b.id)
const byStart = (a: Dated, b: Dated): number => a.start.localeCompare(b.start) || byOrder(a, b)

export const hasEnded = (phase: FactoryPhase, today: string): boolean => !!phase.end && phase.end < today
export const isPast = (phase: FactoryPhase, today: string): boolean => !!phase.archivedAt || hasEnded(phase, today)

export function currentPhase(phases: readonly FactoryPhase[], today: string): FactoryPhase | null {
  return phases.filter(one => !one.archivedAt && !!one.start && one.start <= today && (!one.end || one.end >= today)).toSorted(byOrder)[0] ?? null
}

export function nextPhase(phases: readonly FactoryPhase[], today: string, days?: number): PhaseDraft {
  const last = phases.filter(one => !one.archivedAt).filter(isDated).toSorted((a, b) => a.end.localeCompare(b.end)).at(-1)
  const after = last && addDays(last.end, 1)
  const start = after && after > today ? after : today
  const length = days ?? (last ? lengthOf(last) : FIRST_WEEKS * 7)
  const numbers = phases.map(one => Number(NUMBERED.exec(one.name.trim())?.[1] ?? 0))
  return {
    name: `Phase ${Math.max(phases.length, ...numbers) + 1}`,
    start,
    end: addDays(start, length - 1),
    order: Math.max(-1, ...phases.map(one => one.order)) + 1,
  }
}

const shifted = (phase: Dated, days: number): PhaseMove => ({
  id: phase.id,
  name: phase.name,
  from: { start: phase.start, end: phase.end },
  to: { start: addDays(phase.start, days), end: addDays(phase.end, days) },
  days,
})

export function moveAfter(phases: readonly FactoryPhase[], id: string, changes: Partial<PhaseDates>): PhaseMove[] {
  const old = phases.find(one => one.id === id)
  const changed = old && { ...old, ...changes }
  if (!changed || !isDated(changed)) return []
  const anchor = old.start ?? changed.start
  const moves: PhaseMove[] = []
  let end = changed.end
  for (const phase of phases.filter(one => one.id !== id && !one.archivedAt).filter(isDated).toSorted(byStart)) {
    if (phase.start < anchor || (phase.start === anchor && byOrder(phase, changed) < 0)) continue
    const days = daysBetween(phase.start, end) + 1
    if (days <= 0) break
    const move = shifted(phase, days)
    moves.push(move)
    end = move.to.end!
  }
  return moves
}

export function overlapOf(phases: readonly FactoryPhase[], phase: FactoryPhase): { name: string; days: number } | null {
  if (!isDated(phase) || phase.archivedAt) return null
  const before = phases.filter(one => one.id !== phase.id && !one.archivedAt).filter(isDated)
    .filter(one => byStart(one, phase) < 0 && one.end >= phase.start).toSorted(byStart).at(-1)
  return before ? { name: before.name, days: daysBetween(phase.start, before.end < phase.end ? before.end : phase.end) + 1 } : null
}

export function moved<T extends { id: string }>(shown: readonly T[], id: string, to: number): T[] {
  const from = shown.findIndex(one => one.id === id)
  const place = Math.max(0, Math.min(shown.length - 1, to))
  if (from < 0 || from === place) return []
  return shown.toSpliced(from, 1).toSpliced(place, 0, shown[from]!)
}

export function reordered(shown: readonly FactoryPhase[], id: string, to: number, today: string): FactoryPhase[] {
  const next = moved(shown, id, to)
  if (!next.length) return []
  const orders = shown.map(one => one.order).toSorted((a, b) => a - b)
  const distinct = new Set(orders).size === orders.length
  const waits = (phase: FactoryPhase): phase is Dated => isDated(phase) && phase.start > today
  const slots = shown.filter(waits)
  const gaps = slots.map((one, n) => n ? daysBetween(slots[n - 1]!.end, one.start) : 0)
  let end = ''
  let slot = 0
  return next.map((phase, n) => {
    const order = distinct ? orders[n]! : orders[0]! + n
    if (!waits(phase)) return { ...phase, order }
    const start = slot ? addDays(end, gaps[slot]!) : slots[0]!.start
    end = addDays(start, lengthOf(phase) - 1)
    slot++
    return { ...phase, order, start, end }
  })
}

export function dateProblem(dates: PhaseDates, field: 'start' | 'end'): string | null {
  const { start, end } = dates
  if (!start || !end || end >= start) return null
  return field === 'end'
    ? `The end can’t be before the start. Choose ${dayText(start)} or later.`
    : `The start can’t be after the end. Choose ${dayText(end)} or earlier, or change the end first.`
}

export function dayText(day: string, today?: string): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return `${MONTHS[month - 1]} ${date}${today?.startsWith(`${year}-`) ? '' : `, ${year}`}`
}

export function phaseDates({ start, end }: PhaseDates, today?: string): string {
  if (start && end) {
    const sameYear = start.slice(0, 4) === end.slice(0, 4)
    return sameYear ? `${dayText(start, start)} – ${dayText(end, today)}` : `${dayText(start)} – ${dayText(end)}`
  }
  if (start) return `From ${dayText(start, today)}`
  if (end) return `Until ${dayText(end, today)}`
  return 'No dates'
}

export const phaseLength = (phase: FactoryPhase): string | null => isDated(phase) && phase.end >= phase.start ? daysText(lengthOf(phase)) : null

export function scheduleText(phases: readonly FactoryPhase[], today: string): string {
  const now = currentPhase(phases, today)
  if (now) {
    if (!now.end) return `${now.name} is the current phase.`
    const left = daysBetween(today, now.end)
    return left ? `${now.name} is the current phase. ${counted(left, 'day')} left.` : `${now.name} is the current phase. It ends today.`
  }
  const next = phases.filter(one => !one.archivedAt).filter(isDated).filter(one => one.start > today).toSorted(byStart)[0]
  return next ? `No phase today. ${next.name} starts ${dayText(next.start, today)}.` : 'No phase today.'
}

const plain = (name: string): string => name.trim().toLocaleLowerCase()

export const nameTaken = (phases: readonly FactoryPhase[], id: string, name: string): boolean =>
  phases.some(one => one.id !== id && !one.archivedAt && plain(one.name) === plain(name))

export function deliveredCounts(orders: readonly Pick<WorkOrder, 'phase' | 'stage'>[]): Map<string, string> {
  const inPhase = Map.groupBy(orders.filter(one => one.phase && one.stage !== 'canceled'), one => one.phase!)
  return new Map([...inPhase].map(([phase, list]) => [phase, `${list.filter(one => one.stage === 'delivered').length} of ${list.length} delivered`]))
}
