import type { LineReason, Project, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { unmergedOf } from '../kit/change.ts'

const REVIEW_LIMIT = 3
export const MOST_REVIEWS = 20

export function reviewLimitOf(project: Pick<Project, 'reviewLimit'> | null | undefined): number {
  const limit = project?.reviewLimit
  return limit !== undefined && Number.isInteger(limit) && limit >= 1 && limit <= MOST_REVIEWS ? limit : REVIEW_LIMIT
}

export const isInLine = ({ line }: Pick<WorkOrder, 'line'>): boolean => !!line && !line.left

export const inReview = (orders: readonly WorkOrder[], project: string): number => orders.filter(one => one.project === project && one.stage === 'review' && !one.archivedAt).length

function ended(order: WorkOrder | undefined, deliveries: readonly WorkDelivery[]): boolean {
  if (!order || order.canceledAt || order.archivedAt || order.stage === 'closed') return true
  return order.stage === 'delivery_failed' && deliveries.find(one => one.id === order.latestDelivery)?.reason === 'pull_request_closed'
}

export function waitOf(order: Pick<WorkOrder, 'blockedBy'>, orders: ReadonlyMap<string, WorkOrder>, deliveries: readonly WorkDelivery[]): LineReason | null {
  const unmerged = unmergedOf(order, orders, deliveries)
  const over = unmerged.find(id => ended(orders.get(id), deliveries))
  if (over !== undefined) return { kind: 'not_merged', order: over }
  return unmerged.length ? { kind: 'merge', orders: unmerged } : null
}
