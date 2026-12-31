import type { WorkOrderStage } from '../../../../shared/index.ts'

type May = { archive: boolean; target: boolean }

const MAY: Readonly<Record<string, May | undefined>> = {
  draft: { archive: true, target: true },
  ready: { archive: true, target: true },
  queued: { archive: false, target: false },
  running: { archive: false, target: false },
  needs_input: { archive: false, target: false },
  failed: { archive: true, target: true },
  review: { archive: true, target: false },
  changes_requested: { archive: true, target: true },
  accepted: { archive: true, target: false },
  delivering: { archive: false, target: false },
  delivery_failed: { archive: true, target: true },
  delivered: { archive: true, target: false },
  closed: { archive: true, target: true },
  canceled: { archive: true, target: false },
} satisfies Record<WorkOrderStage, May>

export const mayArchiveOrder = (stage: WorkOrderStage): boolean => MAY[stage]?.archive ?? true

export const mayChangeTarget = (stage: WorkOrderStage): boolean => MAY[stage]?.target ?? true
