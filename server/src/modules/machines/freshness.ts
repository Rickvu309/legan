import type { Computer } from '../../../../shared/index.ts'

export const OFFLINE_AFTER_MS: number = 45_000
export const OLD_AFTER_MS: number = 24 * 60 * 60_000

export type Freshness = Pick<Computer, 'status'> & { detailsOld: boolean }

export function freshness(lastSeenAt: Date | null, now: Date): Freshness {
  if (!lastSeenAt) return { status: 'offline', detailsOld: false }
  const quiet = now.getTime() - lastSeenAt.getTime()
  return { status: quiet < OFFLINE_AFTER_MS ? 'online' : 'offline', detailsOld: quiet >= OLD_AFTER_MS }
}
