const ISO = /^\d{4}-\d{2}-\d{2}T/
const HOUR = 3600000

export const SNOOZES = ['Later today', 'Tomorrow', 'Next week']

export const snoozedUntil = n => (typeof n?.snoozed === 'string' && ISO.test(n.snoozed) ? Date.parse(n.snoozed) || null : null)

export const readOnSight = n => n?.outcome !== 'waiting_input'

export const isSnoozed = (n, now = Date.now()) => (snoozedUntil(n) ?? 0) > now

export function threads(list) {
  const byIssue = new Map()
  const out = []
  for (const n of list ?? []) {
    const known = n.issue ? byIssue.get(n.issue) : undefined
    if (known) {
      known.events.push(n)
      if (!n.read) known.read = false
      continue
    }
    const thread = { id: n.id, latest: n, events: [n], read: !!n.read }
    if (n.issue) byIssue.set(n.issue, thread)
    out.push(thread)
  }
  return out
}

export const unreadCount = (inbox, now = Date.now()) => threads((inbox ?? []).filter(n => !n.read && !n.archived && !isSnoozed(n, now))).length

export function nextWake(inbox, now = Date.now()) {
  let soonest = null
  for (const n of inbox ?? []) {
    const at = snoozedUntil(n)
    if (at !== null && at > now && (soonest === null || at < soonest)) soonest = at
  }
  return soonest
}

export function wakeTime(choice, now = new Date()) {
  if (choice === 'Later today') return new Date(now.getTime() + 3 * HOUR).toISOString()
  const days = choice === 'Next week' ? ((8 - now.getDay()) % 7 || 7) : 1
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 8, 0).toISOString()
}
