import type { WorkSpec } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'

export const isQuiet = (work: WorkSpec | null): boolean => work?.action === 'deliver' && work.quiet === true

export const isGated = (work: WorkSpec): boolean => work.action !== 'deliver' || isQuiet(work)

export async function allowQuiet(tx: Tx, accountId: AccountId, work: WorkSpec): Promise<void> {
  if (!('quiet' in work)) return
  if (work.action !== 'deliver' || work.quiet !== true || work.pullRequest === null) throw new HttpError(422, 'quiet_refused', 'Only a check of a pull request can run without being shown.')
  const { rowCount } = await tx.query(`select 1 from runs_runs where account_id = $1 and work is not null and work->>'order' = $2 and state in ('queued', 'running', 'stopping') limit 1`, [accountId, work.order])
  if (rowCount) throw new HttpError(409, 'order_busy', 'Other work on this work order has not ended.')
}
