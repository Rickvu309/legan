export const GRACE_MS = 60_000

type Used = { replacedAt: Date | null; endedAt: Date | null }

const inGrace = (replacedAt: Date, now: Date): boolean => now.getTime() - replacedAt.getTime() < GRACE_MS

export function codeTurn({ generation, endedAt }: { generation: number; endedAt: Date | null }, isExpired: boolean): 'connect' | 'end' | 'refuse' {
  if (endedAt) return 'refuse'
  if (generation > 0) return 'end'
  return isExpired ? 'refuse' : 'connect'
}

export function refreshTurn({ replacedAt, endedAt }: Used, now: Date): 'rotate' | 'again' | 'end' | 'refuse' {
  if (endedAt) return 'refuse'
  if (!replacedAt) return 'rotate'
  return inGrace(replacedAt, now) ? 'again' : 'end'
}

export const accessHolds = ({ replacedAt, endedAt }: Used, now: Date): boolean => !endedAt && (!replacedAt || inGrace(replacedAt, now))
