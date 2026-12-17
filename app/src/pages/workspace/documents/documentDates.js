import { dayOf, dv, TODAY_SHORT } from '../common.jsx'

export const dates = ['Today', 'This month', 'Earlier']
const SHORT_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
export const updatedDay = doc => doc.updated ?? (doc.updatedAt ? SHORT_DAY.format(new Date(doc.updatedAt)) : '')
export const lastEdit = doc => doc.touched || dv(updatedDay(doc))
export const recentlyEdited = docs => [...docs].sort((a, b) => lastEdit(b) - lastEdit(a))
const groupOf = day => day === TODAY_SHORT ? 'Today' : day.slice(0, 3) === TODAY_SHORT.slice(0, 3) ? 'This month' : 'Earlier'
export const dateGroup = doc => groupOf(updatedDay(doc))

export const createdOn = doc => (doc.created || doc.revisions?.at(-1)?.date || updatedDay(doc)).split(',')[0]
export const createdGroup = doc => groupOf(createdOn(doc))

export function ago(day, stamp, now = Date.now()) {
  if (stamp) {
    const minutes = Math.floor((now - stamp) / 60000)
    if (minutes < 1) return 'just now'
    if (minutes < 60) return minutes + 'min ago'
    if (minutes < 24 * 60) return Math.floor(minutes / 60) + 'h ago'
  }
  const days = dayOf(TODAY_SHORT) - dayOf(day)
  if (days <= 0) return 'Today'
  if (days < 7) return days + 'd ago'
  if (days < 30) return Math.floor(days / 7) + 'w ago'
  return Math.floor(days / 30) + 'mo ago'
}
