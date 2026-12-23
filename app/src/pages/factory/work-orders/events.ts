import type { WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../../shared/index.ts'

export type OrderEvent = { id: string; at: string; text: string }

type Facts = { attempts: readonly WorkAttempt[]; reviews: readonly WorkReview[]; deliveries: readonly WorkDelivery[] }

export function eventsOf(order: Pick<WorkOrder, 'id' | 'createdAt' | 'canceledAt'>, { attempts, reviews, deliveries }: Facts): OrderEvent[] {
  const numberOf = (id: string) => attempts.find(one => one.id === id)?.n ?? 0
  return [
    { id: 'created', at: order.createdAt, text: 'created the work order' },
    ...attempts.map(({ id, n, startedAt }) => ({ id, at: startedAt, text: `started attempt ${n}` })),
    ...reviews.filter(one => one.order === order.id).map(review => ({ id: review.id, at: review.at, text: review.decision === 'accepted' ? `accepted attempt ${numberOf(review.attempt)}` : `asked for changes after attempt ${numberOf(review.attempt)}` })),
    ...deliveries.filter(one => one.order === order.id && one.state === 'delivered').map(delivery => ({ id: delivery.id, at: delivery.endedAt ?? delivery.startedAt, text: `delivered attempt ${numberOf(delivery.attempt)}` })),
    ...(order.canceledAt ? [{ id: 'canceled', at: order.canceledAt, text: 'canceled the work order' }] : []),
  ].toSorted((a, b) => a.at.localeCompare(b.at))
}
