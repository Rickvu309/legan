import { isDeepStrictEqual } from 'node:util'
import type { DeletedDocument, Favorite, Review } from '../../../../../shared/index.ts'
import type { AccountId, Tx } from '../../../platform/index.ts'
import type { Mutation, Reader, WorkspaceRecord } from '../index.ts'
import { LIMITS } from '../limits.ts'
import { lockAccount } from '../mutate.ts'
import { isMarked, isOwn, isOwnKind, ownId, plainId } from '../own.ts'
import { readList, readOne } from '../read.ts'
import { storedPerson } from '../reading.ts'
import { changedAfter } from './changedSince.ts'
import type { AgentParts } from './index.ts'
import type { Agent } from './signing.ts'

type Place = 'issues' | 'projects' | 'documents'
type Data = Readonly<Record<string, unknown>>
type Row = { collection: string; id: string; rev: number }
type Found = Row & { data: Data | null }
type Change = { row: Row; op: Mutation['op']; data?: Record<string, unknown> }
type Asked = { tx: Tx; reader: Reader; isAlone: boolean; row: Row & { data: Data } }

export type Leaving = { rev: number; isSample: boolean; isKept: boolean; named: Readonly<Record<Place, readonly string[]>>; changes: readonly Change[] }

export type Touched = { collection: string; id: string; before: number | null; after: number }

export type LifecycleWrites = {
  returning(tx: Tx, reader: Reader, changes: readonly Touched[], key: string): Promise<{ batch: Mutation[]; skipped: Set<string>; unavailable: Set<string>; restored(): Promise<Touched[]> } | null>
  leaving(tx: Tx, reader: Reader, collection: Place, id: string): Promise<Leaving | null>
  remove(tx: Tx, reader: Reader, agent: Agent, key: string, leaving: Leaving): Promise<Touched[]>
}

const VALUES = 'storeValues'
const BIN = 'deletedDocuments'
const INITIATIVES = 'initiatives'
const BIN_WORKSPACE = 'kestrelco'
const SAMPLE_REVIEWER = 'mv'
const ASKS_ITS_CREATOR: readonly string[] = ['audience-approved', 'recovered', 'needs-input', 'failed', 'partial', 'changes-requested']
const ASKS_A_REVIEWER: readonly string[] = ['waiting', 'ready']

const listIn = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const gone = (row: Row): Change => ({ row, op: 'delete' })
const changed = (row: Row, data: Record<string, unknown>): Change => ({ row, op: 'patch', data })

const isPending = ({ creator, status, reviewers }: Partial<Review>): boolean =>
  (creator === SAMPLE_REVIEWER && ASKS_ITS_CREATOR.includes(String(status))) ||
  !!reviewers?.some(({ person, requested, passive, decision }) => person === SAMPLE_REVIEWER && requested && !passive && !decision && ASKS_A_REVIEWER.includes(String(status)))

async function linked(tx: Tx, workspace: AccountId, collection: string, field: string, id: string): Promise<Row[]> {
  const { rows } = await tx.query<{ id: string; rev: string }>(
    `select id, rev from workspace_records where account_id = $1 and collection = $2 and not deleted and (data ->> $3::text = $4 or ($2 = 'activity' and id = $4 and data ->> 'issue' is null and jsonb_typeof(data -> 'value') = 'array')) order by id`,
    [workspace, collection, field, id],
  )
  return rows.map(row => ({ collection, id: row.id, rev: Number(row.rev) }))
}

async function readRows(tx: Tx, workspace: AccountId, collection: string, options: Parameters<typeof readList>[3] = {}): Promise<Found[]> {
  return (await readList<string>(tx, workspace, collection, options)).map(({ id, rev, data }) => ({ collection, id, rev, data }))
}

async function ownRows(tx: Tx, { workspace, person }: Reader, collection: string, options: { ids?: readonly string[]; issue?: string }): Promise<Found[]> {
  const rows = await readRows(tx, workspace, collection, { ...options, person })
  return rows.filter(row => (person === workspace ? !isMarked(row.id) : isOwn(row, person)))
}

async function listWithout(tx: Tx, reader: Reader, id: 'favorites' | 'pins', leaves: (item: unknown) => boolean): Promise<Change[]> {
  const [row] = await ownRows(tx, reader, VALUES, { ids: [id] })
  const list = listIn(row?.data?.['value'])
  return row && list.some(leaves) ? [changed(row, { value: list.filter(item => !leaves(item)) })] : []
}

async function issueLeaves({ tx, reader, isAlone, row: { id } }: Asked): Promise<{ changes: Change[]; named: Partial<Leaving['named']> }> {
  const { workspace } = reader
  const children = await linked(tx, workspace, 'issues', 'parent', id)
  const changes = [
    ...children.map(child => changed(child, { parent: null })),
    ...await listWithout(tx, reader, 'favorites', item => (item as Favorite).kind === 'issue' && (item as Favorite).id === id),
    ...(await ownRows(tx, reader, 'inbox', { issue: id })).map(gone),
  ]
  const named = { issues: children.map(child => child.id) }
  if (!isAlone) return { changes, named }
  for (const collection of ['activity', 'runs', 'agentSessions']) changes.push(...(await linked(tx, workspace, collection, 'issue', id)).map(gone))
  const reviews = await readRows(tx, workspace, 'reviews')
  const left = reviews.filter(({ data }) => data?.['issue'] !== id)
  if (left.length === reviews.length) return { changes, named }
  changes.push(...reviews.filter(review => !left.includes(review)).map(gone))
  const [pending] = await readRows(tx, workspace, VALUES, { ids: ['reviewsPending'] })
  const count = left.filter(({ data }) => isPending(data ?? {})).length
  if (pending && pending.data?.['value'] !== count) changes.push(changed(pending, { value: count }))
  return { changes, named }
}

async function projectLeaves({ tx, reader, isAlone, row: { id } }: Asked): Promise<{ changes: Change[]; named: Partial<Leaving['named']> }> {
  const { workspace, person } = reader
  const [issues, documents] = [await linked(tx, workspace, 'issues', 'project', id), await linked(tx, workspace, 'documents', 'project', id)]
  const named = { issues: issues.map(issue => issue.id), documents: documents.map(document => document.id) }
  const initiatives = person === workspace ? (await readRows(tx, workspace, INITIATIVES, { fields: ['projects'] })).filter(({ data }) => listIn(data?.['projects']).includes(id)) : []
  const changes = [
    ...issues.map(issue => changed(issue, { project: null })),
    ...initiatives.map(initiative => changed(initiative, { projects: listIn(initiative.data?.['projects']).filter(project => project !== id) })),
    ...(await ownRows(tx, reader, 'drafts', { ids: [id] })).map(gone),
  ]
  if (!isAlone) return { changes, named }
  const placed = await readRows(tx, workspace, 'documents', { ids: named.documents, fields: ['visibility', 'pinnedToTeam'] })
  const updates = (await readRows(tx, workspace, 'updates', { fields: ['kind', 'target'] })).filter(({ data }) => data?.['kind'] === 'project' && data['target'] === id)
  changes.push(
    ...updates.map(gone),
    ...placed.map(document => changed(document, { project: null, team: null, visibility: document.data?.['visibility'] === 'Only you' ? 'Only you' : 'Restricted', ...(document.data?.['pinnedToTeam'] ? { pinnedToTeam: null } : {}) })),
  )
  return { changes, named }
}

export function lifecycleWrites({ platform: { clock }, people, records }: AgentParts): LifecycleWrites {
  async function documentLeaves({ tx, reader, isAlone, row }: Asked): Promise<{ changes: Change[]; named: Partial<Leaving['named']> }> {
    const { workspace, person } = reader
    const { id, data } = row
    const children = await linked(tx, workspace, 'documents', 'parent', id)
    const projects = (await readRows(tx, workspace, 'projects', { fields: ['resources'] })).filter(project => listIn(project.data?.['resources']).includes(id))
    const named = { documents: children.map(child => child.id), projects: projects.map(project => project.id) }
    const changes: Change[] = projects.map(project => changed(project, { resources: listIn(project.data?.['resources']).filter(link => link !== id) }))
    for (const child of children) if (isAlone || ['Owner', 'Can edit'].includes(String(await records().documentWriter(tx, reader, child.id, 'write')))) changes.push(changed(child, { parent: null }))
    if (!isAlone) return { changes, named }
    const library = (await readRows(tx, workspace, 'library')).filter(item => item.data?.['doc'] === id)
    changes.push(...await listWithout(tx, reader, 'pins', item => item === id), ...library.map(gone))
    const me = storedPerson(workspace, person)
    const isPersonal = data['owner'] === me && !data['team'] && !data['project'] && data['visibility'] !== 'Workspace' && !listIn(data['access']).some(entry => (entry as { person?: string }).person !== me)
    if (!isPersonal || data['sample']) return { changes, named }
    const [pins] = await readRows(tx, workspace, VALUES, { ids: ['pins'] })
    const entry = {
      id, doc: { ...data, id }, user: me, workspace: BIN_WORKSPACE, personal: true, time: clock.now().getTime(),
      children: named.documents, projects: named.projects, pin: listIn(pins?.data?.['value']).indexOf(id), library: library.map(item => item.data),
    } as unknown as DeletedDocument
    changes.push({ row: { collection: BIN, id, rev: 0 }, op: 'put', data: { ...entry } })
    return { changes, named }
  }

  const LEAVES = { issues: issueLeaves, projects: projectLeaves, documents: documentLeaves } satisfies Record<Place, unknown>

  return {
    async returning(tx, { workspace, person }, changes, key) {
      await lockAccount(tx, workspace)
      const ids = changes.map(row => person !== workspace && isOwnKind(row) ? ownId(row.id, person) : row.id)
      type Historical = { collection: string; id: string; rev: string; deleted: boolean; data: Data | null; written: Data | null; later: string[]; root: boolean; team: string | null }
      const { rows } = await tx.query<Historical>(
        `select r.collection, r.id, r.rev, r.deleted, wanted.n = 1 as root, r.data ->> 'team' as team,
                b.data - 'web' as data, a.data as written, ${changedAfter("jsonb_object_keys(coalesce(a.data, '{}') || coalesce(b.data, '{}'))")} later
         from unnest($2::text[], $3::text[], $4::bigint[], $5::bigint[]) with ordinality wanted(collection, id, was, now, n)
         join workspace_records r on r.account_id = $1 and r.collection = wanted.collection and r.id = wanted.id
         join workspace_changes a on a.account_id = $1 and a.collection = r.collection and a.id = r.id and a.rev = wanted.now
         left join workspace_changes b on b.account_id = $1 and b.collection = r.collection and b.id = r.id and b.rev = wanted.was
         where (b.data is not null or r.collection = 'deletedDocuments')
           and (r.rev = wanted.now or (wanted.n > 1 and not r.deleted and a.data is not null and b.data is not null
             and not exists (select 1 from workspace_changes d where d.account_id = $1 and d.collection = r.collection and d.id = r.id and d.rev > a.rev and d.op = 'delete')))
         order by wanted.n`,
        [workspace, changes.map(row => row.collection), ids, changes.map(row => row.before), changes.map(row => row.after)],
      )
      const root = rows[0]
      if (!root?.root || !root.deleted || !root.data) return null
      const skipped = new Set<string>()
      const unavailable = new Set<string>()
      const category = ({ collection, id }: Pick<Row, 'collection' | 'id'>, field?: string) => {
        if (collection === VALUES) return id === 'favorites' || id === 'pins' ? id : 'reviews'
        if (collection === INITIATIVES) return 'initiatives'
        if (field) return field
        if (collection === 'issues' || collection === 'documents') return root.collection === 'projects' ? 'project' : 'parent'
        if (collection === 'projects') return 'resources'
        return collection
      }
      if (rows.length !== changes.length) {
        const found = new Set(rows.map(row => `${row.collection}\0${row.id}`))
        changes.forEach((change, i) => {
          if (!found.has(`${change.collection}\0${ids[i]}`)) skipped.add(category(change))
        })
      }
      const applied: Historical[] = []
      const batch: Mutation[] = []
      for (const row of rows) {
        const base = { mutationId: `${key}:${batch.length}`, collection: row.collection, id: plainId(row).id, baseRev: Number(row.rev) }
        if (!row.data) batch.push({ ...base, op: 'delete' })
        else if (row.deleted) batch.push({ ...base, op: 'put', data: row.data })
        else {
          const data: Record<string, unknown> = {}
          for (const field of ['parent', 'project', 'projects', 'resources', 'value', 'team', 'visibility', 'pinnedToTeam']) {
            if (isDeepStrictEqual(row.data[field], row.written?.[field])) continue
            if (row.later.includes(field)) skipped.add(category(plainId(row), field))
            else if (field === 'project' && row.collection === 'issues' && row.team && row.team !== root.data['team']) unavailable.add(field)
            else data[field] = row.data[field]
          }
          if (!Object.keys(data).length) continue
          batch.push({ ...base, op: 'patch', data })
        }
        applied.push(row)
      }
      return {
        batch, skipped, unavailable,
        async restored() {
          const after = await readRevisions(tx, workspace, applied)
          return [...after.values()].flatMap(({ collection, id, rev }) => rev === null ? [] : [{ collection, id: plainId({ collection, id }).id, before: rev - 1, after: rev }])
        },
      }
    },
    async leaving(tx, reader, collection, id) {
      const { workspace } = reader
      await lockAccount(tx, workspace)
      const found = await readOne(tx, workspace, collection, id)
      if (!found?.data || found.deleted) return null
      const row = { collection, id, rev: found.rev, data: found.data as Data }
      const { changes, named } = await LEAVES[collection]({ tx, reader, isAlone: !(await people.isShared(tx, workspace)), row })
      return {
        rev: row.rev, isSample: !!row.data['sample'], isKept: changes.some(change => change.row.collection === BIN), changes: [gone(row), ...changes],
        named: { issues: [], projects: [], documents: [], ...named, [collection]: [id, ...named[collection] ?? []] },
      }
    },

    async remove(tx, reader, agent, key, { changes, named }) {
      const { workspace } = reader
      const before = await readRevisions(tx, workspace, [...changes.map(({ row }) => row), ...named.documents.map(id => ({ collection: 'documents', id }))])
      const mutations = changes.map(({ row, op, data }, at): Mutation => ({ mutationId: `${key}:${at}`, collection: row.collection, id: plainId(row).id, op, ...(op !== 'put' && { baseRev: row.rev }), ...(data && { data }) }))
      const [lists, others] = [mutations.filter(one => one.collection === INITIATIVES), mutations.filter(one => one.collection !== INITIATIVES)]
      for (let at = 0; at < others.length; at += LIMITS.mutationsPerBatch) await records().mutate<string>(reader, 'browser', others.slice(at, at + LIMITS.mutationsPerBatch), { tx, agent })
      for (let at = 0; at < lists.length; at += LIMITS.mutationsPerBatch) await records().mutate<string>(reader, 'browser', lists.slice(at, at + LIMITS.mutationsPerBatch), { tx })
      const after = await readRevisions(tx, workspace, [...before.values()])
      return [...after].flatMap(([name, { collection, id, rev }]) => {
        const earlier = before.get(name)?.rev
        return rev === earlier || rev === null ? [] : [{ collection, id: plainId({ collection, id }).id, before: earlier ?? null, after: rev }]
      })
    },
  }
}

type Revision = Pick<WorkspaceRecord, 'collection' | 'id'> & { rev: number | null }

async function readRevisions(tx: Tx, workspace: AccountId, asked: readonly Pick<Row, 'collection' | 'id'>[]): Promise<Map<string, Revision>> {
  const { rows } = await tx.query<{ collection: string; id: string; rev: string | null }>(
    `select asked.collection, asked.id, r.rev from unnest($2::text[], $3::text[]) with ordinality asked(collection, id, n)
     left join workspace_records r on r.account_id = $1 and r.collection = asked.collection and r.id = asked.id order by asked.n`,
    [workspace, asked.map(one => one.collection), asked.map(one => one.id)],
  )
  return new Map(rows.map(({ collection, id, rev }) => [`${collection}\0${id}`, { collection, id, rev: rev === null ? null : Number(rev) }]))
}
