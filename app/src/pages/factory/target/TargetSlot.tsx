import type { WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import { BuildWith } from './BuildWith.tsx'
import { useTarget } from './useTarget.ts'

const FIXED: ReadonlySet<WorkOrderStage> = new Set(['queued', 'running', 'needs_input', 'delivering', 'delivered', 'canceled'])

export function TargetSlot({ order }: { order: WorkOrder }) {
  return <BuildWith target={useTarget(order)} fixed={FIXED.has(order.stage)} />
}
