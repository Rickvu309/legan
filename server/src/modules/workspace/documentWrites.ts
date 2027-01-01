import { isDeepStrictEqual } from 'node:util'
import type { Tx } from '../../platform/index.ts'
import { documentSharing, validatedSharing } from './documentSharing.ts'
import type { Mutation, Reader } from './index.ts'
import { readLastData, readOne } from './read.ts'
import { documentRolesIn, personIn } from './reading.ts'
import { sharingHistory } from './sharingHistory.ts'
import { gateIn } from './visible.ts'
import { ISSUES_COLLECTION } from './work.ts'

type Data = Readonly<Record<string, unknown>>
type Revision = { data: Data | null; rev: number; deleted: boolean }
type Stored = { row: Revision | null; last: () => Promise<Data | null>; pending: readonly Revision[] }
type Ruled = { m: Mutation } | { refused: 'forbidden' | 'not_found' | 'deleted' | 'identifier_taken' } | { conflict: true }
export type Rule = (m: Mutation, stored: Stored) => Promise<Ruled>
type Membership = NonNullable<Awaited<ReturnType<Parameters<typeof gateIn>[2]>>>
type Writer = { reader: Reader; membership: Membership; members: ReadonlySet<string>; now: number }

const SHARING = ['owner', 'access', 'draft', 'visibility', 'team', 'project'] as const
const KEPT: readonly string[] = [...SHARING, 'movedAt']
const CLOSED: readonly unknown[] = [undefined, 'Only you', 'Restricted']
const AHEAD_MS = 5 * 60_000
const STORED_OWNER = 'mv'
const DELETED = 'deletedDocuments'
const EDITS: readonly unknown[] = ['Owner', 'Can edit']
export const FOLLOWS_WRITTEN: readonly string[] = ['library', DELETED]
const SOMEBODY_ELSE = 'somebody else'
const forbidden = { refused: 'forbidden' } as const

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a ?? null, b ?? null)
const isKept = (field: string) => KEPT.includes(field)
const pick = (data: Data, keep: (field: string) => boolean): Record<string, unknown> => Object.fromEntries(Object.entries(data).filter(([field]) => keep(field)))
const timeOf = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function named(data: Data, nameOf: (person: unknown) => unknown): Record<string, unknown> {
  const { owner, access } = data
  return {
    ...data,
    owner: nameOf(owner),
    access: Array.isArray(access) ? access.map((entry: unknown) => (isData(entry) && 'person' in entry ? { ...entry, person: nameOf(entry['person']) } : entry)) : access,
  }
}

const namesStoredOwner = ({ owner, access }: Data) => owner === STORED_OWNER || (Array.isArray(access) && access.some(entry => isData(entry) && entry['person'] === STORED_OWNER))

export async function documentWritesIn(tx: Tx, { reader, membership, members, now }: Writer) {
  const { workspace, person } = reader
  const { role } = membership
  const roleIn = (await documentRolesIn(tx, workspace))(reader, role)
  const roleOf = (data: Data | null) => data && roleIn(data)
  const isGuest = role === 'Guest'
  const sharingOf = (data: Data): Record<string, unknown> => {
    const fields = named(data, one => personIn(workspace, one))
    return Object.fromEntries(SHARING.map(field => [field, fields[field] ?? undefined]))
  }
  const isLetInto = ({ team, project }: Data) => (!team && !project) || roleIn({ owner: SOMEBODY_ELSE, visibility: 'Team', team, project }) !== null

  const actorOf = (own: 'Owner' | 'Can edit') => ({ person, role: own, guest: isGuest, workspaceOwner: workspace, members })
  const mayMove = (here: Data, own: 'Owner' | 'Can edit') => documentSharing(here, { data: here, intervening: [] }, { draft: !here['draft'] }, actorOf(own)).status === 'write'

  async function isOpenIssue(id: unknown) {
    if (!id) return true
    const issue = typeof id === 'string' ? await readOne(tx, workspace, ISSUES_COLLECTION, id) : null
    const gate = issue && await gateIn(tx, reader, async () => membership)
    return !!gate && (await gate.filter([issue])).length > 0
  }

  function moveTime(sent: unknown, stored: unknown) {
    const [asked, kept] = [timeOf(sent), timeOf(stored)]
    if (asked === null) return kept
    const most = Math.max(now + AHEAD_MS, (kept ?? 0) + 1)
    return Math.max(kept ?? 0, Math.min(asked, most))
  }

  async function made(m: Mutation, data: Data): Promise<Ruled> {
    const asked = sharingOf(data)
    const owner = asked['owner'] ?? person
    const fields = owner === person ? validatedSharing({ ...asked, owner }, workspace) : null
    if (!fields || !isLetInto(asked)) return forbidden
    const others = fields.access?.filter(one => one.person !== person) ?? []
    if (others.some(one => one.person && !members.has(one.person))) return forbidden
    if (isGuest && (others.length || asked['team'] || asked['project'] || !CLOSED.includes(asked['visibility']))) return forbidden
    if (!await isOpenIssue(data['issue'])) return forbidden
    const { movedAt, ...rest } = data
    const time = mayMove({ ...asked, owner }, 'Owner') ? moveTime(movedAt, undefined) : null
    return { m: { ...m, data: { ...rest, ...(person !== workspace && { owner }), ...(time !== null && { movedAt: time }) } } as Mutation }
  }

  async function baseOf(m: Mutation, row: Revision, here: Data, fields: readonly string[], pending: readonly Revision[]) {
    if (m.baseRev === undefined) {
      const from = isData(m.from) ? m.from : null
      const start = from && sharingOf(from)
      return start && fields.every(field => field in from && same(start[field], here[field])) ? { data: here, intervening: [] } : null
    }
    const revision = ({ data, rev, deleted }: Revision) => ({ workspace, collection: 'documents', id: m.id, rev, deleted, data: data && sharingOf(data) })
    return sharingHistory(tx, { ...revision(row), workspaceOwner: workspace }, m.baseRev, pending.filter(one => one.rev >= m.baseRev! && one.rev < row.rev).map(revision))
  }

  async function changed(m: Mutation, data: Data, row: Revision, current: Data, own: 'Owner' | 'Can edit', pending: readonly Revision[]): Promise<Ruled> {
    const [here, asked] = [sharingOf(current), sharingOf(data)]
    if ('issue' in data && !same(data['issue'], current['issue']) && !await isOpenIssue(data['issue'])) return forbidden
    const rest = pick(data, field => !isKept(field))
    const written: Record<string, unknown> = {}
    const changes = SHARING.filter(field => field in data && !same(asked[field], here[field]))
    if (changes.length) {
      const base = await baseOf(m, row, here, changes, pending)
      const before = base && sharingOf(base.data)
      const sent = Object.fromEntries(SHARING.filter(field => field in data && !same(asked[field], (before ?? here)[field])).map(field => [field, asked[field]]))
      const intervening = base?.intervening?.map(({ owner, access }) => ({ owner: personIn(workspace, owner), access: named({ access }, one => personIn(workspace, one))['access'] })) ?? null
      const decision = documentSharing(here, before && { data: before, intervening }, sent, actorOf(own))
      if (decision.status === 'conflict') return { conflict: true }
      if (decision.status !== 'write') return forbidden
      const fields: Data = decision.fields
      const isMoved = !same(fields['team'], here['team']) || !same(fields['project'], here['project'])
      if (isMoved && !isLetInto(fields)) return forbidden
      const asStored = namesStoredOwner(current) || namesStoredOwner(data)
      const shown = asStored ? named(fields, one => (one === workspace ? STORED_OWNER : one)) : fields
      for (const field of SHARING) if (!same(fields[field], here[field])) written[field] = shown[field] ?? null
    }
    const time = 'movedAt' in data && mayMove(here, own) ? moveTime(data['movedAt'], current['movedAt']) : null
    if (time !== null && time !== current['movedAt']) written['movedAt'] = time
    const isPut = m.op === 'put'
    const { baseRev, from, ...bare } = m
    const isSharingOnly = !isPut && changes.length > 0 && Object.keys(rest).every(field => same(rest[field], current[field]))
    return { m: {
      ...bare,
      ...(baseRev !== undefined && !isSharingOnly && { baseRev }),
      ...(isData(from) && { from: pick(from, field => !isKept(field)) }),
      data: { ...rest, ...(isPut && pick(current, isKept)), ...written },
    } as Mutation }
  }

  const rule: Rule = async (m, { row, last, pending }) => {
    const data = isData(m.data) ? m.data : null
    if (!row) {
      if (m.op !== 'put' || m.baseRev || !data) return { refused: 'not_found' }
      return made(m, data)
    }
    const stored = row.deleted ? await last() : row.data
    const own = roleOf(stored)
    if (!stored || !own) return { refused: 'not_found' }
    if (row.deleted) {
      if (m.op !== 'put' || own !== 'Owner') return { refused: 'deleted' }
      if (data && !same(data['issue'], stored['issue']) && !await isOpenIssue(data['issue'])) return forbidden
      return { m: data ? { ...m, data: { ...pick(data, field => !isKept(field)), ...pick(stored, isKept) } } as Mutation : m }
    }
    if (own === 'Can view' || (m.op === 'delete' && own !== 'Owner')) return forbidden
    return m.op === 'delete' || !data ? { m } : changed(m, data, row, stored, own, pending)
  }

  async function documentRole(id: unknown) {
    if (typeof id !== 'string' || !id) return null
    const live = await readOne(tx, workspace, 'documents', id)
    return roleOf(live ? live.data : (await readLastData(tx, workspace, 'documents', [id])).get(id) ?? null)
  }

  const isMine = (data: Data | null) => !!data && personIn(workspace, data['user']) === person

  const follows: Rule = async (m, { row, last }) => {
    const before = !row ? null : row.deleted ? await last() : row.data
    const after = m.op === 'delete' ? null : isData(m.data) ? (m.op === 'patch' ? { ...before, ...m.data } : m.data) : null
    const living = row && !row.deleted ? before : null
    if (m.collection === DELETED) return (living && !isMine(living)) || (after && !isMine(after)) ? { refused: 'not_found' } : { m }
    for (const data of [living, after]) if (data && !EDITS.includes(await documentRole(data['doc']))) return { refused: 'not_found' }
    return { m }
  }

  return { roleOf, rule, follows }
}
