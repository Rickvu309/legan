import { useMemo } from 'react'
import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { StepItem } from '../kit/Step.tsx'
import { RecordComments } from '../kit/RecordComments.tsx'
import { eventsOf } from './events.ts'

const NONE: never[] = []

export function OrderActivity({ order, attempts }: { order: WorkOrder; attempts: readonly WorkAttempt[] }) {
  const reviews = useStore(s => s.workReviews) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  const events = useMemo(
    () => eventsOf(order, { attempts, reviews, deliveries }).map(event => ({ id: event.id, at: event.at, node: <StepItem event={event} /> })),
    [order, attempts, reviews, deliveries],
  )
  return <RecordComments on={{ kind: 'workOrder', id: order.id }} project={order.project} events={events} />
}
