import type { AccountId, Queryable, RunId } from '../../platform/index.ts'
import type { Reader } from '../workspace/index.ts'

export async function runReader(q: Queryable, workspace: AccountId, run: RunId): Promise<Reader | null> {
  const { rows } = await q.query<Reader>(
    'select account_id as workspace, coalesce(started_by, account_id) as person from runs_runs where account_id = $1 and id = $2',
    [workspace, run],
  )
  return rows[0] ?? null
}
