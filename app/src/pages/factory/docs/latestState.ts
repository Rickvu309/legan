import type { RunState, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { byId } from '../kit/byId.ts'

export const latestState = ({ latestAttempt }: Pick<WorkOrder, 'latestAttempt'>, attempts: readonly WorkAttempt[]): RunState | undefined =>
  latestAttempt ? byId(attempts).get(latestAttempt)?.state : undefined
