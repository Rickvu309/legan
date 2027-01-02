import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { Mutation, MutationResult, Outcome, WorkspaceRecord } from './index.ts'
import { accountsLocked } from './mutate.ts'
import { readLatestSeq } from './read.ts'

type Watched = WorkspaceRecord & { before: WorkspaceRecord['data']; isNew: boolean; byPerson: boolean }
type Tried = { collection: string; id: string; data: WorkspaceRecord['data']; byPerson: boolean; outcome: Outcome }

const IS_OWN = `coalesce((select pg_xact_status(greatest(own.id + (xmin::text::bigint - (own.id & 4294967295) + 6442450944) % 4294967296 - 2147483648, 3)::text::xid8) = 'in progress'
  from (select pg_current_xact_id_if_assigned()::text::bigint as id) own), false)`

const trying = new WeakMap<Tx, Tried[]>()

async function readWritten(tx: Queryable, accountId: AccountId, since: number): Promise<Watched[]> {
  const { rows } = await tx.query<Omit<Watched, 'rev'> & { rev: string }>(
    `with own as (
       select collection, id, min(seq) as first, min(rev) = 1 as is_new, bool_or(origin = 'browser') as by_person from workspace_changes
       where account_id = $1 and seq > $2 and ${IS_OWN}
       group by collection, id
     )
     select r.collection, r.id, r.data, r.rev, r.deleted, own.is_new as "isNew", own.by_person as "byPerson",
       (select data from workspace_changes c where c.account_id = $1 and c.collection = own.collection and c.id = own.id and c.seq < own.first order by c.seq desc limit 1) as before
     from own join workspace_records r on r.account_id = $1 and r.collection = own.collection and r.id = own.id order by own.first`,
    [accountId, since],
  )
  return rows.map(row => ({ ...row, rev: Number(row.rev) }))
}

export async function readHasWritten(tx: Queryable, accountId: AccountId): Promise<boolean> {
  const { rows } = await tx.query<{ own: boolean }>(`select ${IS_OWN} as own from workspace_changes where account_id = $1 order by seq desc limit 1`, [accountId])
  return rows[0]?.own === true
}

export async function readHasWrittenElsewhere(tx: Tx, accountId: AccountId): Promise<boolean> {
  for (const other of accountsLocked(tx)) if (other !== accountId && await readHasWritten(tx, other)) return true
  return false
}

export function noteTried(tx: Tx, byPerson: boolean, mutations: readonly Pick<Mutation, 'collection' | 'id' | 'data'>[], results: readonly MutationResult[]): void {
  trying.get(tx)?.push(...results.map((result, at) => {
    const { collection, id, data = null } = mutations[at]!
    return { collection, id, data, byPerson, outcome: result.status === 'duplicate' ? result.first : result }
  }))
}

export async function watchWrites(tx: Tx, accountId: AccountId): Promise<{ written(): Promise<Watched[]>; tried(): Tried[] }> {
  const since = await readLatestSeq(tx, accountId)
  const tries: Tried[] = []
  trying.set(tx, tries)
  return { written: () => readWritten(tx, accountId, since), tried: () => tries.splice(0) }
}

export async function readIsFree(tx: Queryable, accountId: AccountId, collection: string, id: string): Promise<boolean> {
  return !(await tx.query('select 1 from workspace_records where account_id = $1 and collection = $2 and id = $3', [accountId, collection, id])).rowCount
}
