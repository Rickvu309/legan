import type { PullRequest, WorkDelivery } from '../../../../../shared/index.ts'

export const landedHead = (pull: Pick<PullRequest, 'head' | 'pushed' | 'branch'>, delivery: Pick<WorkDelivery, 'head' | 'branch'>): string =>
  pull.pushed ?? (pull.branch !== delivery.branch ? pull.head : delivery.head)
