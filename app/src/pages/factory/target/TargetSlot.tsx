import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { mayChangeTarget } from '../orderLocks.ts'
import type { SlotProps } from '../work-orders/slots.ts'
import { BuildWith, BuiltWith } from './BuildWith.tsx'
import { useTarget } from './useTarget.ts'

const ranOn = (order: WorkOrder, attempts: readonly WorkAttempt[]) => mayChangeTarget(order.stage) ? undefined : attempts.find(one => one.id === (order.acceptedAttempt ?? order.latestAttempt))?.target

export function TargetSlot({ order, attempts }: SlotProps) {
  const target = ranOn(order, attempts)
  return target ? <BuiltWith target={target} /> : <Chosen order={order} />
}

function Chosen({ order }: { order: WorkOrder }) {
  const target = useTarget(order)
  const fixed = !mayChangeTarget(order.stage)
  return fixed && !order.target ? null : <BuildWith target={target} fixed={fixed} />
}
