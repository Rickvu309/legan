const ISO = /^\d{4}-\d{2}-\d{2}T/
const HOUR = 3600000

type Snooze = 'Later today' | 'Tomorrow' | 'Next week'

type InboxEntry = { id: string; issue?: string | null; kind?: string; read?: boolean; archived?: boolean; snoozed?: unknown; outcome?: string | undefined }

type Thread<T extends InboxEntry> = { id: string; latest: T; events: T[]; read: boolean }

export const SNOOZES: Snooze[] = ['Later today', 'Tomorrow', 'Next week']

export const snoozedUntil = (n: { snoozed?: unknown } | null | undefined): number | null => (typeof n?.snoozed === 'string' && ISO.test(n.snoozed) ? Date.parse(n.snoozed) || null : null)

export const readOnSight = (n: Partial<InboxEntry> | null | undefined): boolean => n?.outcome !== 'waiting_input'

export const isSnoozed = (n: { snoozed?: unknown } | null | undefined, now: number = Date.now()): boolean => (snoozedUntil(n) ?? 0) > now

export function threads<T extends InboxEntry>(list: readonly T[] | null | undefined): Thread<T>[] {
  const byIssue = new Map<string, Thread<T>>()
  const out: Thread<T>[] = []
  for (const n of list ?? []) {
    const known = n.issue ? byIssue.get(n.issue) : undefined
    if (known) {
      known.events.push(n)
      if (!n.read) known.read = false
      continue
    }
    const thread: Thread<T> = { id: n.id, latest: n, events: [n], read: !!n.read }
    if (n.issue) byIssue.set(n.issue, thread)
    out.push(thread)
  }
  return out
}

export const unreadCount = (inbox: readonly InboxEntry[] | null | undefined, now: number = Date.now()): number => threads((inbox ?? []).filter(n => !n.read && !n.archived && !isSnoozed(n, now))).length

export function nextWake(inbox: readonly InboxEntry[] | null | undefined, now: number = Date.now()): number | null {
  let soonest: number | null = null
  for (const n of inbox ?? []) {
    const at = snoozedUntil(n)
    if (at !== null && at > now && (soonest === null || at < soonest)) soonest = at
  }
  return soonest
}

export function wakeTime(choice: string, now: Date = new Date()): string {
  if (choice === 'Later today') return new Date(now.getTime() + 3 * HOUR).toISOString()
  const days = choice === 'Next week' ? ((8 - now.getDay()) % 7 || 7) : 1
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 8, 0).toISOString()
}
