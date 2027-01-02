import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceRecord } from './index.ts'
import { completesDeletion, completesRead, projectFiles, readsFor, type WhenRead } from './policy.ts'
import { documentRolesIn, readingIn, soleOwner } from './reading.ts'
import { ACTIVITY_COLLECTION, ISSUES_COLLECTION } from './work.ts'
import { personIn, PLACE_FIELDS, PLACED_BY_DATA, withOwnWeb } from './recordAccess.ts'

type MembershipIn = Parameters<typeof readingIn>[2]
type Reading = Awaited<ReturnType<typeof readingIn>>
type Scope = Reader & { role: NonNullable<Awaited<ReturnType<MembershipIn>>>['role'] }
type Binding = { documents: readonly string[]; issue?: string; allowWithoutDocuments?: boolean }
type SourcesIn = (tx: Tx, scope: Scope, batch: readonly WorkspaceRecord[]) => Promise<ReadonlyMap<WorkspaceRecord, Binding>>

export const activitySources: SourcesIn = async (_tx, _scope, batch) => {
  const bindings = new Map<WorkspaceRecord, Binding>()
  for (const row of batch) {
    if (row.collection !== ACTIVITY_COLLECTION) continue
    const { issue, document, value } = row.data ?? {}
    if (Array.isArray(value)) {
      if (issue !== undefined || document !== undefined || !validId(row.id)) continue
      const documents = value.flatMap((item: unknown) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return [false]
        const doc = (item as Record<string, unknown>)['document']
        return doc === undefined || doc === null ? [] : [doc]
      })
      if (documents.every(validId)) bindings.set(row, { documents, issue: row.id })
    } else if (validId(issue) && (document === undefined || document === null || validId(document))) {
      bindings.set(row, { documents: validId(document) ? [document] : [], issue })
    }
  }
  return bindings
}

const NONE: ReadonlySet<WorkspaceRecord> = new Set()
const FOLLOWED_BY: Readonly<Record<string, string>> = { documentVersions: 'document', library: 'doc' }

function followed(row: WorkspaceRecord): Binding | undefined {
  const field = Object.hasOwn(FOLLOWED_BY, row.collection) ? FOLLOWED_BY[row.collection]! : null
  const id = field && row.data?.[field]
  return validId(id) ? { documents: [id] } : undefined
}

const isOwnDeletion = (reader: Reader, { collection, data, deleted }: WorkspaceRecord) =>
  collection === 'deletedDocuments' && (deleted || (!!data && personIn(reader.workspace, data['user']) === reader.person))
const DOCUMENT_FIELDS = ['owner', 'visibility', 'draft', 'team', 'project', 'access']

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
  } else if (!binding.documents.length && binding.issue === undefined && binding.allowWithoutDocuments !== true) return null
  return binding.documents
}

export const fieldsSql = (parameter: number) => `case when jsonb_typeof(data) = 'object' then (
  select coalesce(jsonb_object_agg(key, data -> key), '{}'::jsonb) from unnest($${parameter}::text[]) as fields(key) where data ? key
) end`

async function readableIn(tx: Tx, reader: Reader, ids: Set<string>, reading: Reading) {
  const readable = new Set<string>()
  if (!ids.size) return readable
  const { rows } = await tx.query<{ id: string; data: unknown }>(
    `select id, ${fieldsSql(3)} as data from workspace_records
     where account_id = $1 and collection = 'documents' and not deleted and id = any($2::text[])`,
    [reader.workspace, [...ids], DOCUMENT_FIELDS],
  )
  for (const row of rows) if (reading.documentRole(row.data)) readable.add(row.id)
  return readable
}

async function readableIssuesIn(tx: Tx, reader: Reader, ids: Set<string>, reading: Reading) {
  const readable = new Set<string>()
  if (!ids.size) return readable
  const { rows } = await tx.query<{ id: string; data: WorkspaceRecord['data']; rev: string }>(
    `select id, ${fieldsSql(3)} as data, rev from workspace_records
     where account_id = $1 and collection = 'issues' and not deleted and id = any($2::text[])`,
    [reader.workspace, [...ids], PLACE_FIELDS],
  )
  for (const { id, data, rev } of rows) {
    if (reading.recordFor({ collection: ISSUES_COLLECTION, id, data, rev: Number(rev), deleted: false })) readable.add(id)
  }
  return readable
}

const isBare = ({ data }: WorkspaceRecord) => !data || !PLACE_FIELDS.some(field => Object.hasOwn(data, field))

async function closedNow(tx: Tx, reader: Reader, rows: readonly WorkspaceRecord[], reading: Reading): Promise<ReadonlySet<WorkspaceRecord>> {
  const placed = rows.filter(row => !row.deleted && PLACED_BY_DATA.includes(row.collection))
  if (!placed.length) return new Set()
  const { rows: stored } = await tx.query<{ at: string; same: boolean; data: Record<string, unknown> | null }>(
    `select asked.at, now.rev is not distinct from asked.rev as same, now.data
     from unnest($2::text[], $3::text[], $4::bigint[], $5::boolean[]) with ordinality as asked(collection, id, rev, bare, at)
     left join lateral (
       select rev, ${fieldsSql(6)} as data from workspace_records
       where account_id = $1 and collection = asked.collection and id = asked.id and not deleted
     ) as now on true
     where asked.bare or now.rev is distinct from asked.rev`,
    [reader.workspace, placed.map(row => row.collection), placed.map(row => row.id), placed.map(row => row.rev), placed.map(isBare), PLACE_FIELDS],
  )
  return new Set(stored.flatMap(({ at, same, data }) => {
    const row = placed[Number(at) - 1]!
    const isIncomplete = same && !!data && Object.keys(data).length > 0
    return isIncomplete || !reading.recordFor({ ...row, data }) ? [row] : []
  }))
}

type Positioned = { ordinal: number; record: WorkspaceRecord }

async function readNow(tx: Tx, reader: Reader, items: Positioned[], whenRead: ReadonlyMap<string, WhenRead>, reading: Parameters<WhenRead>[3]): Promise<Positioned[]> {
  const told = new Map<WorkspaceRecord, Readonly<Record<string, unknown>>>()
  for (const [collection, read] of whenRead) {
    const living = items.flatMap(({ record }) => (record.collection === collection && completesRead(record, whenRead) && (!record.deleted || completesDeletion(record)) ? [record] : []))
    if (living.length) for (const [record, data] of await read(tx, reader, living, reading)) told.set(record, data)
  }
  return items.flatMap(({ ordinal, record }) => {
    if (!completesRead(record, whenRead) || (record.deleted && !completesDeletion(record))) return [{ ordinal, record }]
    const data = told.get(record)
    return data ? [{ ordinal, record: { ...record, data } }] : []
  })
}

export async function gateIn(tx: Tx, reader: Reader, membershipIn: MembershipIn, sourcesIn?: SourcesIn, whenRead: ReadonlyMap<string, WhenRead> = new Map()) {
  const membership = await membershipIn(tx, reader)
  if (!membership) return null
  const alone = soleOwner(membership)
  const reading = await readingIn(tx, reader, async () => membership)
  const scope = { ...reader, role: membership.role }
  const filter = async (rows: readonly WorkspaceRecord[], gone = NONE, current = false): Promise<Positioned[]> => {
    const required = new Map<WorkspaceRecord, Binding>()
    const issues = new Set<string>()
    const ids = new Set<string>()
    if (!alone) {
      const batch = rows.filter(row => row.collection === 'documentVersions' || readsFor(row.collection) === 'sources')
      const bindings = batch.length && sourcesIn ? await sourcesIn(tx, scope, batch) : undefined
      for (const row of rows) {
        if (row.collection !== 'documents' && !Object.hasOwn(FOLLOWED_BY, row.collection) && readsFor(row.collection) !== 'sources') continue
        const binding = bindings?.get(row) ?? followed(row)
        const documents = requiredDocuments(row, binding)
        if (!documents) continue
        const issue = binding?.issue
        if (issue !== undefined) {
          if (!validId(issue)) continue
          issues.add(issue)
        }
        required.set(row, { documents, issue })
        for (const id of documents) ids.add(id)
      }
    }
    const readable = await readableIn(tx, reader, ids, reading)
    const open = await readableIssuesIn(tx, reader, issues, reading)
    const closed = alone || current ? NONE : await closedNow(tx, reader, rows.filter(row => !gone.has(row)), reading)
    const files = new Set<string>()
    const visible: Positioned[] = []
    for (const [ordinal, record] of rows.entries()) {
      const policy = readsFor(record.collection)
      if (typeof policy === 'object') {
        if (whenRead.has(record.collection)) visible.push({ ordinal, record })
        continue
      }
      if (alone || policy === 'workspace' || (policy === 'owner' && membership.role === 'Owner')) visible.push({ ordinal, record })
      else if (policy === 'place' || policy === 'projectFiles') {
        const shown = closed.has(record) ? null : reading.recordFor(record)
        if (shown) visible.push({ ordinal, record: policy === 'projectFiles' && shown.data ? { ...shown, data: projectFiles(shown.data, files) } : shown })
      } else if (isOwnDeletion(reader, record) || (record.deleted && record.collection === 'library')) visible.push({ ordinal, record })
      else {
        const source = required.get(record)
        if (source && (!source.issue || open.has(source.issue)) && source.documents.every(id => readable.has(id))) visible.push({ ordinal, record: (record.collection === 'documents' || record.collection === 'agentSessions') && record.data ? { ...record, data: withOwnWeb(reader, record.data) } : record })
      }
    }
    return whenRead.size ? readNow(tx, reader, visible, whenRead, { alone, projectOpen: reading.projectOpen }) : visible
  }
  return { membership, filter, filterCurrent: (rows: readonly WorkspaceRecord[]) => filter(rows, NONE, true), whenRead, numbers: reading.numbersFor }
}

export async function visibleIn(tx: Tx, reader: Reader, membershipIn: MembershipIn, rows: WorkspaceRecord[], sourcesIn?: SourcesIn, whenRead?: ReadonlyMap<string, WhenRead>): Promise<WorkspaceRecord[]> {
  const gate = await gateIn(tx, reader, membershipIn, sourcesIn, whenRead)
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
