import type { Block, Doc } from '../../../../../shared/index.ts'
import { available } from '../../../lib/available.ts'
import { dayOf, dv, nowTime, shortDate, toIso, TODAY_SHORT } from '../kit/dates.ts'
import { calendarDays, dayGroup, dayText, longDayText, timeText } from './calendar.ts'

export const dates = ['Today', 'This month', 'Earlier']

type Dated = Pick<Doc, 'touched' | 'viewed' | 'updatedAt' | 'createdAt' | 'updated' | 'revisions'> & { created?: string }

const realClock = () => !available('demoCalendar')

export const longDate = (s: string | null | undefined) => {
  const iso = toIso(s)
  return iso && `${shortDate(iso).split(',')[0]}, ${iso.slice(0, 4)}`
}
export const todayShort = () => realClock() ? dayText(Date.now()) : TODAY_SHORT
export const deletedDay = (at: number) => realClock() || Date.now() - at >= 864e5 ? dayText(at) : TODAY_SHORT
export const todayLong = () => realClock() ? longDayText(Date.now()) : longDate(TODAY_SHORT)
export const timeNow = () => realClock() ? timeText(Date.now()) : nowTime()
export const firstRevision = (who: string, title: string, body: Block[], time?: string): Pick<Doc, 'revision' | 'revisions'> => available('localDocuments') ? { revision: 1, revisions: [{ n: 1, who, title, date: todayLong(), ...(time ? { time } : {}), body }] } : {}

const parsed = (iso: string | null | undefined) => Date.parse(iso ?? '') || 0
export const editStamp = (doc: Dated) => doc.touched || (realClock() ? parsed(doc.updatedAt) : 0)
export const createStamp = (doc: Dated) => realClock() ? parsed(doc.createdAt) || editStamp(doc) : 0

export function updatedDay(doc: Dated) {
  const at = realClock() && editStamp(doc)
  if (at) return dayText(at)
  return doc.updated ?? (doc.updatedAt ? shortDate(new Date(doc.updatedAt)) : '')
}
export function editedWhen(doc: Dated) {
  const at = realClock() && editStamp(doc)
  return at ? `${dayText(at)}, ${timeText(at)}` : updatedDay(doc)
}
export const daysSince = (day: string, stamp: number, now = Date.now()) => stamp ? calendarDays(stamp, now) : dayOf(TODAY_SHORT) - dayOf(day)
export const lastEdit = (doc: Dated) => editStamp(doc) || dv(updatedDay(doc))
export const recentlyEdited = <T extends Dated>(docs: T[]) => [...docs].sort((a, b) => lastEdit(b) - lastEdit(a))
const groupOf = (day: string, stamp: number, now = Date.now()) => stamp ? dayGroup(stamp, now)
  : day === TODAY_SHORT ? 'Today' : day.slice(0, 3) === TODAY_SHORT.slice(0, 3) ? 'This month' : 'Earlier'
export const dateGroup = (doc: Dated, now = Date.now()) => groupOf(updatedDay(doc), editStamp(doc), now)

export const writtenAt = (doc: Dated, real: boolean) => Math.max(doc.touched || 0, real ? parsed(doc.updatedAt) : 0)
export const activityStamp = (doc: Dated, real = realClock()) => Math.max(doc.viewed || 0, writtenAt(doc, real))
export const viewedLast = (doc: Dated, real = realClock()) => (doc.viewed || 0) > writtenAt(doc, real)
export const recentGroup = (doc: Dated, now = Date.now()) => groupOf(updatedDay(doc), activityStamp(doc), now)

export function createdOn(doc: Dated) {
  const at = createStamp(doc)
  if (at) return dayText(at)
  return (doc.created || doc.revisions?.at(-1)?.date || updatedDay(doc)).split(',')[0] ?? ''
}
export const createdSort = (doc: Dated) => createStamp(doc) || dv(createdOn(doc))
export const createdGroup = (doc: Dated, now = Date.now()) => groupOf(createdOn(doc), createStamp(doc), now)

export function ago(day: string, stamp: number, now = Date.now()) {
  if (stamp) {
    const minutes = Math.floor((now - stamp) / 60000)
    if (minutes < 1) return 'just now'
    if (minutes < 60) return minutes + 'min ago'
    if (minutes < 24 * 60) return Math.floor(minutes / 60) + 'h ago'
  }
  const days = daysSince(day, stamp, now)
  if (days <= 0) return 'Today'
  if (days < 7) return days + 'd ago'
  if (days < 30) return Math.floor(days / 7) + 'w ago'
  return Math.floor(days / 30) + 'mo ago'
}
export const daysSinceDate = (date: string | null | undefined) => realClock() && parsed(date) ? calendarDays(parsed(date), Date.now())
  : dayOf(TODAY_SHORT) - dayOf(String(date).replace(/, \d{4}$/, ''))
