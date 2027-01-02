import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { mayChangeTarget } from '../orderLocks.ts'
import type { SlotProps } from '../work-orders/slots.ts'
import { BuildWith, BuiltWith } from './BuildWith.tsx'
import { useTarget } from './useTarget.ts'

const ranOn = (order: WorkOrder, attempts: readonly WorkAttempt[]) => mayChangeTarget(order.stage) ? undefined : attempts.find(one => one.id === (order.acceptedAttempt ?? order.latestAttempt))?.target

export function TargetSlot({ order, attempts }: SlotProps) {
  const pull = useStore(s => s.workDeliveries?.find(one => one.id === order.latestDelivery)?.pullRequest)
  if (order.stage === 'delivered' && pull?.state === 'open' && pull.merge === 'conflicts' && !pull.lost) return <Chosen order={order} resolving />
  const target = ranOn(order, attempts)
  return target ? <BuiltWith target={target} /> : <Chosen order={order} />
}

function Chosen({ order, resolving = false }: { order: WorkOrder; resolving?: boolean }) {
  const target = useTarget(order)
  const fixed = !resolving && !mayChangeTarget(order.stage)
  return fixed && !order.target ? null : <BuildWith target={target} fixed={fixed} />
}
