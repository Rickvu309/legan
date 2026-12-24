import type { WorkAttempt, WorkDelivery, WorkOrderStage, WorkReview } from '../../../../shared/index.ts'

export type StageFacts = {
  canceled: boolean
  ready: boolean
  attempt: Pick<WorkAttempt, 'state'> | null
  review: Pick<WorkReview, 'decision'> | null
  delivery: Pick<WorkDelivery, 'state' | 'pullRequest'> | null
}

const OF_RUN: Record<WorkAttempt['state'], WorkOrderStage> = {
  queued: 'queued',
  running: 'running',
  stopping: 'running',
  waiting_input: 'needs_input',
  done: 'review',
  failed: 'failed',
  stopped: 'failed',
  lost: 'failed',
}

const OF_DELIVERY: Record<WorkDelivery['state'], WorkOrderStage> = {
  queued: 'delivering',
  delivering: 'delivering',
  delivered: 'delivered',
  failed: 'delivery_failed',
}

const afterAccept = (delivery: StageFacts['delivery']): WorkOrderStage => {
  if (!delivery) return 'accepted'
  return delivery.state === 'delivered' && delivery.pullRequest?.state === 'closed' ? 'closed' : OF_DELIVERY[delivery.state]
}

export function stageOf({ canceled, ready, attempt, review, delivery }: StageFacts): WorkOrderStage {
  if (canceled) return 'canceled'
  if (!attempt) return ready ? 'ready' : 'draft'
  if (review?.decision === 'accepted') return afterAccept(delivery)
  if (review?.decision === 'changes_requested') return 'changes_requested'
  return OF_RUN[attempt.state]
}
