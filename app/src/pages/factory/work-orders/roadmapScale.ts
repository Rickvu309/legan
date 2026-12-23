import type { FactoryPhase } from '../../../../../shared/index.ts'

const DAY_MS = 86_400_000

export const DAY_WIDTH = 35.5
export const ZOOMS = [.2, .35, .5, .75, 1, 1.5, 2] as const
export const BAR_INSET = 2

export type Dated = FactoryPhase & { start: string; end: string }

export const isDated = (phase: FactoryPhase | undefined): phase is Dated => !!phase?.start && !!phase.end && phase.start <= phase.end

export const dayNumber = (iso: string): number => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS)

const dateOf = (day: number): Date => new Date(day * DAY_MS)

export type Scale = { from: number; days: number; dayWidth: number; width: number; x: (day: number) => number }

const AROUND = 14

export function scaleOf(phases: readonly Dated[], today: string, zoom: number, room: number): Scale {
  const now = dayNumber(today)
  const first = Math.min(now, ...phases.map(one => dayNumber(one.start))) - AROUND
  const last = Math.max(now, ...phases.map(one => dayNumber(one.end))) + AROUND
  const dayWidth = DAY_WIDTH * zoom
  const days = Math.max(last - first + 1, Math.ceil(room / dayWidth))
  return { from: first, days, dayWidth, width: days * dayWidth, x: day => (day - first) * dayWidth }
}

export const spanOf = ({ start, end }: Dated, scale: Scale): { left: number; width: number } => ({
  left: scale.x(dayNumber(start)), width: (dayNumber(end) - dayNumber(start) + 1) * scale.dayWidth,
})

const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const SHORT_MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })

export type Month = { day: number; left: number; width: number; label: string }

export function monthsIn(scale: Scale, left: number, right: number): Month[] {
  const months: Month[] = []
  const end = scale.from + scale.days
  let day = Math.max(scale.from, scale.from + Math.floor(left / scale.dayWidth))
  const start = dateOf(day)
  day = Math.max(scale.from, Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1) / DAY_MS)
  while (day < end && scale.x(day) < right) {
    const date = dateOf(day)
    const next = Math.min(end, Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / DAY_MS)
    const width = (next - day) * scale.dayWidth
    months.push({ day, left: scale.x(day), width, label: (width < 110 ? SHORT_MONTH : MONTH).format(date) })
    day = next
  }
  return months
}

export type Tick = { day: number; left: number; width: number; label: string; monday: boolean }

export function ticksIn(scale: Scale, left: number, right: number): Tick[] {
  const every = scale.dayWidth >= 22 ? 1 : 7
  const from = Math.max(0, Math.floor(left / scale.dayWidth) - 7), to = Math.min(scale.days, Math.ceil(right / scale.dayWidth) + 1)
  const ticks: Tick[] = []
  for (let i = from; i < to; i++) {
    const day = scale.from + i
    const monday = dateOf(day).getUTCDay() === 1
    if (every === 1 || monday) ticks.push({ day, left: scale.x(day), width: scale.dayWidth * every, label: String(dateOf(day).getUTCDate()), monday })
  }
  return ticks
}

export const nextZoom = (zoom: number, by: 1 | -1): number => (by > 0 ? ZOOMS.find(one => one > zoom) : ZOOMS.findLast(one => one < zoom)) ?? zoom

export const nearestDay = (scale: Scale, x: number): number => scale.from + Math.floor(x / scale.dayWidth)
