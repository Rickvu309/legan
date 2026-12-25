import type { SyncedValues, ValueRecord } from '../../../../shared/index.ts'
import type { AccountId, Db, Queryable } from '../../platform/index.ts'
import { ISSUES_COLLECTION, leganMayRead } from './work.ts'
import type { Change, ChangesSince, Origin, Snapshot, WorkspaceRecord } from './index.ts'

type RecordRow = { collection: string; id: string; data: Record<string, unknown> | null; rev: string }
type ChangePageRow = {
  max_seq: string
  seq: string | null
  collection: string | null
  id: string | null
  op: Change['op'] | null
  data: Record<string, unknown> | null
  rev: string | null
  origin: Origin | null
  mutation_id: string | null
}

export async function readLatestSeq(q: Queryable, accountId: AccountId): Promise<number> {
  const { rows } = await q.query<{ seq: string }>('select coalesce(max(seq), 0) as seq from workspace_changes where account_id = $1', [accountId])
  return Number(rows[0]?.seq ?? 0)
}

export async function readSnapshot(db: Db, accountId: AccountId): Promise<Snapshot> {
  return db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const latest = await tx.query<{ seq: string | null }>('select max(seq) as seq from workspace_changes where account_id = $1', [accountId])
    const { rows } = await tx.query<RecordRow>(
      'select collection, id, data, rev from workspace_records where account_id = $1 and not deleted order by collection, id',
      [accountId],
    )
    const numbers = await tx.query<{ key: string; last: string }>(
      `select substring(id from '^(.+)-[0-9]+$') as key, max(substring(id from '-([0-9]+)$')::bigint) as last
       from workspace_records where account_id = $1 and collection = $2 and id ~ '^.+-[0-9]{1,15}$' group by 1`,
      [accountId, ISSUES_COLLECTION],
    )
    return {
      seq: Number(latest.rows[0]?.seq ?? 0),
      records: rows.map(row => ({ collection: row.collection, id: row.id, data: row.data, rev: Number(row.rev), deleted: false })),
      numbers: Object.fromEntries(numbers.rows.map(row => [row.key, Number(row.last)])),
    }
  })
}

export async function readChanges(db: Db, accountId: AccountId, after: number, limit: number): Promise<ChangesSince> {
  if (!Number.isSafeInteger(after) || after < 0) return { resync: true }
  const { rows } = await db.query<ChangePageRow>(
    `with latest as (
       select coalesce(max(seq), 0) as max_seq
       from workspace_changes
       where account_id = $1
     ),
     page as (
       select seq, collection, id, op, data, rev, origin, mutation_id
       from workspace_changes
       where account_id = $1 and seq > $2
       order by seq
       limit $3
     )
     select latest.max_seq, page.seq, page.collection, page.id, page.op, page.data, page.rev, page.origin, page.mutation_id
     from latest
     left join page on true
     order by page.seq`,
    [accountId, after, limit + 1],
  )
  const maxSeq = Number(rows[0]?.max_seq ?? 0)
  if (after > maxSeq) return { resync: true }
  const changeRows = rows.filter((row): row is ChangePageRow & { seq: string; collection: string; id: string; op: Change['op']; rev: string; origin: Origin; mutation_id: string } => row.seq !== null)
  const more = changeRows.length > limit
  const changes = changeRows.slice(0, limit).map(
    (row): Change => ({
      seq: Number(row.seq),
      collection: row.collection,
      id: row.id,
      op: row.op,
      data: row.data,
      rev: Number(row.rev),
      deleted: row.op === 'delete',
      origin: row.origin,
      mutationId: row.mutation_id,
    }),
  )
  return { resync: false, seq: changes.at(-1)?.seq ?? after, changes, more }
}

const toRecord = <C extends string>(row: RecordRow): WorkspaceRecord<C> => ({ collection: row.collection, id: row.id, data: row.data, rev: Number(row.rev), deleted: false }) as WorkspaceRecord<C>

export async function readOne<C extends string>(q: Queryable, accountId: AccountId, collection: C, id: string): Promise<WorkspaceRecord<C> | null> {
  const { rows } = await q.query<RecordRow>(
    'select collection, id, data, rev from workspace_records where account_id = $1 and collection = $2 and id = $3 and not deleted',
    [accountId, collection, id],
  )
  return rows[0] ? toRecord<C>(rows[0]) : null
}

export async function readList<C extends string>(q: Queryable, accountId: AccountId, collection: C, { ids, fields }: { ids?: readonly string[]; fields?: readonly string[] } = {}): Promise<WorkspaceRecord<C>[]> {
  const params: unknown[] = [accountId, collection]
  const data = fields ? `(select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(data) where key = any($${params.push(fields)}::text[]))` : 'data'
  const chosen = ids ? `and id = any($${params.push(ids)}::text[])` : ''
  const { rows } = await q.query<RecordRow>(
    `select collection, id, ${data} as data, rev from workspace_records where account_id = $1 and collection = $2 ${chosen} and not deleted order by id`,
    params,
  )
  return rows.map(row => toRecord<C>(row))
}

export async function readLastData(q: Queryable, accountId: AccountId, collection: string, ids: readonly string[]): Promise<ReadonlyMap<string, Record<string, unknown>>> {
  if (!ids.length) return new Map()
  const { rows } = await q.query<{ id: string; data: Record<string, unknown> }>(
    `select asked.id, last.data from unnest($3::text[]) as asked(id)
     cross join lateral (
       select data from workspace_changes where account_id = $1 and collection = $2 and id = asked.id and data is not null order by seq desc limit 1
     ) as last`,
    [accountId, collection, ids],
  )
  return new Map(rows.map(({ id, data }) => [id, data]))
}

export async function readClosedIssues(q: Queryable, accountId: AccountId, ids: readonly string[], { onlyKnown = false, onlyGone = false }: { onlyKnown?: boolean; onlyGone?: boolean } = {}): Promise<ReadonlySet<string>> {
  const asked = [...new Set(ids)]
  if (!asked.length) return new Set()
  const { rows } = await q.query<{ id: string; deleted: boolean; importedPrivate: unknown; project: unknown }>(
    `select id, deleted, data -> 'importedPrivate' as "importedPrivate", data -> 'project' as project
     from workspace_records where account_id = $1 and collection = $2 and id = any($3::text[])`,
    [accountId, ISSUES_COLLECTION, asked],
  )
  const known = new Map(rows.map(row => [row.id, row]))
  const gone = asked.filter(id => known.get(id)?.deleted ?? true)
  const last = await readLastData(q, accountId, ISSUES_COLLECTION, gone)
  const isClosed = (id: string): boolean => {
    const row = known.get(id)
    const data = row && !row.deleted ? row : last.get(id)
    return data ? !leganMayRead(data) : !!row || !onlyKnown
  }
  return new Set((onlyGone ? gone : asked).filter(isClosed))
}

async function readGivenAgain(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<{ id: string; seq: number; at: Date }[]> {
  const { rows } = await q.query<{ id: string; seq: string; at: Date; last: Record<string, unknown> | null }>(
    `select gone.id, next.seq, next.created_at as at, before.data as last from workspace_changes as gone
     left join lateral (
       select data from workspace_changes where account_id = $1 and collection = $2 and id = gone.id and seq < gone.seq and data is not null order by seq desc limit 1
     ) as before on true
     join lateral (
       select data, seq, created_at from workspace_changes where account_id = $1 and collection = $2 and id = gone.id and seq > gone.seq and data is not null order by seq limit 1
     ) as next on true
     where gone.account_id = $1 and gone.collection = $2 and gone.id = any($3::text[]) and gone.data is null
       and before.data - 'outside' is distinct from next.data - 'outside'`,
    [accountId, ISSUES_COLLECTION, ids],
  )
  return rows.filter(({ last }) => !last || !leganMayRead(last)).map(({ id, seq, at }) => ({ id, seq: Number(seq), at }))
}

export type Link = { id: string; issue: string }

const isLinked = ({ issue, copiedFor }: { issue: unknown; copiedFor: unknown }, id: string): boolean => issue === id || (Array.isArray(copiedFor) && copiedFor.includes(id))

export async function readOldLinks<L extends Link>(q: Queryable, accountId: AccountId, collection: string, links: readonly L[]): Promise<ReadonlySet<L>> {
  const again = links.length ? await readGivenAgain(q, accountId, [...new Set(links.map(({ issue }) => issue))]) : []
  const asked = links.filter(({ issue }) => again.some(({ id }) => id === issue))
  if (!asked.length) return new Set()
  const { rows } = await q.query<{ id: string; seq: string; issue: unknown; copiedFor: unknown }>(
    `select id, seq, data -> 'issue' as issue, data -> 'copiedFor' as "copiedFor" from workspace_changes
     where account_id = $1 and collection = $2 and id = any($3::text[]) and data is not null order by seq`,
    [accountId, collection, [...new Set(asked.map(({ id }) => id))]],
  )
  const history = Map.groupBy(rows, ({ id }) => id)
  return new Set(asked.filter(link => {
    const changes = history.get(link.id) ?? []
    return again.some(({ id, seq }) => {
      if (id !== link.issue) return false
      const then = changes.findLastIndex(change => Number(change.seq) < seq)
      return then >= 0 && changes.slice(then).every(change => isLinked(change, id))
    })
  }))
}

export async function readClosedDocuments(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<ReadonlyMap<string, string[]>> {
  if (!ids.length) return new Map()
  const { rows } = await q.query<{ id: string; deleted: boolean; issue: unknown; copiedFor: unknown }>(
    `select id, deleted, data -> 'issue' as issue, data -> 'copiedFor' as "copiedFor"
     from workspace_records where account_id = $1 and collection = 'documents' and id = any($2::text[])`,
    [accountId, ids],
  )
  const last = await readLastData(q, accountId, 'documents', rows.filter(row => row.deleted).map(row => row.id))
  const behind = rows.map((row): [string, string[]] => {
    const { issue, copiedFor } = last.get(row.id) ?? row
    return [row.id, [issue, ...(Array.isArray(copiedFor) ? copiedFor : [])].filter(one => typeof one === 'string' && one !== '')]
  })
  const links = behind.flatMap(([id, issues]) => issues.map(issue => ({ id, issue })))
  const [closed, old] = [await readClosedIssues(q, accountId, links.map(({ issue }) => issue)), await readOldLinks(q, accountId, 'documents', links)]
  const shut = Map.groupBy(links.filter(link => closed.has(link.issue) || old.has(link)), ({ id }) => id)
  return new Map([...shut].map(([id, about]) => [id, about.map(({ issue }) => issue)]))
}

export type Ref = { id: string; at: Date }

export async function readClosedRefs<R extends Ref>(q: Queryable, accountId: AccountId, refs: readonly R[]): Promise<(R & { gone: boolean; again: boolean })[]> {
  const ids = [...new Set(refs.map(({ id }) => id))]
  if (!ids.length) return []
  const [issues, gone, documents, again] = [
    await readClosedIssues(q, accountId, ids, { onlyKnown: true }),
    await readClosedIssues(q, accountId, ids, { onlyKnown: true, onlyGone: true }),
    await readClosedDocuments(q, accountId, ids),
    await readGivenAgain(q, accountId, ids),
  ]
  return refs.flatMap(ref => {
    const isOld = again.some(({ id, at }) => id === ref.id && ref.at < at)
    return isOld || issues.has(ref.id) || documents.has(ref.id) ? [{ ...ref, gone: isOld || gone.has(ref.id), again: isOld }] : []
  })
}

export async function readIds(q: Queryable, accountId: AccountId, collection: string): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>('select id from workspace_records where account_id = $1 and collection = $2', [accountId, collection])
  return rows.map(row => row.id)
}

export type ValueRow<K extends keyof SyncedValues> = { id: K; data: ValueRecord<K> | null; rev: number }

export async function readValue<K extends keyof SyncedValues>(q: Queryable, accountId: AccountId, key: K): Promise<ValueRow<K> | null> {
  const record = await readOne(q, accountId, 'storeValues', key)
  return record ? { id: key, data: record.data as ValueRecord<K> | null, rev: record.rev } : null
}
