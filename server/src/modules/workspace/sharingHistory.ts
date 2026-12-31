import type { Tx } from '../../platform/index.ts'
import { LIMITS } from './limits.ts'
import { sharingBase } from './sharingBase.ts'

type Locked = Parameters<typeof sharingBase>[0]
type Revision = Parameters<typeof sharingBase>[2][number]
type Stored = {
  workspace: string
  collection: string
  id: string
  rev: string
  deleted: boolean
  fields: Record<string, unknown[]> | null
}

const maxRevisions = 32
const baseFields = ['owner', 'access', 'draft', 'visibility', 'team', 'project']
const grants = ['owner', 'access']

function projection(row: Revision, base: number) {
  if (!row.data || typeof row.data !== 'object' || Array.isArray(row.data) || row.deleted !== false) return null
  const fields: Record<string, unknown> = {}
  for (const key of row.rev === base ? baseFields : grants) {
    if (!Object.hasOwn(row.data, key)) return null
    fields[key] = row.data[key]
  }
  return fields
}

function unpack(row: Stored, base: number): Revision | null {
  const { workspace, collection, id, fields, deleted } = row
  const rev = Number(row.rev)
  if (!Number.isSafeInteger(rev) || String(rev) !== row.rev || !fields || deleted !== false) return null
  const data: Record<string, unknown> = {}
  for (const key of rev === base ? baseFields : grants) {
    const value = fields[key]
    if (!Array.isArray(value) || value.length > 1) return null
    data[key] = value[0]
  }
  return { workspace, collection, id, rev, deleted, data }
}

export async function sharingHistory(tx: Tx, locked: Locked, requestedRev: unknown, pending: readonly Revision[]) {
  if (typeof requestedRev !== 'number' || !Number.isSafeInteger(requestedRev) || requestedRev < 1) return null
  const { workspace, id, rev } = locked
  const distance = rev - requestedRev
  if (!Number.isSafeInteger(rev) || distance > maxRevisions || distance < pending.length) return null
  if (locked.collection !== 'documents' || ![workspace, id, locked.workspaceOwner].every(value => value.trim() && value.isWellFormed() && !value.includes('\0'))) return null
  const current = projection(locked, rev)
  if (!current) return null
  let remaining: number = LIMITS.recordBytes
  const count = distance - pending.length
  const earlier: Revision[] = []
  for (const row of pending) {
    if (row.workspace !== workspace || row.id !== id || row.collection !== locked.collection || row.rev !== requestedRev + count + earlier.length) return null
    const data = projection(row, requestedRev)
    if (!data) return null
    remaining -= Buffer.byteLength(JSON.stringify(data))
    if (remaining < 0) return null
    earlier.push({ ...row, data })
  }
  const committed: Revision[] = []
  if (count) {
    const { rows } = await tx.query<Stored>(
      `with projected as (
         select account_id as workspace, collection, id, seq, rev, op = 'delete' as deleted,
           case when rev >= $4 and rev < $5 and jsonb_typeof(data) = 'object' then (
             select jsonb_object_agg(key, case when data ? key then jsonb_build_array(data -> key) else '[]'::jsonb end)
             from unnest(case when rev = $4 then $6::text[] else $7::text[] end) as keys(key)
           ) end as fields
         from workspace_changes where account_id = $1 and collection = 'documents' and id = $2
         order by seq desc limit $3
       )
       select workspace, collection, id, rev, deleted,
         case when sum(octet_length(fields::text)) over () <= $8 then fields end as fields
       from projected order by seq desc`,
      [workspace, id, count + 2, requestedRev, rev, baseFields, grants, remaining],
    )
    if (!pending.length && rows[0]?.rev === String(rev) && rows[0].deleted === false) rows.shift()
    if (rows.length < count || rows.slice(count).some(row => Number(row.rev) >= requestedRev)) return null
    for (const row of rows.slice(0, count).toReversed()) {
      const revision = unpack(row, requestedRev)
      if (!revision) return null
      committed.push(revision)
    }
  }
  return sharingBase({ ...locked, data: current }, requestedRev, committed, earlier)
}
