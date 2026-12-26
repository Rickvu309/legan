import type { WorkSpec } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'

const MAY_BE_QUIET: ReadonlySet<WorkSpec['action']> = new Set(['deliver', 'compare'])

export const isQuiet = (work: WorkSpec | null): boolean => !!work && MAY_BE_QUIET.has(work.action) && 'quiet' in work && work.quiet === true

export const isGated = (work: WorkSpec): boolean => work.action !== 'deliver' || isQuiet(work)

const LIVE = `state in ('queued', 'running', 'stopping') limit 1`

export async function allowQuiet(tx: Tx, accountId: AccountId, work: WorkSpec, machine: MachineId): Promise<void> {
  if (work.action === 'compare') {
    if (!isQuiet(work)) throw new HttpError(422, 'quiet_refused', 'A comparison always runs without being shown.')
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('compare:' || $1, 0))`, [JSON.stringify([accountId, machine, work.repository])])
    const { rowCount } = await tx.query(`select 1 from runs_runs where account_id = $1 and work->>'action' = 'compare' and work->>'repository' = $2 and machine_id = $3 and work->>'quiet' = 'true' and ${LIVE}`, [accountId, work.repository, machine])
    if (rowCount) throw new HttpError(409, 'compare_busy', 'This computer still compares the results of this repository.')
    return
  }
  if (!('quiet' in work)) return
  if (work.action !== 'deliver' || work.quiet !== true || work.pullRequest === null) throw new HttpError(422, 'quiet_refused', 'Only a check of a pull request can run without being shown.')
  const { rowCount } = await tx.query(`select 1 from runs_runs where account_id = $1 and work is not null and work->>'order' = $2 and ${LIVE}`, [accountId, work.order])
  if (rowCount) throw new HttpError(409, 'order_busy', 'Other work on this work order has not ended.')
}
