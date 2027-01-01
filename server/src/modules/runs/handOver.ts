import type { WorkSpec } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { WorkGrants } from './store.ts'

type HandOver = Parameters<MachinesHandle['grants']['mayHandOver']>[0]

const GONE = { reason: 'grant_refused', error: 'This build is no longer in Legan, so its files stay where they are and are deleted.' }

export const createHandOver = (records: Pick<WorkspaceHandle, 'get'>, keeps: () => WorkGrants['keeps']): HandOver => async (tx, { run, owner, machine }) => {
  const { rows } = await tx.query<{ state: string; started_by: AccountId; claimed_by: string | null; work: WorkSpec | null }>('select state, started_by, claimed_by, work from runs_runs where id = $1 and account_id = $2', [run, owner])
  const row = rows[0]
  if (row?.work?.action !== 'build' || row.claimed_by !== machine || row.state === 'done') return GONE
  const closed = await keeps()?.(tx, { owner, person: row.started_by, machine })
  if (closed) return closed
  const order = await records.get(owner, 'workOrders', row.work.order, { tx })
  return order?.data && !order.deleted ? null : GONE
}
