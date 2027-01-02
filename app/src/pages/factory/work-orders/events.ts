import type { WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { stepOf, type StepEvent } from '../kit/steps.ts'

type Facts = { attempts: readonly WorkAttempt[]; reviews: readonly WorkReview[]; deliveries: readonly WorkDelivery[] }

export function eventsOf(order: Pick<WorkOrder, 'id' | 'createdAt' | 'canceledAt' | 'createdBy' | 'readyBy' | 'canceledBy'>, { attempts, reviews, deliveries }: Facts): StepEvent[] {
  const numberOf = (id: string) => attempts.find(one => one.id === id)?.n ?? 0
  return [
    { id: 'created', at: order.createdAt, text: 'created the work order', step: order.createdBy },
    ...(order.readyBy ? [{ id: 'ready', at: order.readyBy.at, text: 'made the work order ready', step: order.readyBy }] : []),
    ...attempts.map(({ id, n, startedAt, startedBy }) => ({ id, at: startedAt, text: `started attempt ${n}`, step: startedBy })),
    ...attempts.flatMap(({ id, n, press }) => (press?.startedBy ? [{ id: `${id}:checks`, at: press.at, text: `ran the checks of attempt ${n}`, step: press.startedBy }] : [])),
    ...reviews.filter(one => one.order === order.id).map(review => ({ id: review.id, at: review.at, text: review.decision === 'accepted' ? `accepted attempt ${numberOf(review.attempt)}` : `asked for changes after attempt ${numberOf(review.attempt)}`, step: stepOf(review) })),
    ...deliveries.filter(one => one.order === order.id && one.state === 'delivered').map(delivery => ({ id: delivery.id, at: delivery.endedAt ?? delivery.startedAt, text: `delivered attempt ${numberOf(delivery.attempt)}`, step: delivery.startedBy })),
    ...(order.canceledAt ? [{ id: 'canceled', at: order.canceledAt, text: 'canceled the work order', step: order.canceledBy }] : []),
  ].toSorted((a, b) => b.at.localeCompare(a.at))
}
