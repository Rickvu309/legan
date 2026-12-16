import { toast } from '../../../design-system'
import { getState, update } from '../../../lib/store.js'
import { isLive, latestRun } from '../agentSession.js'
import { markSeen } from '../sessions.js'

// Triage for Work, as Linear's Workbench does it: the person decides when work is handled.
// Sessions (state.agentSessions) and chats (state.runs) carry the same fields; see workList.js.

const now = () => new Date().toISOString()
const KEY = { session: 'agentSessions', chat: 'runs' }

export function kindOf(state, id) {
  if (state.agentSessions.some(s => s.id === id)) return 'session'
  if (state.runs.some(r => r.id === id)) return 'chat'
  return null
}

export const itemOf = (state, id) => state.agentSessions.find(s => s.id === id) ?? state.runs.find(r => r.id === id) ?? null

export function patchItem(id, changes) {
  update(s => {
    const key = KEY[kindOf(s, id)]
    if (!key) return {}
    return { [key]: s[key].map(x => x.id === id ? { ...x, ...(typeof changes === 'function' ? changes(x) : changes) } : x) }
  })
}

// Done: out of the open list, into Done. Not done: back. Marking done also ends a snooze.
export const markDone = (id, done = true) => patchItem(id, done ? { doneAt: now(), snooze: null } : { doneAt: null })

// until: 'attention' (hidden while Legan works), or an ISO time.
export function snooze(id, until, label) {
  patchItem(id, { snooze: until })
  toast(label ?? 'Snoozed', { action: 'Undo', onAction: () => patchItem(id, { snooze: null }) })
}

export const unsnooze = id => patchItem(id, { snooze: null })
export const pin = (id, on = true) => patchItem(id, { pinned: on })

// Unread again, or read: for a session, read means everything Legan said so far is seen.
export function markUnread(id, on = true) {
  patchItem(id, { markedUnread: on })
  if (!on && kindOf(getState(), id) === 'session') markSeen(id)
}

// Undo puts it back where it was, done or not.
export function archive(id) {
  const doneAt = itemOf(getState(), id)?.doneAt ?? null
  patchItem(id, { archivedAt: now() })
  toast('Archived', { action: 'Undo', onAction: () => patchItem(id, { archivedAt: null, doneAt }) })
}

// Unarchiving returns work to the open list, even if auto-archive took it from Done.
export const unarchive = id => patchItem(id, { archivedAt: null, doneAt: null })

export const rename = (id, title) => patchItem(id, { title })
export const setProject = (id, project) => patchItem(id, { project })
export const removeFromParent = id => patchItem(id, { parent: null })

// Linear's "Mark all merged work as done", as "Mark all closed work as done": work is closed when its issue is done or canceled.
export function markCompletedIssuesDone() {
  const s = getState()
  const closed = new Set(s.issues.filter(i => i.status === 'done' || i.status === 'canceled').map(i => i.id))
  const ids = s.agentSessions.filter(x => x.issue && closed.has(x.issue) && !x.doneAt && !isLive(latestRun(x))).map(x => x.id)
  ids.forEach(id => markDone(id))
  toast(ids.length ? `Marked ${ids.length} as done` : 'No work on closed issues')
  return ids.length
}

// Snooze lengths, from now.
export function snoozeUntil(choice, from = new Date()) {
  const d = new Date(from)
  if (choice === 'hour') d.setHours(d.getHours() + 1)
  if (choice === 'tomorrow') { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0) }
  if (choice === 'week') { d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0) }
  return d.toISOString()
}
