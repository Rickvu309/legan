import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { stageIs } from '../kit/stages.ts'
import type { SlotProps } from '../work-orders/slots.ts'
import { BuildWith, BuiltWith } from './BuildWith.tsx'
import { useTarget } from './useTarget.ts'

const ranOn = (order: WorkOrder, attempts: readonly WorkAttempt[]) => stageIs(order.stage, 'ranOnTarget') ? attempts.find(one => one.id === (order.acceptedAttempt ?? order.latestAttempt))?.target : undefined

export function TargetSlot({ order, attempts }: SlotProps) {
  const pull = useStore(s => s.workDeliveries?.find(one => one.id === order.latestDelivery)?.pullRequest)
  if (order.stage === 'delivered' && pull?.state === 'open' && pull.merge === 'conflicts' && !pull.lost) return <Chosen order={order} resolving />
  const target = ranOn(order, attempts)
  return target ? <BuiltWith target={target} /> : <Chosen order={order} />
}

function Chosen({ order, resolving = false }: { order: WorkOrder; resolving?: boolean }) {
  const target = useTarget(order)
  const fixed = !resolving && stageIs(order.stage, 'targetFixed')
  return fixed && !order.target ? null : <BuildWith target={target} fixed={fixed} />
}
