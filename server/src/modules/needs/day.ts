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

const partsIn = (timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function knownZone(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const offset = value.indexOf('(GMT')
  const label = offset >= 0 && value.indexOf(')', offset) === value.length - 1 ? value.slice(0, offset).trimEnd() : value
  const name = LABELS[label] ?? value
  try {
    partsIn(name)
    return name
  } catch {
    return null
  }
}

export const zoneOf = (value: unknown): string => knownZone(value) ?? 'UTC'

export type Calendar = { today: string; startOf(day: string): string | null }

export function calendarIn(timeZone: string, now: Date): Calendar {
  const format = partsIn(timeZone)
  const wall = (at: number): number => {
    const part = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, Number(value)]))
    return Date.UTC(part['year']!, part['month']! - 1, part['day'], part['hour'], part['minute'], part['second'])
  }
  const startIn = (day: string): string | null => {
    const midnight = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(day) : NaN
    if (Number.isNaN(midnight)) return null
    const near = midnight - (wall(midnight) - midnight)
    const exact = midnight - (wall(near) - near)
    return new Date(wall(exact) < midnight ? near : exact).toISOString()
  }
  const starts = new Map<string, string | null>()
  return {
    today: new Date(wall(now.getTime())).toISOString().slice(0, 10),
    startOf(day) {
      const known = starts.get(day)
      if (known !== undefined) return known
      const start = startIn(day)
      starts.set(day, start)
      return start
    },
  }
}
