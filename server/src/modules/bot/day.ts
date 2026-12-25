export type Local = { day: string; minute: number }

export type Quiet = { from: number; to: number }

export const DAY_MINUTES = 24 * 60
export const MORNING = 8 * 60
export const EVENING = 18 * 60
const LOOK_AT_MOST = 60
const DAY_MS = DAY_MINUTES * 60_000
const TAKES_OVER_WITHIN = 120
const HOUR_MS = 60 * 60_000
export const NOTE_MINUTES = 60

const partsIn = (timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

export function isZone(name: string): boolean {
  try {
    partsIn(name)
    return true
  } catch {
    return false
  }
}

export function localAt(at: Date, zone: string): Local {
  const part = Object.fromEntries(partsIn(zone).formatToParts(at).map(({ type, value }) => [type, value]))
  return { day: `${part['year']}-${part['month']}-${part['day']}`, minute: Number(part['hour']) * 60 + Number(part['minute']) }
}

const nextDay = (day: string): string => new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10)

function startOf(day: string, zone: string): Date {
  let before = Date.parse(day) - DAY_MS
  let at = Date.parse(day) + DAY_MS
  while (at - before > 1) {
    const middle = Math.floor((before + at) / 2)
    if (localAt(new Date(middle), zone).day >= day) at = middle
    else before = middle
  }
  return new Date(at)
}

export const edgesOf = (day: string, zone: string): { from: Date; to: Date } => ({ from: startOf(day, zone), to: startOf(nextDay(day), zone) })

export const inQuiet = ({ from, to }: Quiet, minute: number): boolean => (from <= to ? minute >= from && minute < to : minute >= from || minute < to)

export const morningOf = (quiet: Quiet): number => (inQuiet(quiet, MORNING) ? quiet.to : MORNING)

export const isMorning = (quiet: Quiet, minute: number): boolean => minute >= morningOf(quiet) && !inQuiet(quiet, minute)

export const takesOver = (quiet: Quiet, at: number): boolean => at <= (quiet.to > morningOf(quiet) ? MORNING : Math.max(morningOf(quiet), quiet.to + TAKES_OVER_WITHIN))

export function noteDay(now: Date, zone: string, at: number): string | null {
  const local = localAt(now, zone)
  const before = localAt(new Date(now.getTime() - HOUR_MS), zone)
  if (local.minute >= at && (before.day < local.day || before.minute < at)) return local.day
  return before.day < local.day && before.minute < at ? before.day : null
}

export const restWaitsFor = (quiet: Quiet, minute: number): 'morning' | 'evening' => (minute < EVENING && !inQuiet(quiet, EVENING) ? 'evening' : 'morning')

export function nextLook(now: Date, quiet: Quiet, minute: number, note: number | null = null): Date {
  const until = (target: number) => (target - minute + DAY_MINUTES) % DAY_MINUTES || DAY_MINUTES
  const minutes = Math.min(until(morningOf(quiet)), until(EVENING), ...(note === null ? [] : [until(note), until((note + NOTE_MINUTES) % DAY_MINUTES)]), LOOK_AT_MOST)
  return new Date(Math.floor(now.getTime() / 60_000) * 60_000 + minutes * 60_000)
}

export const clockText = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

export function minuteOf(text: string): number {
  const [hours = 0, minutes = 0] = text.split(':').map(Number)
  return hours * 60 + minutes
}
