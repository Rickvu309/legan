import type { Computer, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { isLate } from './words.ts'

const EVERY_MS = 30_000
const AT_ONCE = 10

export const canRefresh = (computer: Pick<Computer, 'status' | 'pausedAt'> | undefined): boolean => !computer || (computer.status === 'online' && !computer.pausedAt)

export const duePulls = (open: readonly { id: string; seenAt: string }[], asked: ReadonlyMap<string, number>, now: number): string[] =>
  open.map(({ id, seenAt }) => ({ id, last: Math.max(Date.parse(seenAt) || 0, asked.get(id) ?? 0) }))
    .filter(one => now - one.last >= EVERY_MS)
    .toSorted((a, b) => a.last - b.last)
    .slice(0, AT_ONCE)
    .map(one => one.id)

export const mayHaveChanged = ({ stage }: Pick<WorkOrder, 'stage'>, delivery: Pick<WorkDelivery, 'reason' | 'pullRequest' | 'unseen'>): boolean => {
  if (delivery.unseen?.reason === 'factory_access_lost') return false
  const pull = delivery.pullRequest
  return isLate(delivery) || (!!pull && pull.state !== 'merged' && (stage === 'delivered' || (pull.state === 'open' && stage !== 'canceled' && stage !== 'delivering')))
}
