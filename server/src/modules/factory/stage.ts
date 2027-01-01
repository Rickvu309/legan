import type { WorkAttempt, WorkDelivery, WorkOrderStage, WorkReview } from '../../../../shared/index.ts'

type DeliveryFact = Pick<WorkDelivery, 'state' | 'pullRequest'> & { reason?: WorkDelivery['reason'] }

export type StageFacts = {
  canceled: boolean
  ready: boolean
  attempt: Pick<WorkAttempt, 'state'> | null
  review: Pick<WorkReview, 'decision'> | null
  delivery: DeliveryFact | null
  latest?: DeliveryFact | null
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

const LIVE: ReadonlySet<WorkAttempt['state']> = new Set(['queued', 'running', 'stopping', 'waiting_input'])

const afterAccept = (delivery: StageFacts['delivery']): WorkOrderStage => {
  if (!delivery) return 'accepted'
  return delivery.state === 'delivered' && delivery.pullRequest?.state === 'closed' ? 'closed' : OF_DELIVERY[delivery.state]
}

const mergedAway = (delivery: StageFacts['delivery'] | undefined): boolean =>
  !!delivery && delivery.pullRequest?.state === 'merged' && delivery.reason !== 'opened_late' && delivery.state !== 'queued' && delivery.state !== 'delivering'

export function stageOf({ canceled, ready, attempt, review, delivery, latest }: StageFacts): WorkOrderStage {
  if (canceled) return 'canceled'
  if (!attempt) return ready ? 'ready' : 'draft'
  if (LIVE.has(attempt.state)) return OF_RUN[attempt.state]
  if (mergedAway(latest) || mergedAway(delivery)) return 'delivered'
  if (review?.decision === 'accepted') return afterAccept(delivery)
  if (review?.decision === 'changes_requested') return delivery?.pullRequest?.state === 'closed' ? 'closed' : 'changes_requested'
  return OF_RUN[attempt.state]
}
