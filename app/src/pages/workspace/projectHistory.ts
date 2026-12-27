import type { ProjectCounts, ProjectDay } from '../../../../shared/index.ts'

export type DayCounts = { day: number; done: number; started: number; scope: number }

type Tick = { day: number; label: string }
type PlacedTick = { x: number; label: string }

const SPARK_POINTS = 24
const TICK_CHAR = 6
const TICK_GAP = 8

const DAY = 864e5
export const dayNumber = (iso: string): number => Math.round(Date.parse(iso + 'T00:00:00Z') / DAY)
export const isoOf = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10)

const ofDay = (day: number, { done, active, todo }: ProjectCounts): DayCounts => ({ day, done, started: done + active, scope: done + active + todo })

const LABELS: Record<string, string> = {
  'Ho Chi Minh City': 'Asia/Ho_Chi_Minh',
  Bangkok: 'Asia/Bangkok',
  Singapore: 'Asia/Singapore',
  Tokyo: 'Asia/Tokyo',
  Sydney: 'Australia/Sydney',
  London: 'Europe/London',
  Berlin: 'Europe/Berlin',
  'New York': 'America/New_York',
  'Los Angeles': 'America/Los_Angeles',
}

const LONGEST_ZONE = 100
export function zoneOf(saved: string | null | undefined): string {
  const setting = saved && saved.length <= LONGEST_ZONE ? saved : null
  const name = LABELS[(setting ?? '').replace(/\s*\(GMT[^)]*\)$/, '')] ?? setting
  try {
    if (name) return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone
  } catch {}
  return new Intl.DateTimeFormat().resolvedOptions().timeZone
}

export const todayIn = (zone: string, now: Date = new Date()): string =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

export function changesOf(history: readonly ProjectDay[] | undefined, counts: ProjectCounts, today: string): DayCounts[] {
  const past = (history ?? []).filter(point => point.day < today).map(point => ofDay(dayNumber(point.day), point))
  return past.length ? [...past, ofDay(dayNumber(today), counts)] : []
}

export function countsOn(changes: readonly DayCounts[], day: number): DayCounts {
  return { ...(changes.findLast(change => change.day <= day) ?? { done: 0, started: 0, scope: 0 }), day }
}

export function sparkOf(changes: readonly DayCounts[]): { done: number[]; scope: number[] } | null {
  const first = changes[0], last = changes.at(-1)
  if (!first || !last) return null
  const from = first.day - 1, span = last.day - from
  const steps = Math.min(span, SPARK_POINTS - 1)
  const days = Array.from({ length: steps + 1 }, (_, i) => countsOn(changes, from + Math.round(i * span / steps)))
  return { done: days.map(at => at.done), scope: days.map(at => at.scope) }
}

export function cornersOf(changes: readonly DayCounts[], from: number): DayCounts[] {
  const corners = [countsOn(changes, from)]
  for (const change of changes) {
    if (change.day <= from) continue
    const before = countsOn(changes, change.day - 1)
    if (before.day > corners.at(-1)!.day) corners.push(before)
    corners.push(change)
  }
  return corners
}

export function placeTicks(ticks: readonly Tick[], xOf: (day: number) => number, width: number): PlacedTick[] {
  const seen = new Set<number>()
  const placed = ticks.filter(tick => !seen.has(tick.day) && seen.add(tick.day)).toSorted((a, b) => a.day - b.day)
    .map(({ day, label }) => ({ x: xOf(day), label, half: label.length * TICK_CHAR / 2 }))
  let left = 0
  for (const tick of placed) {
    tick.x = Math.max(tick.x, left + tick.half)
    left = tick.x + tick.half + TICK_GAP
  }
  let right = width
  for (const tick of placed.toReversed()) {
    tick.x = Math.min(tick.x, right - tick.half)
    right = tick.x - tick.half - TICK_GAP
  }
  return placed.map(({ x, label }) => ({ x, label }))
}
