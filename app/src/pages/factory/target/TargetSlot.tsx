import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { stageIs } from '../kit/stages.ts'
import type { SlotProps } from '../work-orders/slots.ts'
import { BuildWith, BuiltWith } from './BuildWith.tsx'
import { useTarget } from './useTarget.ts'

const ranOn = (order: WorkOrder, attempts: readonly WorkAttempt[]) => stageIs(order.stage, 'ranOnTarget') ? attempts.find(one => one.id === (order.acceptedAttempt ?? order.latestAttempt))?.target : undefined

export function TargetSlot({ order, attempts }: SlotProps) {
  const target = ranOn(order, attempts)
  return target ? <BuiltWith target={target} /> : <Chosen order={order} />
}

function Chosen({ order }: { order: WorkOrder }) {
  const target = useTarget(order)
  const fixed = stageIs(order.stage, 'targetFixed')
  return fixed && !order.target ? null : <BuildWith target={target} fixed={fixed} />
}
