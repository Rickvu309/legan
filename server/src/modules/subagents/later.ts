import type { AccountId, Platform, Tx } from '../../platform/index.ts'

export const LATER_TOPIC = 'subagents.look'
export const LONGEST_WAIT_MS = 20 * 60 * 60_000
export type Later = { accountId: AccountId; sessionId: string; at: string; since: string }

export const createLater = ({ outbox, clock }: Pick<Platform, 'outbox' | 'clock'>) => {
  const add = (tx: Tx, accountId: AccountId, sessionId: string, at: Date): Promise<void> => {
    const since = clock.now().toISOString()
    const hop = Math.floor((at.getTime() - clock.now().getTime()) / LONGEST_WAIT_MS)
    return outbox.add(tx, LATER_TOPIC, `${accountId}:${sessionId}:${at.getTime()}:${hop}`, { accountId, sessionId, at: at.toISOString(), since } satisfies Later)
  }
  const isDue = ({ at, since }: Later): boolean => {
    const now = clock.now().getTime()
    const wait = Math.min(new Date(at).getTime(), new Date(since).getTime() + LONGEST_WAIT_MS) - now
    if (wait > 0) throw Object.assign(new Error('Not due yet.'), { notDueMs: wait })
    return new Date(at).getTime() <= now
  }
  return { add, isDue }
}
