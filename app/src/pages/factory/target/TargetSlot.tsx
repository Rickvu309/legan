import type { WorkAttempt, WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import type { SlotProps } from '../work-orders/slots.ts'
import { BuildWith, BuiltWith } from './BuildWith.tsx'
import { useTarget } from './useTarget.ts'

const FIXED: ReadonlySet<WorkOrderStage> = new Set(['queued', 'running', 'needs_input', 'delivering', 'delivered', 'canceled'])

const RAN: ReadonlySet<WorkOrderStage> = new Set([...FIXED, 'review', 'accepted'])

const ranOn = (order: WorkOrder, attempts: readonly WorkAttempt[]) => RAN.has(order.stage) ? attempts.find(one => one.id === order.latestAttempt)?.target : undefined

export function TargetSlot({ order, attempts }: SlotProps) {
  const target = ranOn(order, attempts)
  return target ? <BuiltWith target={target} /> : <Chosen order={order} />
}

function Chosen({ order }: { order: WorkOrder }) {
  const target = useTarget(order)
  const fixed = FIXED.has(order.stage)
  return fixed && !order.target ? null : <BuildWith target={target} fixed={fixed} />
}
