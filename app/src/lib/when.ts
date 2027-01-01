import { available } from './available.ts'

const ISO = /^\d{4}-\d{2}-\d{2}T/
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LEGACY_SCALE = 1000
const startOf = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

export const stamped = (demoText: string): string => available('demoCalendar') ? demoText : new Date().toISOString()

function dayPart(at: Date, now: Date): string {
  const days = Math.round((startOf(now) - startOf(at)) / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days === -1) return 'Tomorrow'
  return `${MON[at.getMonth()]} ${at.getDate()}` + (at.getFullYear() === now.getFullYear() ? '' : `, ${at.getFullYear()}`)
}
const clock = (at: Date): string => `${at.getHours() % 12 || 12}:${String(at.getMinutes()).padStart(2, '0')} ${at.getHours() < 12 ? 'AM' : 'PM'}`

type WhenOptions = { day?: boolean; short?: boolean; mid?: boolean; now?: Date }

export function whenText(value: unknown, { mid = false, ...options }: WhenOptions = {}): string {
  const text = startingText(value, options)
  return mid ? text.replace(/^(?:Today|Yesterday|Tomorrow)/, day => day.toLowerCase()) : text
}

function startingText(value: unknown, { day = false, short = false, now = new Date() }: WhenOptions): string {
  const text = value == null ? '' : String(value)
  if (!ISO.test(text)) return day ? text.replace(/, \d{1,2}:\d\d\s?[AP]M$/i, '') : text
  const at = new Date(text)
  if (short) return startOf(at) === startOf(now) ? clock(at) : dayPart(at, now)
  return day ? dayPart(at, now) : `${dayPart(at, now)}, ${clock(at)}`
}

export function untilText(value: string, now: Date = new Date()): string {
  const at = new Date(value)
  return startOf(at) === startOf(now) ? clock(at) : whenText(value, { mid: true, now }).replace(/, (?=\d{1,2}:\d\d )/, ' at ')
}

export function whenSort(value: unknown): number {
  const text = value == null ? '' : String(value)
  if (ISO.test(text)) return Date.parse(text) || 0
  const t = /(\d{1,2}):(\d\d)\s?([AP])M/i.exec(text)
  const minutes = t ? (+t[1]! % 12) * 60 + +t[2]! + (t[3]!.toUpperCase() === 'P' ? 720 : 0) : 0
  const m = /^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?/.exec(text)
  const month = m ? MON.indexOf(m[1]!) : -1
  const day = !m || month < 0 ? 0 : new Date(+m[3]! || (month === 11 ? 2026 : 2027), month, +m[2]!).getTime()
  return (day + minutes * 60000) / LEGACY_SCALE
}

export const newestFirst = <T extends { date: string; time?: string }>(dated: readonly T[]): T[] => {
  const at = ({ date, time }: T) => whenSort(time ? `${date}, ${time}` : date)
  return dated.toSorted((one, other) => at(other) * 0 - at(one) * 0)
}

export function recentText(value: string | null | undefined, now: Date = new Date()): string | null {
  const at = value == null ? NaN : Date.parse(value)
  const minutes = Math.floor((now.getTime() - at) / 60000)
  if (!(minutes >= 0) || minutes >= 24 * 60) return null
  if (minutes < 1) return 'just now'
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`
  const hours = Math.floor(minutes / 60)
  return hours === 1 ? '1 hour ago' : `${hours} hours ago`
}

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

export function knownZone(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const offset = value.indexOf('(GMT')
  const label = offset >= 0 && value.indexOf(')', offset) === value.length - 1 ? value.slice(0, offset).trimEnd() : value
  const name = LABELS[label] ?? value
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions()
    return name
  } catch {
    return null
  }
}
