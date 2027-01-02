import type { AccountId, FileId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { Reader } from '../workspace/index.ts'

export type ClosedFor = (reader: Reader, runIds: readonly RunId[], options?: { tx?: Tx }) => Promise<ReadonlySet<RunId>>
export type OpenChats = (reader: Reader, sessionIds: readonly string[], options?: { tx?: Tx }) => Promise<ReadonlySet<string>>

export async function runReader(q: Queryable, workspace: AccountId, run: RunId): Promise<Reader | null> {
  const { rows } = await q.query<Reader>(
    'select account_id as workspace, coalesce(started_by, account_id) as person from runs_runs where account_id = $1 and id = $2',
    [workspace, run],
  )
  return rows[0] ?? null
}

export async function filesBehind(q: Queryable, workspace: AccountId, runs: readonly RunId[]): Promise<ReadonlyMap<RunId, FileId[]>> {
  if (!runs.length) return new Map()
  const { rows } = await q.query<{ run: RunId; id: FileId }>(
    `select distinct asked.id as run, input ->> 'fileId' as id from runs_runs asked
     join runs_runs given on given.account_id = asked.account_id and given.session_id = asked.session_id and given.n <= asked.n and given.id <> all(asked.without)
     cross join lateral jsonb_array_elements(given.inputs) as input
     where asked.account_id = $1 and asked.id = any($2) and not input ? 'document'`,
    [workspace, runs],
  )
  return new Map([...Map.groupBy(rows, ({ run }) => run)].map(([run, files]) => [run, files.map(({ id }) => id)]))
}
