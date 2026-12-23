import { useMemo } from 'react'
import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { ActivityItem } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { RecordComments } from '../kit/RecordComments.tsx'
import { eventsOf } from './events.ts'

const NONE: never[] = []

export function OrderActivity({ order, attempts }: { order: WorkOrder; attempts: readonly WorkAttempt[] }) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const name = useDisplayPeople().find(one => one.id === me)?.name ?? 'You'
  const reviews = useStore(s => s.workReviews) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  const events = useMemo(
    () => eventsOf(order, { attempts, reviews, deliveries }).map(({ id, at, text }) => ({ id, at, node: <ActivityItem actor={me} actorName={name} action={text} time={time(whenText(at))} /> })),
    [order, attempts, reviews, deliveries, me, name, time],
  )
  return <RecordComments on={{ kind: 'workOrder', id: order.id }} project={order.project} events={events} />
}
