export type Connection = { generation: number; rotatedAt: Date | null; endedAt: Date | null }

export const GRACE_MS = 60_000

const inGrace = ({ generation, rotatedAt }: Connection, used: number, now: Date): boolean =>
  used === generation - 1 && rotatedAt !== null && now.getTime() - rotatedAt.getTime() < GRACE_MS

export function codeTurn({ generation, endedAt }: Connection, isExpired: boolean): 'connect' | 'end' | 'refuse' {
  if (endedAt) return 'refuse'
  if (generation > 0) return 'end'
  return isExpired ? 'refuse' : 'connect'
}

export function refreshTurn(connection: Connection, used: number, now: Date): 'rotate' | 'again' | 'end' | 'refuse' {
  const { generation, endedAt } = connection
  if (endedAt || used > generation) return 'refuse'
  if (used === generation) return 'rotate'
  return inGrace(connection, used, now) ? 'again' : 'end'
}

export const accessHolds = (connection: Connection, used: number, now: Date): boolean =>
  !connection.endedAt && (used === connection.generation || inGrace(connection, used, now))
