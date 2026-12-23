import type { Blueprint, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { blueprintsFor } from '../fix.ts'
import { useRecords } from '../kit/useEdits.ts'

export type FixSource = { requirement: Requirement; blueprints: Blueprint[] }

export function useFixSource(order: Pick<WorkOrder, 'id' | 'project'>): FixSource | null {
  const testCase = useStore(s => s.testResults?.find(one => one.workOrder === order.id)?.case)
  const id = useStore(s => s.testCases?.find(one => one.id === testCase)?.requirement)
  const requirement = useStore(s => s.requirements?.find(one => one.id === id))
  const blueprints = useRecords('blueprints', order.project)
  return requirement ? { requirement, blueprints: blueprintsFor(requirement.id, blueprints) } : null
}
