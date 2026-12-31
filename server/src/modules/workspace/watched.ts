import type { AccountId, Queryable } from '../../platform/index.ts'
import type { WorkspaceRecord } from './index.ts'
import { readLatestSeq } from './read.ts'

type Watched = WorkspaceRecord & { before: WorkspaceRecord['data']; isNew: boolean; byPerson: boolean }

async function readWritten(tx: Queryable, accountId: AccountId, since: number): Promise<Watched[]> {
  const { rows } = await tx.query<Omit<Watched, 'rev'> & { rev: string }>(
    `with own as (
       select collection, id, min(seq) as first, min(rev) = 1 as is_new, bool_or(origin = 'browser') as by_person from workspace_changes
       where account_id = $1 and seq > $2 and xmin::text::bigint = (pg_current_xact_id()::text::bigint & 4294967295)
       group by collection, id
     )
     select r.collection, r.id, r.data, r.rev, r.deleted, own.is_new as "isNew", own.by_person as "byPerson",
       (select data from workspace_changes c where c.account_id = $1 and c.collection = own.collection and c.id = own.id and c.seq < own.first order by c.seq desc limit 1) as before
     from own join workspace_records r on r.account_id = $1 and r.collection = own.collection and r.id = own.id order by own.first`,
    [accountId, since],
  )
  return rows.map(row => ({ ...row, rev: Number(row.rev) }))
}

export async function watchWrites(tx: Queryable, accountId: AccountId): Promise<() => Promise<Watched[]>> {
  const since = await readLatestSeq(tx, accountId)
  return () => readWritten(tx, accountId, since)
}

export async function readIsFree(tx: Queryable, accountId: AccountId, collection: string, id: string): Promise<boolean> {
  return !(await tx.query('select 1 from workspace_records where account_id = $1 and collection = $2 and id = $3', [accountId, collection, id])).rowCount
}
