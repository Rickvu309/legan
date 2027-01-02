import type { LineReason, Project, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { unmergedOf } from '../kit/change.ts'
import { onGitHub } from '../kit/repository.ts'

const REVIEW_LIMIT = 3
export const MOST_REVIEWS = 20

export function reviewLimitOf(project: Pick<Project, 'reviewLimit'> | null | undefined): number {
  const limit = project?.reviewLimit
  return limit !== undefined && Number.isInteger(limit) && limit >= 1 && limit <= MOST_REVIEWS ? limit : REVIEW_LIMIT
}

export const inReview = (orders: readonly WorkOrder[], project: string): number => orders.filter(one => one.project === project && one.stage === 'review' && !one.archivedAt).length

function ended(order: WorkOrder | undefined, deliveries: readonly WorkDelivery[]): boolean {
  if (!order || order.canceledAt || order.archivedAt || order.stage === 'closed') return true
  const delivery = deliveries.find(one => one.id === order.latestDelivery)
  if (delivery?.pullRequest?.state === 'merged' && delivery.pullRequest.otherBranch) return true
  return order.stage === 'delivery_failed' && delivery?.reason === 'pull_request_closed'
}

const unseen = (order: WorkOrder | undefined): boolean => (order?.stage === 'accepted' || order?.stage === 'delivery_failed') && !!order.repository && !onGitHub(order.repository)

export function waitOf(order: Pick<WorkOrder, 'blockedBy'>, orders: ReadonlyMap<string, WorkOrder>, deliveries: readonly WorkDelivery[]): LineReason | null {
  const unmerged = unmergedOf(order, orders, deliveries)
  const over = unmerged.find(id => ended(orders.get(id), deliveries))
  if (over !== undefined) {
    const pull = deliveries.find(one => one.id === orders.get(over)?.latestDelivery)?.pullRequest
    return { kind: 'not_merged', order: over, ...(pull?.state === 'merged' && pull.otherBranch && pull.target && { target: pull.target }) }
  }
  if (!unmerged.length) return null
  return { kind: unmerged.every(id => unseen(orders.get(id))) ? 'unseen' : 'merge', orders: unmerged }
}
