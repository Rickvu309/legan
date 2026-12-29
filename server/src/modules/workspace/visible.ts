import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceRecord } from './index.ts'
import { projectFiles, readsFor } from './policy.ts'
import { documentRolesIn, readingIn, soleOwner } from './reading.ts'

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

type Positioned = { ordinal: number; record: WorkspaceRecord }

export async function gateIn(tx: Tx, reader: Reader, membershipIn: MembershipIn, sourcesIn?: SourcesIn) {
  const membership = await membershipIn(tx, reader)
  if (!membership) return null
  const alone = soleOwner(membership)
  const reading = await readingIn(tx, reader, async () => membership)
  const scope = { ...reader, role: membership.role }
  const filter = async (rows: readonly WorkspaceRecord[]): Promise<Positioned[]> => {
    const required = new Map<WorkspaceRecord, readonly string[]>()
    const ids = new Set<string>()
    if (!alone) {
      const batch = rows.filter(row => row.collection === 'documentVersions' || readsFor(row.collection) === 'sources')
      const bindings = batch.length && sourcesIn ? await sourcesIn(tx, scope, batch) : undefined
      for (const row of rows) {
        if (row.collection !== 'documents' && row.collection !== 'documentVersions' && readsFor(row.collection) !== 'sources') continue
        const documents = requiredDocuments(row, bindings?.get(row))
        if (!documents) continue
        required.set(row, documents)
        for (const id of documents) ids.add(id)
      }
    }
    const readable = await readableIn(tx, reader, ids, reading)
    const files = new Set<string>()
    const visible: Positioned[] = []
    for (const [ordinal, record] of rows.entries()) {
      const policy = readsFor(record.collection)
      if (typeof policy === 'object') continue
      if (alone || policy === 'workspace' || (policy === 'owner' && membership.role === 'Owner')) visible.push({ ordinal, record })
      else if (policy === 'projectFiles' && record.data) visible.push({ ordinal, record: { ...record, data: projectFiles(record.data, files) } })
      else if (required.get(record)?.every(id => readable.has(id))) visible.push({ ordinal, record })
    }
    return visible
  }
  return { membership, filter }
}

export async function visibleIn(tx: Tx, reader: Reader, membershipIn: MembershipIn, rows: WorkspaceRecord[], sourcesIn?: SourcesIn): Promise<WorkspaceRecord[]> {
  const gate = await gateIn(tx, reader, membershipIn, sourcesIn)
  return gate ? (await gate.filter(rows)).map(item => item.record) : []
}

export type Sources = { ids: readonly string[]; project: string | null }

async function storedIn(tx: Tx, workspace: Reader['workspace'], { ids, project }: Sources): Promise<WorkspaceRecord[]> {
  const { rows } = await tx.query<Omit<WorkspaceRecord, 'rev'> & { rev: string }>(
    `select collection, id, data, rev, deleted from workspace_records where account_id = $1 and not deleted
     and ((collection in ('issues', 'documents') and id = any($2::text[])) or (collection = 'projects' and id = $3))`,
    [workspace, ids, project],
  )
  return rows.map(row => ({ ...row, rev: Number(row.rev) }))
}

export async function openBeside(tx: Tx, workspace: Reader['workspace'], people: Pick<IdentityHandle, 'membershipIn' | 'membersIn'>, issue: string, documents: readonly string[]): Promise<ReadonlySet<string>> {
  if (!documents.length) return new Set()
  const own = await people.membershipIn(tx, { workspace, person: workspace })
  if (own && soleOwner(own)) return new Set(documents)
  const isAsked = ({ collection, id }: WorkspaceRecord) => (collection === 'issues' ? id === issue : documents.includes(id))
  const rows = (await storedIn(tx, workspace, { ids: [issue, ...documents], project: null })).filter(isAsked)
  const hasIssue = rows.some(({ collection }) => collection === 'issues')
  const open = new Set(hasIssue ? rows.flatMap(({ collection, id }) => (collection === 'documents' ? [id] : [])) : [])
  for (const { person } of await people.membersIn(tx, workspace)) {
    const gate = await gateIn(tx, { workspace, person }, people.membershipIn)
    if (!gate) continue
    if (soleOwner(gate.membership)) return new Set(documents)
    const visible = (await gate.filter(rows)).map(({ record }) => record)
    if (!visible.some(({ collection }) => collection === 'issues')) continue
    const read = new Set(visible.flatMap(({ collection, id }) => (collection === 'documents' ? [id] : [])))
    for (const id of open) if (!read.has(id)) open.delete(id)
  }
  return open
}

export async function sourcesOpenIn(tx: Tx, workspace: Reader['workspace'], people: Pick<IdentityHandle, 'membershipIn' | 'membersIn'>, place: unknown, { ids, project }: Sources): Promise<boolean> {
  const rows = await storedIn(tx, workspace, { ids, project })
  const isThere = (id: string, isProject: boolean) => rows.some(row => row.id === id && (row.collection === 'projects') === isProject)
  if (!ids.every(id => isThere(id, false)) || (project !== null && !isThere(project, true))) return false
  const roleIn = await documentRolesIn(tx, workspace)
  for (const { person, role } of await people.membersIn(tx, workspace)) {
    const reader = { workspace, person }
    if (roleIn(reader, role)(place) && (await visibleIn(tx, reader, people.membershipIn, rows)).length !== rows.length) return false
  }
  return true
}
