const ISO = /^\d{4}-\d{2}-\d{2}T/
const HOUR = 3600000

export const SNOOZES = ['Later today', 'Tomorrow', 'Next week']

export const snoozedUntil = n => (typeof n?.snoozed === 'string' && ISO.test(n.snoozed) ? Date.parse(n.snoozed) || null : null)

export const isSnoozed = (n, now = Date.now()) => (snoozedUntil(n) ?? 0) > now

export const unreadCount = (inbox, now = Date.now()) => (inbox ?? []).filter(n => !n.read && !n.archived && !isSnoozed(n, now)).length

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
