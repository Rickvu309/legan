import { dayOf, dv, TODAY_SHORT } from '../common.jsx'

// Viewing a document affects personal history only. Shared lists and the
// picker use edit time and the same month boundaries.
export const dates = ['Today', 'This month', 'Earlier']
export const lastEdit = doc => doc.touched || dv(doc.updated)
export const recentlyEdited = docs => [...docs].sort((a, b) => lastEdit(b) - lastEdit(a))
const groupOf = day => day === TODAY_SHORT ? 'Today' : day.slice(0, 3) === TODAY_SHORT.slice(0, 3) ? 'This month' : 'Earlier'
export const dateGroup = doc => groupOf(doc.updated)

export const createdOn = doc => (doc.created || doc.revisions?.at(-1)?.date || doc.updated).split(',')[0]
export const createdGroup = doc => groupOf(createdOn(doc))

// Linear's short relative time: "just now", "21min ago", "9h ago", "3d ago", "2w ago".
// A record without a timestamp only knows its day.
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
