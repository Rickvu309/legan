import type { AccountId, Db } from '../../platform/index.ts'
import type { Snapshot, WorkspaceRecord } from './index.ts'
import { LIMITS } from './limits.ts'
import { personCollections, personSql } from './policy.ts'
import { ISSUES_COLLECTION } from './work.ts'

export type Since = Snapshot & { since: { seq: number; marks: number } }

const TOUCHED = `workspace_records r join unnest($2::text[], $3::text[]) as touched(collection, id) on r.collection = touched.collection and r.id = touched.id where r.account_id = $1 and ${personSql(4, 5, 'r')}`

const NUMBERED = /^(.+)-([0-9]{1,15})$/s

function numbersOf(records: readonly WorkspaceRecord[]): Record<string, number> {
  const numbers: Record<string, number> = {}
  for (const { collection, id } of records) {
    const [, key, last] = (collection === ISSUES_COLLECTION && NUMBERED.exec(id)) || []
    if (key !== undefined && Number(last) > (numbers[key] ?? 0)) numbers[key] = Number(last)
  }
  return numbers
}

export async function readSince(db: Db, accountId: AccountId, person: AccountId, after: number, marks: number): Promise<Since | 'unchanged' | null> {
  return db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const { rows: [now] } = await tx.query<{ seq: string; marks: string; known: boolean }>(
      `select (select coalesce(max(seq), 0) from workspace_changes where account_id = $1 and ${personSql(3, 4)}) as seq,
         (select coalesce(max(mark), 0) from workspace_records where account_id = $1 and ${personSql(3, 4)}) as marks,
         exists (select 1 from workspace_changes where account_id = $1 and seq = $2 and ${personSql(3, 4)}) as known`,
      [accountId, after, personCollections, person],
    )
    const [seq, marked] = [Number(now?.seq ?? 0), Number(now?.marks ?? 0)]
    if (!now?.known || marks > marked) return null
    if (after === seq && marks === marked) return 'unchanged'
    const { rows: keys } = await tx.query<{ collection: string; id: string; change: boolean }>(
      `select collection, id, true as change from (select collection, id from workspace_changes where account_id = $1 and seq > $2 and ${personSql(5, 6)} order by seq limit $4) as changed
       union all
       select collection, id, false from (select collection, id from workspace_records where account_id = $1 and mark > $3 and ${personSql(5, 6)} limit $4) as marked`,
      [accountId, after, marks, LIMITS.changesSince + 1, personCollections, person],
    )
    const touched = [...new Map(keys.map(key => [`${key.collection}\0${key.id}`, key])).values()]
    if (keys.filter(key => key.change).length > LIMITS.changesSince || touched.length > LIMITS.changesSince) return null
    const asked = [accountId, touched.map(key => key.collection), touched.map(key => key.id), personCollections, person]
    const { rows: [size] } = await tx.query<{ bytes: string }>(`select coalesce(sum(pg_column_size(r.data)), 0) as bytes from ${TOUCHED}`, asked)
    if (Number(size?.bytes) > LIMITS.bytesSince) return null
    const { rows } = await tx.query<{ collection: string; id: string; data: Record<string, unknown> | null; rev: string; deleted: boolean }>(
      `select r.collection, r.id, r.data, r.rev, r.deleted from ${TOUCHED} order by r.collection, r.id`,
      asked,
    )
    const records = rows.map(row => ({ collection: row.collection, id: row.id, data: row.deleted ? null : row.data, rev: Number(row.rev), deleted: row.deleted }))
    return { seq, marks: marked, since: { seq: after, marks }, records, numbers: numbersOf(records) }
  })
}
