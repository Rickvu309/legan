import type { Tx } from '../../platform/index.ts'
import type { Reader, WorkspaceRecord } from './index.ts'
import { projectFiles, readsFor } from './policy.ts'
import { readingIn } from './reading.ts'

type MembershipIn = Parameters<typeof readingIn>[2]
type Scope = Reader & { role: NonNullable<Awaited<ReturnType<MembershipIn>>>['role'] }
type Binding = { documents: readonly string[]; allowWithoutDocuments?: boolean }
type SourcesIn = (tx: Tx, scope: Scope, batch: readonly WorkspaceRecord[]) => Promise<ReadonlyMap<WorkspaceRecord, Binding>>

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.trim().length > 0 && id.isWellFormed() && !id.includes('\0')
}

function requiredDocuments(row: WorkspaceRecord, binding: Binding | undefined): readonly string[] | null {
  if (row.collection === 'documents') return validId(row.id) ? [row.id] : null
  if (!binding || !Array.isArray(binding.documents)) return null
  for (const id of binding.documents) if (!validId(id)) return null
  if (row.collection === 'documentVersions') {
    const document = row.data?.['document']
    const n = row.data?.['n']
    if (!validId(document) || !binding.documents.includes(document) || typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) return null
  } else if (!binding.documents.length && binding.allowWithoutDocuments !== true) return null
  return binding.documents
}

async function readableIn(tx: Tx, reader: Reader, ids: Set<string>, reading: Awaited<ReturnType<typeof readingIn>>) {
  const readable = new Set<string>()
  if (!ids.size) return readable
  const { rows } = await tx.query<{ id: string; data: unknown }>(
    `select id, case when jsonb_typeof(data) = 'object' then (
       select coalesce(jsonb_object_agg(key, data -> key), '{}'::jsonb)
       from unnest(array['owner','visibility','draft','team','project','access']) as fields(key)
       where data ? key
     ) end as data
     from workspace_records
     where account_id = $1 and collection = 'documents' and not deleted and id = any($2::text[])`,
    [reader.workspace, [...ids]],
  )
  for (const row of rows) if (reading.documentRole(row.data)) readable.add(row.id)
  return readable
}

export async function visibleIn(tx: Tx, reader: Reader, membershipIn: MembershipIn, rows: WorkspaceRecord[], sourcesIn?: SourcesIn): Promise<WorkspaceRecord[]> {
  const reading = await readingIn(tx, reader, membershipIn)
  if (!reading.role) return []
  if (reading.sole) return rows
  const batch = rows.filter(row => row.collection === 'documentVersions' || readsFor(row.collection) === 'sources')
  const bindings = batch.length && sourcesIn ? await sourcesIn(tx, { ...reader, role: reading.role }, batch) : undefined
  const required = new Map<WorkspaceRecord, readonly string[]>()
  const ids = new Set<string>()
  for (const row of rows) {
    if (row.collection !== 'documents' && row.collection !== 'documentVersions' && readsFor(row.collection) !== 'sources') continue
    const documents = requiredDocuments(row, bindings?.get(row))
    if (!documents) continue
    required.set(row, documents)
    for (const id of documents) ids.add(id)
  }
  const readable = await readableIn(tx, reader, ids, reading)
  const files = new Set<string>()
  const visible: WorkspaceRecord[] = []
  for (const row of rows) {
    const policy = readsFor(row.collection)
    if (policy === 'workspace' || (policy === 'owner' && reading.role === 'Owner')) visible.push(row)
    else if (policy === 'projectFiles' && row.data) visible.push({ ...row, data: projectFiles(row.data, files) })
    else if (required.get(row)?.every(id => readable.has(id))) visible.push(row)
  }
  return visible
}
