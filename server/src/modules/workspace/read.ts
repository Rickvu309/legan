import type { AccountId, Db } from '../../platform/index.ts'
import type { Change, ChangesSince, Origin, Snapshot, WorkspaceRecord } from './index.ts'

type RecordRow = { collection: string; id: string; data: Record<string, unknown> | null; rev: string }
type ChangeRow = { seq: string; collection: string; id: string; op: Change['op']; data: Record<string, unknown> | null; rev: string; origin: Origin; mutation_id: string }

export async function readSnapshot(db: Db, accountId: AccountId): Promise<Snapshot> {
  return db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const latest = await tx.query<{ seq: string | null }>('select max(seq) as seq from workspace_changes where account_id = $1', [accountId])
    const { rows } = await tx.query<RecordRow>(
      'select collection, id, data, rev from workspace_records where account_id = $1 and not deleted order by collection, id',
      [accountId],
    )
    return {
      seq: Number(latest.rows[0]?.seq ?? 0),
      records: rows.map(row => ({ collection: row.collection, id: row.id, data: row.data, rev: Number(row.rev), deleted: false })),
    }
  })
}

export async function readChanges(db: Db, accountId: AccountId, after: number, limit: number): Promise<ChangesSince> {
  if (!Number.isSafeInteger(after) || after < 0) return { resync: true }
  return db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const latest = await tx.query<{ seq: string | null }>('select max(seq) as seq from workspace_changes where account_id = $1', [accountId])
    if (after > Number(latest.rows[0]?.seq ?? 0)) return { resync: true }
    const { rows } = await tx.query<ChangeRow>(
      `select seq, collection, id, op, data, rev, origin, mutation_id from workspace_changes
       where account_id = $1 and seq > $2 order by seq limit $3`,
      [accountId, after, limit + 1],
    )
    const more = rows.length > limit
    const changes = rows.slice(0, limit).map(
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
  })
}

const toRecord = (row: RecordRow): WorkspaceRecord => ({ collection: row.collection, id: row.id, data: row.data, rev: Number(row.rev), deleted: false })

export async function readOne(db: Db, accountId: AccountId, collection: string, id: string): Promise<WorkspaceRecord | null> {
  const { rows } = await db.query<RecordRow>(
    'select collection, id, data, rev from workspace_records where account_id = $1 and collection = $2 and id = $3 and not deleted',
    [accountId, collection, id],
  )
  return rows[0] ? toRecord(rows[0]) : null
}

export async function readList(db: Db, accountId: AccountId, collection: string): Promise<WorkspaceRecord[]> {
  const { rows } = await db.query<RecordRow>(
    'select collection, id, data, rev from workspace_records where account_id = $1 and collection = $2 and not deleted order by id',
    [accountId, collection],
  )
  return rows.map(toRecord)
}
