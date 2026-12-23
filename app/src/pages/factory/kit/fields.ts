import type { Blueprint, BlueprintSection, PriorityId, Requirement, RequirementSection, WorkOrder, WorkOrderType } from '../../../../../shared/index.ts'
import { byKey } from './kinds.ts'

type Placed = { key: string; parent?: string | null; order?: number }

export const requirementSection = (one: Requirement): RequirementSection => one.section ?? 'features'

export const blueprintSection = (one: Blueprint): BlueprintSection => one.section ?? 'features'

export const byPlace = (a: Placed, b: Placed): number => (a.order ?? Infinity) - (b.order ?? Infinity) || byKey(a, b)

export type Planning = {
  priority: PriorityId
  assignee: string | null
  phase: string | null
  labels: readonly string[]
  type: WorkOrderType
  parent: string | null
  blockedBy: readonly string[]
}

const NONE: readonly string[] = []

export const planningOf = (order: WorkOrder): Planning => ({
  priority: order.priority ?? 'none',
  assignee: order.assignee ?? null,
  phase: order.phase ?? null,
  labels: order.labels ?? NONE,
  type: order.type ?? 'build',
  parent: order.parent ?? null,
  blockedBy: order.blockedBy ?? NONE,
})
