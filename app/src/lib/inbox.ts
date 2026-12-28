const ISO = /^\d{4}-\d{2}-\d{2}T/
const HOUR = 3600000

type Snooze = 'Later today' | 'Tomorrow' | 'Next week'

type InboxEntry = { id: string; at?: string; time?: string; issue?: string | null; kind?: string; read?: boolean; archived?: boolean; snoozed?: unknown; outcome?: string | undefined }

type Thread<T extends InboxEntry> = { id: string; latest: T; events: T[]; read: boolean }

export const SNOOZES: Snooze[] = ['Later today', 'Tomorrow', 'Next week']

const snoozedUntil = (n: { snoozed?: unknown } | null | undefined): number | null => (typeof n?.snoozed === 'string' && ISO.test(n.snoozed) ? Date.parse(n.snoozed) || null : null)

export const readOnSight = (n: Partial<InboxEntry> | null | undefined): boolean => n?.outcome !== 'waiting_input'

export const isSnoozed = (n: { snoozed?: unknown } | null | undefined, now: number = Date.now()): boolean => (snoozedUntil(n) ?? 0) > now

function noticeTime({ at, time }: InboxEntry, now: number): number {
  for (const value of [at, time]) {
    if (!value || !ISO.test(value)) continue
    const stamp = Date.parse(value)
    if (Number.isFinite(stamp)) return stamp
  }
  const age = /^(\d+)([mhd])$/.exec(time ?? '')
  if (age) return now - Number(age[1]) * (age[2] === 'd' ? 24 * HOUR : age[2] === 'h' ? HOUR : 60000)
  return -Infinity
}

export function threads<T extends InboxEntry>(list: readonly T[] | null | undefined): Thread<T>[] {
  const now = Date.now()
  const dated = (list ?? []).map(item => ({ item, at: noticeTime(item, now) }))
  return grouped(dated.sort((a, b) => b.at - a.at).map(row => row.item))
}

function grouped<T extends InboxEntry>(list: readonly T[]): Thread<T>[] {
  const byIssue = new Map<string, Thread<T>>()
  const out: Thread<T>[] = []
  for (const n of list) {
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

export const unreadCount = (inbox: readonly InboxEntry[] | null | undefined, now: number = Date.now()): number => grouped((inbox ?? []).filter(n => !n.read && !n.archived && !isSnoozed(n, now))).length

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
