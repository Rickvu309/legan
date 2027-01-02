import { HELD, holdOf } from '../attempts/held.ts'
import { isStarting, STARTING, type Startable } from '../attempts/starting.ts'
import { byId } from './byId.ts'
import type { WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import type { Tone } from '../../../design-system/index.ts'

export const STAGE_GROUPS = ['Needs you', 'Working', 'Ready', 'Draft', 'Delivered', 'Canceled'] as const

export type StageGroup = (typeof STAGE_GROUPS)[number]

type Trait = 'over' | 'beingBuilt' | 'keepsPlace' | 'starts' | 'buildNext' | 'takesRevision' | 'targetFixed' | 'ranOnTarget' | 'delivery' | 'openResult' | 'reviewLocked' | 'cannotCancel'

export type StageFacts = { words: string; short?: string; group: StageGroup; tone: Tone; is: readonly Trait[] }

const STAGES: Record<WorkOrderStage, StageFacts> = {
  needs_input: { words: 'Needs your input', short: 'Needs you', group: 'Needs you', tone: 'warning', is: ['beingBuilt', 'keepsPlace', 'takesRevision', 'targetFixed', 'ranOnTarget'] },
  failed: { words: 'Build failed', group: 'Needs you', tone: 'danger', is: ['starts', 'buildNext', 'takesRevision'] },
  delivery_failed: { words: 'Delivery failed', short: 'Not delivered', group: 'Needs you', tone: 'danger', is: ['starts', 'delivery', 'openResult'] },
  closed: { words: 'Closed without a merge', short: 'Closed', group: 'Needs you', tone: 'warning', is: ['starts', 'buildNext', 'delivery'] },
  review: { words: 'Ready for review', short: 'Review', group: 'Needs you', tone: 'review', is: ['takesRevision', 'ranOnTarget', 'openResult'] },
  changes_requested: { words: 'Changes requested', short: 'Changes', group: 'Needs you', tone: 'warning', is: ['starts', 'buildNext', 'takesRevision', 'openResult'] },
  accepted: { words: 'Accepted, not delivered', short: 'Accepted', group: 'Needs you', tone: 'review', is: ['ranOnTarget', 'delivery', 'openResult'] },
  delivering: { words: 'Delivering', group: 'Working', tone: 'progress', is: ['keepsPlace', 'targetFixed', 'ranOnTarget', 'delivery', 'openResult', 'reviewLocked', 'cannotCancel'] },
  running: { words: 'Building', group: 'Working', tone: 'progress', is: ['beingBuilt', 'keepsPlace', 'takesRevision', 'targetFixed', 'ranOnTarget'] },
  queued: { words: 'Waiting for a computer', short: 'Waiting', group: 'Working', tone: 'progress', is: ['beingBuilt', 'keepsPlace', 'takesRevision', 'targetFixed', 'ranOnTarget'] },
  ready: { words: 'Ready', group: 'Ready', tone: 'info', is: ['starts', 'buildNext', 'takesRevision'] },
  draft: { words: 'Draft', group: 'Draft', tone: 'neutral', is: ['takesRevision'] },
  delivered: { words: 'Delivered', group: 'Delivered', tone: 'success', is: ['over', 'targetFixed', 'ranOnTarget', 'delivery', 'openResult', 'reviewLocked', 'cannotCancel'] },
  canceled: { words: 'Canceled', group: 'Canceled', tone: 'neutral', is: ['over', 'targetFixed', 'ranOnTarget', 'reviewLocked', 'cannotCancel'] },
}

export const ALL_STAGES = Object.keys(STAGES) as WorkOrderStage[]

const UNKNOWN: StageFacts = { words: 'Other', group: 'Working', tone: 'neutral', is: ['reviewLocked', 'cannotCancel'] }

export const knownStage = (stage: WorkOrderStage): boolean => Object.hasOwn(STAGES, stage)

export const factsOf = (stage: WorkOrderStage): StageFacts => knownStage(stage) ? STAGES[stage] : UNKNOWN

export const stageIs = (stage: WorkOrderStage, trait: Trait): boolean => factsOf(stage).is.includes(trait)

export function liveLabel(order: WorkOrder, { workAttempts, agentRuns, agentSessions }: Startable): string | null {
  if ((order.stage !== 'queued' && order.stage !== 'running') || !order.latestAttempt || !workAttempts || !agentRuns) return null
  const attempt = byId(workAttempts).get(order.latestAttempt)
  if (!attempt) return null
  if (order.stage === 'queued' && holdOf(attempt, byId(agentRuns).get(attempt.run))) return HELD
  return isStarting(attempt, agentRuns, agentSessions?.find(one => one.id === attempt.session)) ? STARTING : null
}

export const unknownStage = (keys: string, one = true): string =>
  `${keys} ${one ? 'is' : 'are'} in a stage this page doesn’t know. Reload the page.`
