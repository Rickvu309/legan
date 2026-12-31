export const LONG_WAIT_MS = 60 * 60_000

const timeIn = (at: Date, timeZone: string): string => {
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone }).format(at)
  return `${day} at ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(at)}`
}

const isZone = (zone: unknown): zone is string => {
  if (typeof zone !== 'string' || !zone) return false
  try {
    return !!new Intl.DateTimeFormat('en-GB', { timeZone: zone })
  } catch {
    return false
  }
}

export const saysLongWait = (until: Date, zone: unknown): string =>
  `Legan is at its plan limit. It goes on by itself on ${isZone(zone) ? timeIn(until, zone) : `${timeIn(until, 'UTC')} UTC`}.`
