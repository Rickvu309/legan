const dayFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

type FeedEntry = { time?: string | undefined; at?: string | undefined }

export const nowIso = (): string => new Date().toISOString()

export const fromServer = (entry: unknown): boolean => typeof (entry as { issue?: unknown } | null | undefined)?.issue === 'string'

export function placeByTime<T extends FeedEntry>(list: readonly T[], entry: T): T[] {
  if (!entry.at) return [...list, entry]
  const at = list.findIndex(x => x.at && x.at > entry.at!)
  return at < 0 ? [...list, entry] : [...list.slice(0, at), entry, ...list.slice(at)]
}

export function feedTime(entry: FeedEntry, now: Date = new Date()): string {
  if (!entry.at || !/^\d{4}-\d{2}-\d{2}T/.test(entry.at)) return entry.time ?? ''
  const when = new Date(entry.at)
  if (Number.isNaN(when.getTime())) return entry.time ?? ''
  const sameDay = when.toDateString() === now.toDateString()
  return sameDay ? timeFmt.format(when) : `${dayFmt.format(when)}, ${timeFmt.format(when)}`
}
