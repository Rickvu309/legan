import { dv, TODAY_SHORT } from '../common.jsx'

// Viewing a document affects personal history only. Shared lists and the
// picker use edit time and the same month boundaries.
export const dates = ['Today', 'This month', 'Earlier']
export const lastEdit = doc => doc.touched || dv(doc.updated)
export const recentlyEdited = docs => [...docs].sort((a, b) => lastEdit(b) - lastEdit(a))
export const dateGroup = doc => doc.updated === TODAY_SHORT ? 'Today'
  : doc.updated.slice(0, 3) === TODAY_SHORT.slice(0, 3) ? 'This month' : 'Earlier'
