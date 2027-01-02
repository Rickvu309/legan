import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import type { SyncedValues, ValueRecord } from '../../../../shared/index.ts'
import type { AccountId, Db, Queryable, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { isMarked, isOwn, ownId, plainId, rowsSql, withOwn } from './own.ts'
import { canSharePersonRow, completesRead, markSharedPersonRow, personCollections, personSql, readsFor, type WhenRead } from './policy.ts'
import { LIMITS } from './limits.ts'
import { soleOwner } from './reading.ts'
import { PLACE_FIELDS } from './recordAccess.ts'
import { fieldsSql, gateIn } from './visible.ts'
import { ISSUES_COLLECTION, isOutside, leganMayRead } from './work.ts'
import type { Change, Origin, Reader, Snapshot, WorkspaceRecord } from './index.ts'

export type ChangesSince = { resync: false; seq: number; visibleSeq?: number; changes: Change[]; more: boolean } | { resync: true }

type RecordRow = { collection: string; id: string; data: Record<string, unknown> | null; rev: string; person?: string | null }
type ChangePageRow = {
  visible_seq: string
  max_seq: string
  seq: string | null
  collection: string | null
  id: string | null
  op: Change['op'] | null
  data: Record<string, unknown> | null
  rev: string | null
  origin: Origin | null
  mutation_id: string | null
  person: string | null
}

const latestSql = (visible: string) => `select coalesce(max(seq), 0) as seq from workspace_changes where account_id = $1${visible}`

export async function readLatestSeq(q: Queryable, accountId: AccountId, person?: AccountId): Promise<number> {
  const params: unknown[] = [accountId]
  const { rows } = await q.query<{ seq: string }>(latestSql(person ? rowsSql(params, person) : ''), params)
  return Number(rows[0]?.seq ?? 0)
}

const NAME_AGENTS = ['computers', 'agentAccounts', 'aiSources', 'agentSessions', 'agentRuns', 'workAttempts', 'issues', 'settings', 'storeValues']

export async function readAgentsNamed(q: Queryable, accountId: AccountId, person: AccountId): Promise<{ id: string; version: string | null }[]> {
  const { rows } = await q.query<{ id: string; version: string | null }>(
    `select distinct named.id, named.version from workspace_records r cross join lateral (
       select case when r.collection = 'settings' then r.data when r.collection = 'storeValues' and r.id = 'computer' then r.data -> 'value' end as data
     ) as setting cross join lateral (
       select r.data ->> 'agent' as id, null as version
       union all
       select setting.data ->> 'agent', null
       union all
       select item ->> 'id', case when item ->> 'problem' = 'missing' then null else item ->> 'version' end from jsonb_array_elements(case when jsonb_typeof(r.data -> 'agents') = 'array' then r.data -> 'agents' else '[]' end) as item
       union all
       select r.data -> 'build' ->> 'agent', null where r.collection = 'issues'
       union all
       select r.data -> 'target' ->> 'agent', null where r.collection = 'workAttempts'
       union all
       select r.data -> 'value' -> 'runWith' ->> 'agent', null where r.collection = 'storeValues' and r.id = 'workView'
       union all
       select agent, null from unnest(array['models', 'order', 'enabled', 'agents']) as field cross join lateral jsonb_object_keys(case when jsonb_typeof(setting.data -> field) = 'object' then setting.data -> field else '{}' end) as agent
       union all
       select route -> 'agent' #>> '{}', null from jsonb_each(case when jsonb_typeof(setting.data -> 'routes') = 'object' then setting.data -> 'routes' else '{}' end) as routes(kind, route)
     ) as named
     where r.account_id = $1 and r.collection = any($4::text[]) and not r.deleted and ${personSql(2, 3, 'r')} and named.id is not null`,
    [accountId, personCollections, person, NAME_AGENTS],
  )
  return rows
}

export async function readSnapshot(db: Db, accountId: AccountId, person?: AccountId): Promise<Snapshot> {
  return db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const snapshot = await snapshotIn(tx, accountId, person)
    return { ...snapshot, records: snapshot.records.map(plainId) }
  })
}

async function liveRecords(tx: Tx, accountId: AccountId, person?: AccountId, includeShared = false) {
  const params: unknown[] = [accountId]
  const { rows } = await tx.query<RecordRow>(
    `select collection, id, data, rev, person from workspace_records where account_id = $1 and not deleted${rowsSql(params, person, includeShared)} order by collection, id`,
    params,
  )
  return rows.map(row => toRecord(row))
}

async function snapshotIn(tx: Tx, accountId: AccountId, person?: AccountId, includeShared = false): Promise<Snapshot> {
  const params: unknown[] = [accountId, ISSUES_COLLECTION]
  const latest = latestSql(person ? rowsSql(params, person, includeShared) : '')
  const { rows } = await tx.query<{ seq: string; key: string | null; last: string }>(
    `select head.seq, numbers.* from (${latest}) head left join (
       select substring(id from '^(.+)-[0-9]+$') as key, max(substring(id from '-([0-9]+)$')::bigint) as last
       from workspace_records where account_id = $1 and collection = $2 and id ~ '^.+-[0-9]{1,15}$' group by 1
     ) numbers on true`,
    params,
  )
  return {
    seq: Number(rows[0]!.seq),
    records: await liveRecords(tx, accountId, person, includeShared),
    numbers: Object.fromEntries(rows.flatMap(row => row.key === null ? [] : [[row.key, Number(row.last)]])),
  }
}

export async function readChanges(...asked: Parameters<typeof storedChanges>): Promise<ChangesSince> {
  const page = await storedChanges(...asked)
  return page.resync ? page : { ...page, changes: page.changes.map(plainId) }
}

async function storedChanges(db: Queryable, accountId: AccountId, after: number, limit: number, person?: AccountId, visibleSeq = false, includeShared = false): Promise<ChangesSince> {
  if (!Number.isSafeInteger(after) || after < 0) return { resync: true }
  const params: unknown[] = [accountId, after, limit + 1]
  const visible = rowsSql(params, person, includeShared)
  const { rows } = await db.query<ChangePageRow>(
    `with latest as (
       select coalesce(max(seq), 0) as max_seq
       from workspace_changes
       where account_id = $1
     ),
     page as (
       select seq, collection, id, op, data, rev, origin, mutation_id, person
       from workspace_changes
       where account_id = $1 and seq > $2${visible}
       order by seq
       limit $3
     )
     select latest.max_seq, page.seq, page.collection, page.id, page.op, page.rev, page.origin, page.mutation_id, page.person,
            case when page.collection = 'workOrders' and page.data ? 'githubIssue'
              then coalesce((select r.data from workspace_records r where r.account_id = $1 and r.collection = page.collection and r.id = page.id and r.rev = page.rev and not r.deleted), page.data)
              else page.data end as data,
            ${visibleSeq ? `(${latestSql(visible)})` : 'latest.max_seq'} as visible_seq
     from latest
     left join page on true
     order by page.seq`,
    params,
  )
  const maxSeq = Number(rows[0]?.max_seq ?? 0)
  if (after > maxSeq) return { resync: true }
  const changeRows = rows.filter((row): row is ChangePageRow & { seq: string; collection: string; id: string; op: Change['op']; rev: string; origin: Origin; mutation_id: string } => row.seq !== null)
  const more = changeRows.length > limit
  const changes = changeRows.slice(0, limit).map(
    (row): Change => markSharedPersonRow({
      seq: Number(row.seq),
      collection: row.collection,
      id: row.id,
      op: row.op,
      data: row.data,
      rev: Number(row.rev),
      deleted: row.op === 'delete',
      origin: row.origin,
      mutationId: row.mutation_id,
    }, row.person),
  )
  const seq = more ? changes.at(-1)?.seq ?? after : maxSeq
  return { resync: false, seq, changes, more, ...(visibleSeq && { visibleSeq: Number(rows[0]?.visible_seq ?? 0) }) }
}

const toRecord = <C extends string>(row: RecordRow): WorkspaceRecord<C> => markSharedPersonRow({ collection: row.collection, id: row.id, data: row.data, rev: Number(row.rev), deleted: false } as WorkspaceRecord<C>, row.person)

type Gate = NonNullable<Awaited<ReturnType<typeof gateIn>>>
type SyncView = { tx: Tx; reader: Reader; gate: Gate }

async function checkedRows(gate: Gate, { person }: Reader, rows: WorkspaceRecord[], current = false) {
  const filtered = current ? await gate.filterCurrent(rows) : await gate.filter(rows.map(record =>
    record.deleted && record.collection === 'projects' ? { ...record, data: {} } : record))
  const visible = new Map(filtered.map(({ ordinal, record }) => [ordinal, record]))
  const result: { ordinal: number; record: WorkspaceRecord }[] = []
  for (const [ordinal, row] of rows.entries()) {
    const isPersonal = personCollections.includes(row.collection) && !completesRead(row, gate.whenRead)
    if (row.collection === 'inbox' && !isOwn(row, person) && gate.membership.role !== 'Owner') continue
    const record = isPersonal || isOwn(row, person, 'read') ? row : visible.get(ordinal)
    if (record) result.push({ ordinal, record: row.deleted ? { ...record, data: null } : record })
  }
  return result
}

async function completed<T extends WorkspaceRecord>(gate: Gate, rows: T[]): Promise<T[]> {
  const asked = rows.filter(row => completesRead(row, gate.whenRead))
  if (!asked.length) return rows
  const told = new Map((await gate.filter(asked)).map(({ ordinal, record }) => [asked[ordinal], record]))
  return rows.flatMap(row => {
    if (!completesRead(row, gate.whenRead)) return [row]
    const record = told.get(row)
    return record ? [{ ...row, data: row.deleted ? null : record.data }] : []
  })
}

const needsBinding = (row: WorkspaceRecord) => row.collection === 'documentVersions' || readsFor(row.collection) === 'sources'
const bindingKey = (row: WorkspaceRecord) => JSON.stringify([row.collection, row.id])

async function checkedChanges({ tx, gate, reader }: SyncView, records: WorkspaceRecord[]) {
  const allowed = await checkedRows(gate, reader, records)
  const needed = new Map<string, WorkspaceRecord>()
  for (const { record } of allowed) {
    if (!record.deleted && needsBinding(record)) needed.set(bindingKey(record), record)
  }
  const current = new Set<string>()
  if (needed.size) {
    const keys = [...needed.values()]
    const { rows } = await tx.query<RecordRow>(
      `select r.collection, r.id, r.rev, r.data from workspace_records r
       join unnest($2::text[], $3::text[]) as wanted(collection, id) using (collection, id)
       where r.account_id = $1 and not r.deleted`,
      [reader.workspace, keys.map(row => row.collection), keys.map(row => row.id)],
    )
    for (const { record } of await gate.filter(rows.map(row => toRecord(row)))) current.add(bindingKey(record))
  }
  return allowed.filter(({ record }) => {
    if (needsBinding(record)) return !record.deleted && current.has(bindingKey(record))
    return record.collection !== 'documents' || !record.deleted
  })
}

const scanSize = 128

async function snapshotFor({ tx, reader, gate }: SyncView): Promise<Snapshot> {
  const includeShared = gate.whenRead.has('computers')
  if (soleOwner(gate.membership)) {
    const { seq, records, numbers } = await snapshotIn(tx, reader.workspace, reader.person, includeShared)
    return { seq, records: (await completed(gate, records)).map(plainId), numbers }
  }
  const seq = await readLatestSeq(tx, reader.workspace)
  const records = await liveRecords(tx, reader.workspace, reader.person, includeShared)
  const visible = (await checkedRows(gate, reader, records, true)).map(item => plainId(item.record))
  const numbers: Record<string, number> = Object.create(null)
  for (const row of visible) {
    if (row.collection !== ISSUES_COLLECTION) continue
    const match = /^(.+)-([0-9]{1,15})$/.exec(row.id)
    if (match) numbers[match[1]!] = Math.max(numbers[match[1]!] ?? 0, Number(match[2]))
  }
  return { seq, records: visible, numbers: gate.numbers(numbers, records) }
}

async function changesFor(view: SyncView, after: number, limit: number, visibleSeq = false): Promise<ChangesSince> {
  if (!Number.isSafeInteger(limit) || limit < 1) return { resync: true }
  const { tx, reader, gate } = view
  const size = Math.min(limit, LIMITS.changesPerRead)
  const includeShared = gate.whenRead.has('computers')
  if (soleOwner(gate.membership)) {
    const page = await storedChanges(tx, reader.workspace, after, size, reader.person, visibleSeq, includeShared)
    return page.resync ? page : { ...page, changes: (await completed(gate, page.changes)).map(plainId) }
  }
  let cursor = after
  const changes: Change[] = []
  for (;;) {
    const page = await storedChanges(tx, reader.workspace, cursor, scanSize, reader.person, false, includeShared)
    if (page.resync) return page
    for (const { ordinal, record } of await checkedChanges(view, page.changes)) {
      changes.push(plainId({ ...page.changes[ordinal]!, data: record.data }))
      if (changes.length > size) break
    }
    const more = changes.length > size
    if (more || !page.more) {
      const seq = more ? changes[size - 1]!.seq : page.seq
      return { resync: false, seq, changes: changes.slice(0, size), more }
    }
    cursor = page.seq
  }
}

const processKey = randomBytes(32)
const tokenLength = 91

function cursors(secret: string | undefined, { workspace, person }: Reader, { role, sole, rightsRevision }: Gate['membership']) {
  const key = secret ? createHmac('sha256', secret).update('legan.workspace.cursor.v1').digest() : processKey
  const scope = createHash('sha256').update(JSON.stringify([workspace, person, role, sole, rightsRevision])).digest()
  return {
    seal(position: number) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const seq = Buffer.alloc(8)
      seq.writeBigUInt64BE(BigInt(position))
      return Buffer.concat([iv, cipher.update(scope), cipher.update(seq), cipher.final(), cipher.getAuthTag()]).toString('base64url')
    },
    open(value: unknown) {
      if (typeof value !== 'string' || value.length !== tokenLength) return null
      const bytes = Buffer.from(value, 'base64url')
      if (bytes.toString('base64url') !== value) return null
      try {
        const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
        cipher.setAuthTag(bytes.subarray(-16))
        const plain = Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()])
        return plain.subarray(0, 32).equals(scope) ? Number(plain.readBigUInt64BE(32)) : null
      } catch {
        return null
      }
    },
  }
}

export function syncRead(db: Db, identity: Membership, reader: Reader, sourcesIn?: Parameters<typeof gateIn>[3], whenRead?: Parameters<typeof gateIn>[4], secret?: string) {
  const read = <T>(load: (view: SyncView) => Promise<T>) => db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const gate = await gateIn(tx, reader, identity.membershipIn, sourcesIn, whenRead)
    return gate ? load({ tx, reader, gate }) : null
  })
  return {
    async snapshot() {
      return read(async view => {
        const { membership } = view.gate
        const { seq, ...value } = await snapshotFor(view)
        return { membership, value, continuation: cursors(secret, reader, membership).seal(seq) }
      })
    },
    async changes(start: string | null, limit: number) {
      const result = await read(async view => {
        const cursor = cursors(secret, reader, view.gate.membership)
        const position = start === 'fresh' ? 0 : cursor.open(start)
        if (position === null) return null
        const page = await changesFor(view, position, limit)
        if (page.resync) return null
        const { seq, ...visible } = page
        return { ...visible, continuation: cursor.seal(seq) }
      })
      return result ?? { resync: true as const }
    },
    async page(unchanged?: (seq: number, tx: Tx) => Promise<boolean>) {
      return read(async view => {
        const { membership } = view.gate
        if (soleOwner(membership)) {
          if (unchanged && await unchanged(await readLatestSeq(view.tx, reader.workspace, reader.person), view.tx)) return { unchanged: true as const }
          return { unchanged: false as const, body: await snapshotFor(view) }
        }
        const body = await snapshotFor(view)
        return { unchanged: false as const, body: { ...body, isShared: true as const, seq: cursors(secret, reader, membership).seal(body.seq) } }
      })
    },
    async invalidNumber(value: string) {
      if (value.length === tokenLength || reader.workspace !== reader.person) return false
      const member = await db.tx(tx => identity.membershipIn(tx, reader))
      return !!member && soleOwner(member)
    },
    async stream(start: string | number, visibleSeq: boolean) {
      const result = await read(async view => {
        const { membership } = view.gate
        if (soleOwner(membership)) return typeof start === 'number' ? changesFor(view, start, LIMITS.changesPerRead, visibleSeq) : null
        const cursor = cursors(secret, reader, membership)
        const position = cursor.open(start)
        if (position === null) return null
        const page = await changesFor(view, position, LIMITS.changesPerRead)
        if (page.resync) return null
        return { ...page, seq: cursor.seal(page.seq), changes: page.changes.map(change => ({ ...change, seq: cursor.seal(change.seq) })) }
      })
      return result ?? { resync: true as const }
    },
  }
}

export async function readOne<C extends string>(q: Queryable, accountId: AccountId, collection: C, id: string): Promise<WorkspaceRecord<C> | null> {
  const { rows } = await q.query<RecordRow>(
    'select collection, id, data, rev from workspace_records where account_id = $1 and collection = $2 and id = $3 and not deleted',
    [accountId, collection, id],
  )
  return rows[0] ? toRecord<C>(rows[0]) : null
}

export async function readList<C extends string>(q: Queryable, accountId: AccountId, collection: C, { ids, fields, issue, testCases, person, includeShared }: { ids?: readonly string[]; fields?: readonly string[]; issue?: string; testCases?: readonly string[]; person?: AccountId; includeShared?: boolean } = {}, due?: { by: string; closed: ReadonlySet<string | undefined> }): Promise<WorkspaceRecord<C>[]> {
  if (issue !== undefined && (!issue.isWellFormed() || issue.includes('\0'))) return []
  const cases = testCases?.filter(id => id.isWellFormed() && !id.includes('\0'))
  if (cases && !cases.length) return []
  const params: unknown[] = [accountId, collection]
  const data = fields ? `(select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(data) where key = any($${params.push(fields)}::text[]))` : 'data'
  const asked = ids && person ? withOwn(ids, person) : ids
  const chosen = due
    ? `and (id = any($${params.push(asked)}::text[]) or ((data ->> 'dueDate') collate "C" <= $${params.push(due.by)} and coalesce(data ->> 'status', '') <> all($${params.push([...due.closed])}::text[])))`
    : asked ? `and id = any($${params.push(asked)}::text[])` : ''
  const linked = issue === undefined ? '' : ` and data ->> 'issue' = $${params.push(issue)} collate "C" and jsonb_typeof(data -> 'issue') = 'string'`
  const tested = cases === undefined ? '' : ` and (data ->> 'case') collate "C" = any($${params.push(cases)}::text[]) and jsonb_typeof(data -> 'case') = 'string'`
  const own = rowsSql(params, person, includeShared)
  const { rows } = await q.query<RecordRow>(
    `select collection, id, ${data} as data, rev, person from workspace_records where account_id = $1 and collection = $2 ${chosen}${linked}${tested}${own} and not deleted order by id`,
    params,
  )
  return rows.map(row => toRecord<C>(row))
}

type Selection = Omit<NonNullable<Parameters<typeof readList>[3]>, 'includeShared'> & { tx?: Queryable }

export function isTransaction(q: Queryable): q is Tx {
  return 'afterCommit' in q && typeof q.afterCommit === 'function'
}

type Membership = Pick<IdentityHandle, 'membershipIn'>
type Completing = ReadonlyMap<string, WhenRead>
type Filter = (rows: WorkspaceRecord[]) => Promise<WorkspaceRecord[]>

async function readAs<T>(db: Db, identity: Membership, reader: Reader, collection: string, tx: Queryable | undefined, whenRead: Completing | undefined, load: (current: Tx, filter?: Filter) => Promise<T[]>): Promise<T[]> {
  const read = async (current: Tx) => {
    const membership = await identity.membershipIn(current, reader)
    if (!membership) return []
    const isAlone = soleOwner(membership)
    const completes = whenRead?.has(collection)
    if (isAlone && !completes) return load(current)
    if (tx && !isAlone) {
      const { rows } = await current.query<{ transaction_isolation: string }>('show transaction_isolation')
      const isolation = rows[0]?.transaction_isolation
      if (isolation !== 'repeatable read' && isolation !== 'serializable') throw new Error('Shared workspace reads require repeatable read or serializable isolation.')
    }
    if (personCollections.includes(collection) && !completes) return load(current)
    return load(current, async rows => {
      const gate = await gateIn(current, reader, async () => membership, undefined, whenRead)
      return gate ? (await checkedRows(gate, reader, rows)).map(item => item.record) : []
    })
  }
  if (tx) {
    if (!isTransaction(tx)) throw new Error('Reader queries require a transaction.')
    return read(tx)
  }
  return db.tx(async current => {
    await current.query('set transaction isolation level repeatable read, read only')
    return read(current)
  })
}

function selectFields(rows: WorkspaceRecord[], fields: readonly string[]) {
  const selected = new Set(fields)
  return rows.map(row => ({
    ...row,
    data: Object.fromEntries(Object.entries(row.data ?? {}).filter(([name]) => selected.has(name))),
  }))
}

export function readFor<C extends string>(db: Db, identity: Membership, reader: Reader, collection: C, { tx, fields, ...selection }: Selection, whenRead?: Completing): Promise<WorkspaceRecord<C>[]> {
  return readAs(db, identity, reader, collection, tx, whenRead, async (current, filter) => {
    if (!filter) return readList(current, reader.workspace, collection, { ...selection, fields, person: reader.person })
    const records = await readList<string>(current, reader.workspace, collection, { ...selection, person: reader.person, includeShared: canSharePersonRow(collection) })
    const visible = (await filter(records)).map(plainId)
    return (fields ? selectFields(visible, fields) : visible) as WorkspaceRecord<C>[]
  })
}

export function idsFor(db: Db, identity: Membership, reader: Reader, tx: Queryable | undefined, target: string | readonly string[]): Promise<string[]> {
  return readAs(db, identity, reader, typeof target === 'string' ? target : ISSUES_COLLECTION, tx, undefined, async (current, filter) => {
    if (!filter) return typeof target === 'string'
      ? readIds(current, reader.workspace, target, reader.person)
      : readKnown(current, reader.workspace, target)
    const every = typeof target === 'string'
    if (!every && !target.length) return []
    const params: unknown[] = every ? [reader.workspace, target, PLACE_FIELDS] : [reader.workspace, ISSUES_COLLECTION, PLACE_FIELDS, target]
    const { rows } = await current.query<RecordRow>(
      `select collection, id, rev, ${fieldsSql(3)} as data from workspace_records where account_id = $1 and not deleted
       and ${every ? 'collection = $2' : "collection in ($2, 'documents') and id = any($4::text[])"}${rowsSql(params, reader.person)}`,
      params,
    )
    const visible = await filter(rows.map(row => toRecord(row)))
    const ids = new Set(visible.map(row => plainId(row).id))
    if (!every && target.includes(UNKNOWN_ORIGIN)) ids.add(UNKNOWN_ORIGIN)
    return [...ids]
  })
}

export function pastFor(db: Db, identity: Membership, reader: Reader, collection: string, id: string, fields: readonly string[], options: { tx?: Tx; upTo?: number | null; lastOnly?: boolean }, whenRead?: Completing) {
  return readAs(db, identity, reader, collection, options.tx, whenRead, async (current, filter) => {
    if (isMarked(id)) return []
    if (!filter || collection === 'documents') {
      if (filter && !(await filter([{ collection, id, rev: 0, data: null, deleted: false }])).length) return []
      return readPast(current, reader.workspace, collection, id, fields, { ...options, person: reader.person })
    }
    const params: unknown[] = [reader.workspace, collection, [id, ownId(id, reader.person)], options.upTo ?? null]
    const { rows } = await current.query<RecordRow>(
      `select collection, id, rev, data, person from workspace_changes
       where account_id = $1 and collection = $2 and id = any($3::text[]) and data is not null
       and ($4::bigint is null or rev <= $4)${rowsSql(params, reader.person, canSharePersonRow(collection))} order by ${options.lastOnly ? 'id <> ($3::text[])[1] desc, seq desc limit 1' : 'seq'}`,
      params,
    )
    const visible = await filter(rows.map(row => toRecord(row)))
    return selectFields(visible, fields).map(row => row.data)
  })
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

export async function readLastChanges(q: Queryable, accountId: AccountId, collection: string, ids: readonly string[]): Promise<ReadonlyMap<string, { at: Date; seq: number }>> {
  if (!ids.length) return new Map()
  const { rows } = await q.query<{ id: string; at: Date; seq: string }>(
    `select asked.id, last.created_at as at, last.seq from unnest($2::text[]) as asked(id)
     cross join lateral (
       select created_at, seq from workspace_changes where account_id = $1 and collection = '${collection}' and id = asked.id order by seq desc limit 1
     ) as last`,
    [accountId, ids],
  )
  return new Map(rows.map(({ id, at, seq }) => [id, { at, seq: Number(seq) }]))
}

export const UNKNOWN_ORIGIN = 'unknown'

async function hadPrivateIssue(q: Queryable, accountId: AccountId): Promise<boolean> {
  const { rowCount } = await q.query("select 1 from workspace_changes where account_id = $1 and collection = 'issues' and coalesce(data ->> 'importedPrivate', 'false') <> 'false' limit 1", [accountId])
  return !!rowCount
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
  const mayBePrivate = !onlyKnown && asked.includes(UNKNOWN_ORIGIN) && (await hadPrivateIssue(q, accountId))
  return new Set((onlyGone ? gone : asked).filter(id => (id === UNKNOWN_ORIGIN ? mayBePrivate : isClosed(id))))
}

type MadeAgain = { id: string; seq: number; at: Date; last: Record<string, unknown> | null }

export async function readMadeAgain(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<MadeAgain[]> {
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
  return rows.map(row => ({ ...row, seq: Number(row.seq) }))
}

const readGivenAgain = async (q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<MadeAgain[]> =>
  (await readMadeAgain(q, accountId, ids)).filter(({ last }) => !last || !leganMayRead(last))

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

export async function readPast(q: Queryable, accountId: AccountId, collection: string, id: string, fields: readonly string[], { upTo = null, lastOnly = false, person }: { upTo?: number | null; lastOnly?: boolean; person?: AccountId } = {}): Promise<Readonly<Record<string, unknown>>[]> {
  const params: unknown[] = [accountId, collection, id, fields, upTo]
  const { rows } = await q.query<{ data: Record<string, unknown> }>(
    `select (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(data) where key = any($4::text[])) as data
     from workspace_changes where account_id = $1 and collection = $2 and id = $3 and data is not null and ($5::bigint is null or rev <= $5)${person ? rowsSql(params, person) : ''} order by seq${lastOnly ? ' desc limit 1' : ''}`,
    params,
  )
  return rows.map(({ data }) => data)
}

export async function readChangedByOthers(q: Queryable, accountId: AccountId, origin: string, collection: string, id: string, fields: readonly string[]): Promise<ReadonlySet<string>> {
  const { rows } = await q.query<{ key: string }>(
    `select distinct key from (
       select c.origin, field.key, field.value, lag(field.value) over (partition by field.key order by c.seq) as before
       from workspace_changes c cross join lateral jsonb_each(c.data) field
       where c.account_id = $1 and c.collection = $2 and c.id = $3 and c.data is not null and field.key = any($4)) written
     where origin <> $5 and before <> value`,
    [accountId, collection, id, fields, origin],
  )
  return new Set(rows.map(row => row.key))
}

const PAGE = 200

export async function readTrueSince(q: Queryable, accountId: AccountId, collection: string, id: string, path: readonly string[], since: number | null): Promise<{ rev: number; now: boolean; from: number } | null> {
  const { rows: [record] } = await q.query<{ rev: string; now: boolean }>(
    `select rev, not deleted and coalesce(data #> $4::text[] = 'true'::jsonb, false) as now from workspace_records where account_id = $1 and collection = $2 and id = $3`,
    [accountId, collection, id, path],
  )
  if (!record) return null
  const { now } = record, rev = Number(record.rev)
  if (!now || since === null || since >= rev) return { rev, now, from: rev }
  if (since === rev - 1 && Number.isSafeInteger(rev)) return { rev, now, from: since }
  const { rows: [walked] } = await q.query<{ held: string }>(
    `with recursive walk as (
       select 9223372036854775807::bigint as first, $6::bigint + 1 as held, false as broken
       union all
       select page.first, walk.held - coalesce(page.other - 1, page.changes), page.other is not null from walk cross join lateral (
         select min(seq) as first, count(*) filter (where own) as changes,
           min(nth) filter (where case when own then rev <> walk.held - nth or data #> $4::text[] is distinct from 'true'::jsonb else false end) as other
         from (
           select *, count(*) filter (where own) over (order by seq desc) as nth from (
             select seq, rev, data, collection = $2 and id = $3 and rev > $5 and rev <= $6 as own
             from workspace_changes where account_id = $1 and seq < walk.first order by seq desc limit ${PAGE}
           ) as latest
         ) as counted
       ) as page
       where not walk.broken and walk.held > $5::bigint + 1 and page.first is not null
     )
     select min(held) as held from walk`,
    [accountId, collection, id, path, since, rev],
  )
  return { rev, now, from: Number(walked!.held) - 1 }
}

export async function readKnown(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return []
  const { rows } = await q.query<{ id: string }>(
    `select distinct id from workspace_records where account_id = $1 and collection in ($2, 'documents') and id = any($3::text[])`,
    [accountId, ISSUES_COLLECTION, ids],
  )
  return [...rows.map(({ id }) => id), ...ids.filter(id => id === UNKNOWN_ORIGIN).slice(0, 1)]
}

async function readHolders(q: Queryable, accountId: AccountId, documentIds: readonly string[]): Promise<Link[]> {
  if (!documentIds.length) return []
  const { rows } = await q.query<{ id: string; issue: string }>(
    `select issue.last ->> 'document' as id, issue.id as issue from (
       select r.id, case when r.deleted then (select c.data from workspace_changes c where c.account_id = $1 and c.collection = $2 and c.id = r.id and c.data is not null order by c.seq desc limit 1) else r.data end as last
       from workspace_records r where r.account_id = $1 and r.collection = $2
     ) as issue where issue.last ->> 'document' = any($3::text[])`,
    [accountId, ISSUES_COLLECTION, documentIds],
  )
  return rows
}

async function readBehind(q: Queryable, accountId: AccountId, ids: readonly string[], deletions?: Map<string, boolean>): Promise<Map<string, string[]>> {
  const { rows } = await q.query<{ id: string; deleted: boolean; issue: unknown; project: unknown; copiedFor: unknown }>(
    `select id, deleted, data -> 'issue' as issue, data -> 'project' as project, data -> 'copiedFor' as "copiedFor"
     from workspace_records where account_id = $1 and collection = 'documents' and id = any($2::text[])`,
    [accountId, ids],
  )
  const missing = rows.filter(row => row.deleted).map(row => row.id)
  if (deletions) for (const row of rows) deletions.set(row.id, row.deleted)
  const last = await readLastData(q, accountId, 'documents', missing)
  const documents = rows.map(row => ({ id: row.id, ...(last.get(row.id) ?? row) }) as { id: string; issue?: unknown; project?: unknown; copiedFor?: unknown })
  const held = Map.groupBy(await readHolders(q, accountId, documents.filter(({ issue, project }) => !issue && !project).map(({ id }) => id)), ({ id }) => id)
  return new Map(documents.map(({ id, issue, copiedFor }) => [id, [issue, ...(Array.isArray(copiedFor) ? copiedFor : []), ...(held.get(id) ?? []).map(holder => holder.issue)].filter((one): one is string => typeof one === 'string' && one !== '')]))
}

async function readAllBehind(q: Queryable, accountId: AccountId, ids: readonly string[], deletions?: Map<string, boolean>): Promise<{ behind: Map<string, string[]>; links: Link[]; old: ReadonlySet<Link> }> {
  const behind = new Map<string, string[]>()
  const seen = new Set<string>()
  for (let next = [...new Set(ids)]; next.length; next = [...new Set([...behind.values()].flat())].filter(id => !seen.has(id))) {
    for (const id of next) seen.add(id)
    for (const [id, about] of await readBehind(q, accountId, next, deletions)) behind.set(id, about)
  }
  const links = [...behind].flatMap(([id, about]) => about.filter(one => !behind.has(one)).map(issue => ({ id, issue })))
  return { behind, links, old: await readOldLinks(q, accountId, 'documents', links) }
}

export async function readOrigins(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return []
  const { behind, old } = await readAllBehind(q, accountId, ids)
  return [...new Set([...ids, ...[...behind.values()].flat(), ...(old.size ? [UNKNOWN_ORIGIN] : [])])]
}

export async function readClosedDocuments(q: Queryable, accountId: AccountId, ids: readonly string[], deletions?: Map<string, boolean>): Promise<ReadonlyMap<string, string[]>> {
  const { behind, links, old } = await readAllBehind(q, accountId, ids, deletions)
  const closed = await readClosedIssues(q, accountId, links.map(({ issue }) => issue))
  const shut = new Map([...Map.groupBy(links.filter(link => closed.has(link.issue) || old.has(link)), ({ id }) => id)].map(([id, about]) => [id, about.map(({ issue }) => issue)]))
  for (let grew = true; grew;) {
    grew = false
    for (const [id, about] of behind) {
      if (shut.has(id) || !about.some(one => shut.has(one))) continue
      shut.set(id, about.filter(one => shut.has(one)))
      grew = true
    }
  }
  return new Map(ids.flatMap(id => (shut.has(id) ? [[id, shut.get(id) ?? []]] : [])))
}

export type RefOptions = { includeDeletedDocuments?: boolean | 'ifAllDeleted' }
export type Ref = { id: string; at: Date }

export async function readClosedRefs<R extends Ref>(q: Queryable, accountId: AccountId, refs: readonly R[], { includeDeletedDocuments = false }: RefOptions = {}): Promise<(R & { gone: boolean; again: boolean })[]> {
  const ids = [...new Set(refs.map(({ id }) => id))]
  if (!ids.length) return []
  const mayBePrivate = ids.includes(UNKNOWN_ORIGIN) && (await hadPrivateIssue(q, accountId))
  const deletions = includeDeletedDocuments ? new Map<string, boolean>() : undefined
  const [issues, gone, documents, again] = [
    await readClosedIssues(q, accountId, ids, { onlyKnown: true }),
    await readClosedIssues(q, accountId, ids, { onlyKnown: true, onlyGone: true }),
    await readClosedDocuments(q, accountId, ids, deletions),
    await readGivenAgain(q, accountId, ids),
  ]
  const lastAgain = new Map<string, number>()
  for (const { id, at } of again) lastAgain.set(id, Math.max(at.getTime(), lastAgain.get(id) ?? -Infinity))
  const countDeleted = includeDeletedDocuments === true || (includeDeletedDocuments === 'ifAllDeleted' && !ids.some(id => deletions?.get(id) === false))
  return refs.flatMap(ref => {
    const isOld = ref.at.getTime() < (lastAgain.get(ref.id) ?? -Infinity)
    const deleted = countDeleted && deletions?.get(ref.id) === true
    return isOld || deleted || (ref.id === UNKNOWN_ORIGIN && mayBePrivate) || issues.has(ref.id) || documents.has(ref.id) ? [{ ...ref, gone: isOld || deleted || gone.has(ref.id), again: isOld }] : []
  })
}

export async function readIds(q: Queryable, accountId: AccountId, collection: string, person?: AccountId): Promise<string[]> {
  const params: unknown[] = [accountId, collection]
  const replicas = person && collection === 'computers'
  const { rows } = await q.query<{ id: string }>(
    `select id from workspace_records where account_id = $1 and collection = $2${rowsSql(params, person)}
     ${replicas ? 'and (position(chr(31) in id) = 0 or not deleted)' : ''}`, params,
  )
  return rows.map(row => replicas ? plainId({ ...row, collection }).id : row.id)
}

export async function countVersions(q: Queryable, accountId: AccountId, collection: string, upTo: number): Promise<number> {
  const { rows: [counted] } = await q.query<{ count: number }>('select count(*)::int as count from (select from workspace_changes where account_id = $1 and collection = $2 limit $3) as versions', [accountId, collection, upTo])
  return counted?.count ?? 0
}

export type ValueRow<K extends keyof SyncedValues> = { id: K; data: ValueRecord<K> | null; rev: number }

export async function readValue<K extends keyof SyncedValues>(q: Queryable, accountId: AccountId, key: K, storedId: string = key): Promise<ValueRow<K> | null> {
  const record = await readOne(q, accountId, 'storeValues', storedId)
  return record ? { id: key, data: record.data as ValueRecord<K> | null, rev: record.rev } : null
}

export async function readAtTake(q: Queryable, accountId: AccountId, ids: readonly string[]) {
  const web = new Map<string, unknown>()
  const deletedIssues = new Set<string>()
  const deletedDocuments = new Set<string>()
  const inspect = new Set<string>()
  const parents = new Map<string, string[]>()
  if (ids.length) {
    const { rows } = await q.query<{ id: string; collection: string; deleted: boolean; importedPrivate: unknown; project: unknown; web: unknown; issue: string | null; copied: unknown; holder: string | null; reused: boolean }>(
      `with wanted as (
         select id, collection, deleted, data, case when collection = 'issues' then
           case when deleted then (select data ->> 'document' from workspace_changes where account_id = $1 and collection = 'issues' and id = r.id and data is not null order by seq desc limit 1)
           else data ->> 'document' end end as holder
         from workspace_records r where account_id = $1 and collection in ('issues', 'documents')
           and (id = any($2) or (collection = 'issues' and (deleted or data ->> 'document' = any($2))))
       )
       select r.id, r.collection, r.deleted, r.data -> 'importedPrivate' as "importedPrivate", r.data -> 'project' as project,
         r.data -> 'web' as web, r.data ->> 'issue' as issue, r.data -> 'copiedFor' as copied, r.holder,
         r.collection = 'issues' and exists (select from workspace_changes where account_id = $1 and collection = 'issues' and id = r.id and data is null) as reused
       from wanted r where r.id = any($2) or r.holder = any($2)`,
      [accountId, ids],
    )
    const known = new Set(rows.map(row => row.id))
    const requested = new Set(ids)
    for (const row of rows) {
      if (row.collection !== 'documents') continue
      if (row.deleted) deletedDocuments.add(row.id)
      const about = [row.issue, ...(Array.isArray(row.copied) ? row.copied : [])].filter((id): id is string => typeof id === 'string' && !!id)
      if (about.some(id => !requested.has(id) || !known.has(id))) inspect.add(row.id)
      parents.set(row.id, about)
    }
    const held = new Set(rows.filter(row => row.collection === 'documents' && !row.issue && !row.project).map(row => row.id))
    for (const row of rows) {
      if (row.collection !== 'issues') continue
      if (row.deleted) deletedIssues.add(row.id)
      if (row.holder && held.has(row.holder)) parents.get(row.holder)?.push(row.id)
      if (row.deleted || row.reused || !leganMayRead(row)) {
        if (requested.has(row.id)) inspect.add(row.id)
        if (row.holder && held.has(row.holder)) inspect.add(row.holder)
      }
      if (!row.deleted && leganMayRead(row) && row.web) web.set(row.id, row.web)
    }
    if (requested.has(UNKNOWN_ORIGIN)) inspect.add(UNKNOWN_ORIGIN)
  }
  return { web, deletedIssues, deletedDocuments, inspect, parents }
}

export async function readAnyOutside(q: Queryable, accountId: AccountId, ids: readonly string[]): Promise<boolean> {
  if (!ids.length) return false
  const { rows } = await q.query<{ data: Record<string, unknown> }>(
    `select jsonb_build_object('outside', data -> 'outside', 'source', data -> 'source') as data from workspace_records
     where account_id = $1 and not deleted and data ?| array['outside', 'source'] and (
       (collection = any('{issues,documents,projects}') and id = any($2))
       or (collection = 'documents' and id in (select data ->> 'document' from workspace_records where account_id = $1 and collection = 'issues' and id = any($2) and not deleted)))`,
    [accountId, ids],
  )
  return rows.some(row => isOutside(row.data))
}

export type ProposalSource = { origin: Exclude<Origin, 'browser'>; mutation: string; activity: string; versions: string }

export async function readProposalVersions(q: Queryable, accountId: AccountId, issues: readonly string[], source: ProposalSource) {
  if (!issues.length) return []
  const { rows } = await q.query<{ document: string; n: number; live: boolean }>(
    `select v.data ->> 'document' as document, (v.data ->> 'n')::int as n, d.id is not null as live
     from workspace_changes i
     join workspace_changes a on a.account_id = i.account_id and a.mutation_id = left(i.mutation_id, -length(i.id)) || 'activity'
       and a.collection = 'activity' and a.origin = $3 and a.data ->> 'issue' = i.id and starts_with(a.id, $4)
     join workspace_records v on v.account_id = i.account_id and v.collection = $5
       and v.id = split_part(substr(a.id, length($4) + 1), ':', 1) and not v.deleted
     left join workspace_records d on d.account_id = i.account_id and d.collection = 'documents' and d.id = v.data ->> 'document' and not d.deleted
     where i.account_id = $1 and i.collection = 'issues' and i.id = any($2) and i.origin = $3 and starts_with(i.mutation_id, $6)`,
    [accountId, issues, source.origin, source.activity, source.versions, source.mutation],
  )
  return rows
}
