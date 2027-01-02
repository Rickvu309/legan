import type { PriorityId, PullRequest, WorkAttempt, WorkOrder, WorkOrderStage, WorkOrderType } from '../../../../../shared/index.ts'
import type { Tone } from '../../../design-system/index.ts'
import type { StageGroup } from '../kit/stages.ts'

export type OrderRef = { id: string; key: string; name: string }

export type BlockerRef = OrderRef & { pull: Pick<PullRequest, 'number' | 'state' | 'otherBranch' | 'target'> | null; stopped?: true }

export type OrderRow = {
  id: string
  key: string
  name: string
  order: WorkOrder
  stage: WorkOrderStage
  state: WorkAttempt['state'] | null
  starts?: true
  words: string
  short: string
  group: StageGroup
  tone: Tone
  why: string | null
  stopped?: { key: string; reason: 'removed' | 'expired' | 'factory_access_lost' } | undefined
  conflict: string | null
  priority: PriorityId
  assignee: string | null
  phase: string | null
  labels: readonly string[]
  type: WorkOrderType
  parent: OrderRef | null
  blueprint: OrderRef | null
  requirements: readonly string[]
  pull: PullRequest | null
  waitsFor: readonly BlockerRef[]
  blocks: readonly OrderRef[]
  children: { total: number; done: number }
  created: string
  updated: string
}

export const TYPES: { id: WorkOrderType; label: string }[] = [
  { id: 'build', label: 'Build' },
  { id: 'fix', label: 'Fix' },
  { id: 'requirements', label: 'Requirements' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'other', label: 'Other' },
]

export const typeLabel = (type: WorkOrderType): string => TYPES.find(one => one.id === type)?.label ?? 'Other'
