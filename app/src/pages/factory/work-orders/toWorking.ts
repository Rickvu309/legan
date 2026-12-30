import type { WorkOrder } from '../../../../../shared/index.ts'
import { knownStage, unknownStage } from '../kit/stages.ts'

const TO_WORKING: Partial<Record<WorkOrder['stage'], (key: string) => string>> = {
  draft: key => `Mark ${key} ready, then build it.`,
  review: key => `Review ${key} first. It can be built again when you ask for changes.`,
  accepted: key => `${key} is accepted. Open it to deliver it.`,
  delivered: key => `${key} is already delivered.`,
  closed: key => `Open ${key} and press Build again to start it.`,
  canceled: key => `Reopen ${key} first.`,
}

export const toWorking = (key: string, stage: WorkOrder['stage']): string =>
  knownStage(stage) ? TO_WORKING[stage]?.(key) ?? `Open ${key} and press Build to start it.` : unknownStage(key)
