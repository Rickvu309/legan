import type { WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { isLate } from './words.ts'

const EVERY_MS = 10 * 60_000

export const duePulls = (open: readonly { id: string; seenAt: string }[], asked: ReadonlyMap<string, number>, now: number): string[] =>
  open.filter(({ id, seenAt }) => now - Math.max(Date.parse(seenAt) || 0, asked.get(id) ?? 0) >= EVERY_MS).map(one => one.id)

export const mayHaveChanged = ({ stage }: Pick<WorkOrder, 'stage'>, delivery: Pick<WorkDelivery, 'reason' | 'pullRequest'>): boolean =>
  isLate(delivery) || (stage === 'delivered' && !!delivery.pullRequest && delivery.pullRequest.state !== 'merged')
