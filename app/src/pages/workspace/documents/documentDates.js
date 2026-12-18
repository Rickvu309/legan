import { available } from '../../../lib/available.js'
import { dayOf, dv, longDate, nowTime, TODAY_SHORT } from '../kit/dates.js'
import { calendarDays, dayGroup, dayText, longDayText, timeText } from './calendar.js'

export const dates = ['Today', 'This month', 'Earlier']

const realClock = () => !available('demoCalendar')

export const todayShort = () => realClock() ? dayText(Date.now()) : TODAY_SHORT
export const todayLong = () => realClock() ? longDayText(Date.now()) : longDate(TODAY_SHORT)
export const timeNow = () => realClock() ? timeText(Date.now()) : nowTime()
export const firstRevision = (who, body, time) => available('localDocuments') ? { revision: 1, revisions: [{ n: 1, who, date: todayLong(), ...(time ? { time } : {}), body }] } : {}

const parsed = iso => Date.parse(iso ?? '') || 0
export const editStamp = doc => doc.touched || (realClock() ? parsed(doc.updatedAt) : 0)
export const createStamp = doc => realClock() ? parsed(doc.createdAt) || editStamp(doc) : 0

export function updatedDay(doc) {
  const at = realClock() && editStamp(doc)
  if (at) return dayText(at)
  return doc.updated ?? (doc.updatedAt ? dayText(new Date(doc.updatedAt)) : '')
}
export function editedWhen(doc) {
  const at = realClock() && editStamp(doc)
  return at ? `${dayText(at)}, ${timeText(at)}` : updatedDay(doc)
}
export const daysSince = (day, stamp, now = Date.now()) => stamp ? calendarDays(stamp, now) : dayOf(TODAY_SHORT) - dayOf(day)
export const lastEdit = doc => editStamp(doc) || dv(updatedDay(doc))
export const recentlyEdited = docs => [...docs].sort((a, b) => lastEdit(b) - lastEdit(a))
const groupOf = (day, stamp) => stamp ? dayGroup(stamp, Date.now())
  : day === TODAY_SHORT ? 'Today' : day.slice(0, 3) === TODAY_SHORT.slice(0, 3) ? 'This month' : 'Earlier'
export const dateGroup = doc => groupOf(updatedDay(doc), editStamp(doc))

export function createdOn(doc) {
  const at = createStamp(doc)
  if (at) return dayText(at)
  return (doc.created || doc.revisions?.at(-1)?.date || updatedDay(doc)).split(',')[0]
}
export const createdSort = doc => createStamp(doc) || dv(createdOn(doc))
export const createdGroup = doc => groupOf(createdOn(doc), createStamp(doc))

export function ago(day, stamp, now = Date.now()) {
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
export const daysSinceDate = date => realClock() && parsed(date) ? calendarDays(parsed(date), Date.now())
  : dayOf(TODAY_SHORT) - dayOf(String(date).replace(/, \d{4}$/, ''))
