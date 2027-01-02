import { isDeepStrictEqual } from 'node:util'
import { cut, newId, whole, type AccountId, type Clock, type Db, type Queryable, type Tx } from '../../platform/index.ts'
import type { Mutation, MutationResult, Origin, Outcome, Policy, RefusalReason, WorkspaceRecord } from './index.ts'
import type { PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import type { Rule } from './documentWrites.ts'
import { fingerprint } from './fingerprint.ts'
import { writtenBy } from './forPage.ts'
import { checkBatch, refused } from './grammar.ts'
import { ownId, ownSettings, plainId, sharedSettings } from './own.ts'
import { canSharePersonRow, personCollections } from './policy.ts'
import { withIssueTimes } from './issueTimes.ts'
import { LIMITS, recordTooLarge } from './limits.ts'
import { asksForMembers, PEOPLE_COLLECTION, readLeft, readWithout, withMembers } from './members.ts'
import { readLastData, readOne, readPast } from './read.ts'
import { repeatOf } from './replay.ts'
import { AGENT_WORDS, signatureOf, signed, signedIn, wroteWords, type Agent } from './agent/signing.ts'
import { advanceRights, noteRights, renamedTeams, type Rights, type Touched } from './rights.ts'
import { ISSUES_COLLECTION, SETTINGS_RECORD, leganMayRead } from './work.ts'

export const CHANNEL = 'workspace_changes'

const RECORD_ID = /^(?!\s)\P{Cc}{1,128}$/u
const COLLECTION = /^[a-z][A-Za-z0-9_]{0,63}$/

type Row = { person: AccountId | null; data: Record<string, unknown> | null; rev: string; deleted: boolean }
type Data = Record<string, unknown>

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

export const isRecordId = (id: unknown): id is string => typeof id === 'string' && RECORD_ID.test(id) && id.isWellFormed()

export const isTooDeep = (m: Mutation): boolean => [m.data, m.from].some(isNestedTooDeep)

function isNestedTooDeep(value: unknown): boolean {
  let level = [value]
  for (let depth = 0; level.length; depth++) {
    if (depth >= LIMITS.recordLevels) return true
    level = level.flatMap(one => (typeof one === 'object' && one !== null ? Object.values(one).filter(inner => typeof inner === 'object' && inner !== null) : []))
  }
  return false
}

const withWholeText = (m: Mutation): Mutation => (isTooDeep(m) ? m : { ...m, ...(m.data && { data: whole(m.data) }), ...(m.from && { from: whole(m.from) }) })

const toRecord = (collection: string, id: string, row: Row): WorkspaceRecord => ({
  collection,
  id,
  data: row.data,
  rev: Number(row.rev),
  deleted: row.deleted,
})

const SETTLED_BY_RULE: ReadonlySet<string> = new Set(['projects files'])

const sameValue = (a: unknown, b: unknown) => isDeepStrictEqual(a ?? null, b ?? null)

const changedKeys = (current: Data | null, next: Data) => Object.keys(next).filter(key => !isDeepStrictEqual(current?.[key], next[key]))

export const fittedTitle = <T>(title: T, stored?: unknown): T | string => (typeof title === 'string' && title.length > LIMITS.titleChars && title !== stored ? cut(title, LIMITS.titleChars) : title)

function madeOverIn(m: Mutation): [string, (value: unknown) => boolean][] {
  const { from = {}, fromLong = {} } = m
  return [
    ...Object.keys(from).map((field): [string, (value: unknown) => boolean] => [field, value => sameValue(value, from[field])]),
    ...Object.keys(fromLong).map((field): [string, (value: unknown) => boolean] => [field, value => typeof value === 'string' && fingerprint(value) === fromLong[field]]),
  ]
}

function withKeptStarts(m: Mutation, stored: Data | null): Mutation {
  if (!isData(m.data) || !stored) return m
  const starts = { ...m, from: isData(m.from) ? m.from : {}, fromLong: isData(m.fromLong) ? m.fromLong : {} } as Mutation
  const data = { ...m.data }
  for (const [field, madeOver] of madeOverIn(starts)) {
    if (SETTLED_BY_RULE.has(`${m.collection} ${field}`) || !(field in stored) || !(m.op === 'put' || field in data)) continue
    if (madeOver(data[field])) data[field] = stored[field]
  }
  return { ...m, data } as Mutation
}

function isLeftUnchanged(sent: unknown, settled: unknown, stored: Data | null, next: Data | null): boolean {
  if (!isData(sent) || !isData(settled) || !isDeepStrictEqual(stored, next)) return false
  const fields = Object.keys(sent)
  return !fields.length || fields.some(field => !isDeepStrictEqual(sent[field], settled[field]))
}

function keepItemMarks(items: readonly unknown[], remembered: readonly unknown[], marks: NonNullable<Policy['marks']>): readonly unknown[] | null {
  let kept = items
  for (const [mark, isSet] of Object.entries(marks)) {
    const marked = new Set<unknown>(remembered.flatMap(item => (isData(item) && item['id'] !== undefined && isSet(item) ? [item['id']] : [])))
    const isMarked = (item: unknown): item is Data => isData(item) && marked.has(item['id'])
    kept = kept.map(item => (isMarked(item) && item[mark] === undefined ? { ...item, [mark]: true } : item))
    if (kept.some(item => isMarked(item) && item[mark] !== true)) return null
  }
  return kept
}

function decide(m: Mutation, origin: Origin, row: Row | null, rules: Policy | undefined, now: Date, erased: Data | null, takingOut: boolean, author: Author, shared?: ReturnType<typeof sharedSettings>): { outcome: Outcome } | { data: Data | null } {
  const { agent } = author
  const rev = row ? Number(row.rev) : 0
  const live = row !== null && !row.deleted
  const current = live ? row.data : null
  const record = () => (row ? toRecord(m.collection, m.id, row) : null)

  if (origin === 'browser' && (rules?.serverOwned || (rules?.serverCreated && (m.op === 'delete' || (m.op === 'put' && !live))))) return { outcome: refused('server_owned') }
  if (m.baseRev !== undefined && m.baseRev !== rev) return { outcome: { status: 'conflict', record: record() } }
  if (m.op === 'delete') {
    if (!row) return { outcome: refused('not_found') }
    if (!live) return { outcome: refused('deleted') }
    return { data: null }
  }
  if (!isData(m.data)) return { outcome: refused('invalid_mutation') }
  if (m.op === 'patch' && !row) return { outcome: refused('not_found') }
  if (m.op === 'patch' && !live) return { outcome: refused('deleted') }

  const browser = origin === 'browser'
  const marks = rules?.marks ?? {}
  const serverOwned = [...(rules?.serverOwnedFields ?? []), ...Object.keys(marks)]
  const remembered = current ?? erased
  const known = current ?? (erased && Object.fromEntries(Object.entries(erased).filter(([key]) => key in marks || rules?.undeletedFields?.includes(key))))
  const next: Data = m.op === 'patch' ? { ...current, ...m.data } : { ...m.data }
  if (browser && m.op === 'put') {
    for (const field of [...serverOwned, ...(live ? [] : rules?.undeletedFields ?? [])]) if (known && field in known && (!(field in m.data) || (field === AGENT_WORDS && String(m.data[field]) < String(known[field])))) next[field] = known[field]
  }
  if (browser && remembered) for (const [field, isSet] of Object.entries(marks)) if (next[field] === undefined && isSet(remembered)) next[field] = true
  const titleField = rules?.titleField
  const fitted = (field: string, value: unknown) => (field === titleField ? fittedTitle(value, remembered?.[field]) : value)
  if (live) for (const [field, madeOver] of madeOverIn(m)) {
    if (madeOver(next[field])) {
      if (current && field in current) next[field] = current[field]
    } else if (!madeOver(current?.[field]) && !sameValue(current?.[field], fitted(field, next[field]))) return { outcome: { status: 'conflict', record: record() } }
  }
  if (browser && remembered) for (const [list, itemMarks] of Object.entries(rules?.listMarks ?? {})) {
    const [items, before] = [next[list], remembered[list]]
    if (items === before || !Array.isArray(items) || !Array.isArray(before)) continue
    const kept = keepItemMarks(items, before, itemMarks)
    if (!kept) return { outcome: refused('server_owned') }
    next[list] = kept
  }
  if (titleField && titleField in next) next[titleField] = fitted(titleField, next[titleField])
  const changed = changedKeys(current, next)
  if (browser && changedKeys(known, next).some(key => serverOwned.includes(key) && !(key in marks && next[key] === true))) return { outcome: refused('server_owned') }
  const strict = rules?.strictFields ?? []
  if (browser && live && m.baseRev === undefined && changed.some(key => strict.includes(key))) {
    return { outcome: { status: 'conflict', record: record() } }
  }
  if (browser && !live) for (const field of rules?.stampedFields ?? []) next[field] = now.toISOString()
  if (browser && rules?.derived) for (const [field, value] of Object.entries(rules.derived(next, remembered, author))) {
    if (!serverOwned.includes(field)) throw new Error(`The policy of ${m.collection} derives ${field}, which the server does not own.`)
    next[field] = value
  }
  const line = browser && rules?.signs ? signed(next, remembered, rules.signs, agent) : next
  const written = line && browser && rules?.signsIn ? signedIn(rules.signsIn.list, line, remembered, rules.signsIn.text, agent) : line
  if (!written) return { outcome: refused('server_owned') }
  if (agent && rules?.words && wroteWords(rules.words(written), remembered && rules.words(remembered))) Object.assign(written, { outside: true }, written['web'] ? { web: null } : null, serverOwned.includes(AGENT_WORDS) ? { [AGENT_WORDS]: now.toISOString() } : null)
  const data = shared ? ownSettings(written, shared) : written
  const roleCopy = origin === 'server:workspace' && m.collection === PEOPLE_COLLECTION && m.op === 'patch' &&
    Object.keys(m.data).length === 1 && (m.data['role'] === 'Admin' || m.data['role'] === 'Member')
  if (!takingOut && !roleCopy && recordTooLarge(data, current)) return { outcome: refused('too_large') }
  return { data }
}

type RememberedRow = {
  mutation_id: string
  status: Outcome['status']
  reason: RefusalReason | null
  seq: string | null
  collection: string
  id: string
  data: Data | null
  rev: string | null
  op: string | null
  changed: string | null
}

type By = { keyOf: (mutationId: string) => string; rule: Rule; afterMembers?: Rule; own?: { person: AccountId; idOf: (m: Mutation) => string | null } }

type Author = Parameters<NonNullable<Policy['derived']>>[2]

const authorOf = (workspace: AccountId, by: By | undefined, agent: Agent | undefined): Author => ({ workspace, person: by?.own?.person ?? workspace, ...(agent && { agent: signatureOf(agent) }) })

type PendingMutationRow = {
  mutationId: string
  collection: string
  id: string
  status: Outcome['status']
  reason: RefusalReason | null
  seq: number | null
}

type PendingChange = {
  person: AccountId | null
  collection: string
  id: string
  op: Mutation['op']
  data: string | null
  rev: number
  mutationId: string
  appliedResult: Extract<MutationResult, { status: 'applied' }>
  mutationRow: PendingMutationRow
  duplicates: Array<Extract<Outcome, { status: 'applied' }>>
}

type BatchEntry =
  | { kind: 'applied'; pending: PendingChange }
  | { kind: 'conflict'; collection: string; id: string }
  | { kind: 'unchanged'; collection: string; id: string }
  | { kind: 'refused'; outcome: Outcome }

const CLOSED_TO_AGENTS: ReadonlySet<string> = new Set(['initiatives', 'teams', 'templates', 'documentGuidelines'])

const recordKey = (collection: string, id: string) => `${collection}\0${id}`
const SETTINGS_KEY = recordKey(SETTINGS_RECORD.collection, SETTINGS_RECORD.id)

function validate(m: Mutation): RefusalReason | null {
  if (m.op !== 'put' && m.op !== 'patch' && m.op !== 'delete') return 'invalid_mutation'
  if (m.baseRev !== undefined && !(Number.isSafeInteger(m.baseRev) && m.baseRev >= 0)) return 'invalid_mutation'
  if (typeof m.collection !== 'string' || !COLLECTION.test(m.collection)) return 'invalid_collection'
  if (!isRecordId(m.id)) return 'invalid_id'
  if (isTooDeep(m)) return 'too_deep'
  return null
}

async function rememberedIn(tx: Tx, accountId: AccountId, ids: readonly string[]): Promise<Map<string, RememberedRow>> {
  const { rows } = await tx.query<RememberedRow>(
    `select m.mutation_id, m.status, m.reason, m.seq, m.collection, m.id, c.data, c.rev, c.op, c.id as changed
     from workspace_mutations m
     left join workspace_changes c on c.seq = m.seq
     where m.account_id = $1 and m.mutation_id = any($2::text[])`,
    [accountId, ids],
  )
  return new Map(rows.map(row => [row.mutation_id, row]))
}

const keyedBy = (m: Mutation, by: By | undefined): Mutation => (by ? { ...m, mutationId: by.keyOf(m.mutationId) } : m)

const keptTarget = ({ collection, id, changed }: RememberedRow): Parameters<typeof repeatOf>[0] => ({ collection, id, changed: changed === null ? null : { collection, id: changed } })

function serverOwnedRepeat(rules: ReadonlyMap<string, Policy>, m: Mutation, stored: RememberedRow): boolean {
  return !!(rules.get(stored.collection)?.serverOwned || rules.get(m.collection)?.serverOwned)
}

function firstOf(row: RememberedRow): Outcome | null {
  if (row.status === 'refused') return refused(row.reason as RefusalReason)
  if (row.status === 'conflict' || row.seq === null) return null
  return { status: 'applied', seq: Number(row.seq), record: { collection: row.collection, id: row.changed ?? row.id, data: row.data, rev: Number(row.rev), deleted: row.op === 'delete' } }
}

const toRemember = (m: Mutation, outcome: Outcome, own = false): PendingMutationRow => ({
  mutationId: m.mutationId,
  collection: whole(String(m.collection)).slice(0, 64),
  id: whole(String(own ? plainId(m).id : m.id)).slice(0, 128),
  status: outcome.status,
  reason: outcome.status === 'refused' ? outcome.reason : null,
  seq: outcome.status === 'applied' ? outcome.seq : null,
})

async function remember(tx: Tx, accountId: AccountId, rows: readonly PendingMutationRow[], now: Date): Promise<void> {
  await tx.query(
    `insert into workspace_mutations (account_id, mutation_id, collection, id, status, reason, seq, created_at)
     select $1, u.mutation_id, u.collection, u.id, u.status, u.reason, u.seq, $8
     from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::bigint[]) as u(mutation_id, collection, id, status, reason, seq)
     on conflict (account_id, mutation_id) do nothing`,
    [accountId, rows.map(m => m.mutationId), rows.map(m => m.collection), rows.map(m => m.id), rows.map(m => m.status), rows.map(m => m.reason), rows.map(m => m.seq), now],
  )
}

const locked = new WeakMap<Queryable, Set<AccountId>>()

export const accountsLocked = (tx: Tx): AccountId[] => [...locked.get(tx) ?? []]

export async function lockAccount(q: Queryable, accountId: AccountId) {
  locked.set(q, (locked.get(q) ?? new Set()).add(accountId))
  await q.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [accountId])
}

const without = (data: unknown, fields: readonly string[]) => (isData(data) ? Object.fromEntries(Object.entries(data).filter(([key]) => !fields.includes(key))) : data)

type WrittenRecord = { id: string; before: Data | null; after: Data | null }

type WrittenBatch = Map<string, { rule: Pick<Policy, 'written' | 'removed'>; records: Map<string, WrittenRecord> }>

type Deleted = { issues: Map<string, { data: Data; isPrivate: boolean }>; people: Set<string>; written?: WrittenBatch }

function noteDeleted(gone: Deleted['issues'], id: string, before: Data | null, data: Data | null): void {
  const earlier = gone.get(id)
  if (before && !data) gone.set(id, { data: before, isPrivate: !!earlier?.isPrivate || !leganMayRead(before) })
  else if (!before && data && earlier && sameValue(without(data, ['outside']), without(earlier.data, ['outside']))) gone.delete(id)
}

async function madeAgain(tx: Tx, accountId: AccountId, m: Mutation, policy: Policy | undefined): Promise<{ m: Mutation; erased: Data | null }> {
  if (!policy?.marks && !policy?.listMarks && !policy?.undeleted && !policy?.titleField && !policy?.signs) return { m, erased: null }
  const last = (await readLastData(tx, accountId, m.collection, [m.id])).get(m.id) ?? null
  if (!policy.undeleted) return { m, erased: last }
  return { m: { ...m, data: without(m.data, policy.undeletedFields ?? []) as Data }, erased: { ...last, ...await policy.undeleted(tx, accountId, m.id, last ?? {}) } }
}

export async function markInPlace(tx: Tx, accountId: AccountId, collection: string, ids: readonly string[]): Promise<void> {
  await lockAccount(tx, accountId)
  const { rows } = await tx.query<{ id: string }>(
    `select id from workspace_records where account_id = $1 and collection = $2 and id = any($3) and (deleted or data -> 'outside' is distinct from 'true'::jsonb)`,
    [accountId, collection, ids],
  )
  if (!rows.length) return
  for (const table of ['workspace_records', 'workspace_changes']) {
    await tx.query(
      `update ${table} set data = data || '{"outside": true}'::jsonb
       where account_id = $1 and collection = $2 and id = any($3) and data is not null and data -> 'outside' is distinct from 'true'::jsonb`,
      [accountId, collection, rows.map(row => row.id)],
    )
  }
}

export async function unmarkInPlace(tx: Tx, accountId: AccountId, collection: string, clean: () => Promise<readonly string[]>): Promise<void> {
  await lockAccount(tx, accountId)
  const ids = await clean()
  if (!ids.length) return
  for (const table of ['workspace_records', 'workspace_changes']) {
    await tx.query(
      `update ${table} set data = data - 'outside' where account_id = $1 and collection = $2 and id = any($3) and data -> 'outside' = 'true'::jsonb and data ->> $4::text is null`,
      [accountId, collection, ids, AGENT_WORDS],
    )
  }
}

async function refreshSettings(tx: Tx, accountId: AccountId, shared: ReturnType<typeof sharedSettings>, now: Date) {
  const { rows } = await tx.query<{ id: string; data: Data }>(
    `select id, data from workspace_records where account_id = $1 and collection = $2
     and id = $3 || chr(31) || person and not deleted order by id for update`,
    [accountId, SETTINGS_RECORD.collection, SETTINGS_RECORD.id],
  )
  if (!rows.length) return
  await tx.query(
    `with updated as (
       update workspace_records r set data = u.data, rev = r.rev + 1
       from unnest($3::text[], $4::jsonb[], $5::text[]) u(id, data, mutation_id)
       where r.account_id = $1 and r.collection = $2 and r.id = u.id
       returning r.*, u.mutation_id
     )
     insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at, person)
     select account_id, collection, id, 'put', data, rev, 'server:workspace', mutation_id, $6, person from updated order by id`,
    [accountId, SETTINGS_RECORD.collection, rows.map(row => row.id), rows.map(row => JSON.stringify(ownSettings(row.data, shared))), rows.map(() => `workspace:${newId('mut')}`), now],
  )
}

export async function applyBatch(
  tx: Tx,
  clock: Clock,
  rules: ReadonlyMap<string, Policy>,
  rights: Rights,
  accountId: AccountId,
  origin: Origin,
  sent: readonly Mutation[],
  writer: string | null,
  gone: Deleted = { issues: new Map(), people: new Set() },
  purpose?: 'takeOut',
  by?: By,
  page?: PageAgents,
  agent?: Agent,
): Promise<MutationResult[]> {
  checkBatch(origin, sent, rules, writer)
  const author = authorOf(accountId, by, agent)
  const own = new Set<Mutation>()
  const invalidOf = new Map<Mutation, RefusalReason | null>()
  const mutations = sent.map(one => {
    const asked = keyedBy(withWholeText(one), by)
    const invalid = validate(asked)
    const id = invalid ? null : by?.own?.idOf(asked) ?? null
    const m = id === null ? asked : { ...asked, id }
    if (id !== null) own.add(m)
    invalidOf.set(m, invalid)
    return m
  })
  await lockAccount(tx, accountId)
  if (mutations.length === 0) return []

  const uniqueMutationIds = [...new Set(mutations.map(m => m.mutationId))]
  const existing = await rememberedIn(tx, accountId, uniqueMutationIds)

  const recordKeys = new Map<string, { collection: string; id: string }>()
  for (const m of mutations) {
    const prev = existing.get(m.mutationId)
    if (prev && !personCollections.includes(m.collection)) {
      const { collection, id } = own.has(m) ? m : prev
      if (firstOf(prev) === null) recordKeys.set(recordKey(collection, id), { collection, id })
      continue
    }
    if (!invalidOf.get(m)) recordKeys.set(recordKey(m.collection, m.id), { collection: m.collection, id: m.id })
  }

  const personalId = by?.own && ownId(SETTINGS_RECORD.id, by.own.person)
  const personalSettings = (m: Mutation) => m.collection === SETTINGS_RECORD.collection && m.id === personalId && own.has(m)
  if (mutations.some(personalSettings) || (origin === 'browser' && mutations.some(m => rules.get(m.collection)?.openWhile))) recordKeys.set(SETTINGS_KEY, SETTINGS_RECORD)

  const recordMap = new Map<string, Row>()
  if (recordKeys.size > 0) {
    const pairs = [...recordKeys.values()]
    const fetched = await tx.query<Row & { collection: string; id: string }>(
      `select r.collection, r.id, r.data, r.rev, r.deleted, r.person
       from workspace_records r
       join unnest($2::text[], $3::text[]) as k(collection, id)
         on r.collection = k.collection and r.id = k.id
       where r.account_id = $1
       for update`,
      [accountId, pairs.map(p => p.collection), pairs.map(p => p.id)],
    )
    for (const row of fetched.rows) {
      recordMap.set(recordKey(row.collection, row.id), row)
    }
  }

  const shared = () => sharedSettings(recordMap.get(SETTINGS_KEY)?.data)
  const before = recordMap.get(SETTINGS_KEY)?.data
  const inBatch = new Map<string, BatchEntry>()
  const storedDeleted = new Map<string, Promise<boolean>>()
  const targets = new Map<string, Parameters<typeof repeatOf>[0]>()
  const storedPasts = new Map<string, ReturnType<typeof readPast>>()
  const dirtyRecords = new Map<string, { person: AccountId | null; collection: string; id: string; data: string | null; rev: number; deleted: boolean }>()
  const pendingChanges: PendingChange[] = []
  const touched: Touched = new Map()
  const pendingMutations: PendingMutationRow[] = []
  const results: MutationResult[] = []

  const currentConflict = (collection: string, id: string): Outcome => {
    const row = recordMap.get(recordKey(collection, id))
    return { status: 'conflict', record: row ? toRecord(collection, id, row) : null }
  }

  const currentUnchanged = (collection: string, id: string): Outcome => {
    const row = recordMap.get(recordKey(collection, id))
    return row ? { status: 'applied', seq: 0, record: toRecord(collection, id, row) } : refused('not_found')
  }

  for (const m of mutations) {
    const fromDb = existing.get(m.mutationId)
    const fromBatch = inBatch.get(m.mutationId)
    const prior = fromDb ?? (fromBatch?.kind === 'applied' ? fromBatch.pending : null)
    const personal = personCollections.includes(m.collection)
    const heldRecord = personal && recordMap.get(recordKey(m.collection, m.id))
    const sharing = canSharePersonRow(m.collection)
    const owner = heldRecord ? heldRecord.person ?? (sharing ? null : accountId) : null
    const person = personal ? (m.op === 'delete' ? owner : m.person ?? null) : own.has(m) ? by!.own!.person : null
    const different = prior && (prior.collection !== m.collection || prior.id !== m.id)
    if (origin !== 'browser' && personal && (different || (m.op !== 'delete' && !person && !(sharing && m.person === null)) || (owner && m.person && owner !== m.person))) {
      results.push({ mutationId: m.mutationId, ...refused('server_owned') })
      continue
    }
    if (by) {
      const kept = fromDb ? keptTarget(fromDb) : targets.get(m.mutationId)
      if (kept && repeatOf(kept, own.has(m) && !kept.changed ? plainId(m) : m) === 'another target') {
        results.push({ mutationId: m.mutationId, ...refused('invalid_mutation') })
        continue
      }
      targets.set(m.mutationId, kept ?? { collection: m.collection, id: m.id, changed: { collection: m.collection, id: m.id } })
    }
    if (fromDb) {
      if (origin === 'browser' && serverOwnedRepeat(rules, m, fromDb)) {
        results.push({ mutationId: m.mutationId, ...refused('server_owned') })
        continue
      }
      const current = fromDb.status === 'applied' ? currentUnchanged : currentConflict
      const { collection, id } = own.has(m) ? m : fromDb
      const first = firstOf(fromDb) ?? current(collection, id)
      results.push({ mutationId: m.mutationId, status: 'duplicate', first })
      continue
    }

    if (fromBatch) {
      if (origin === 'browser' && rules.get(m.collection)?.serverOwned) {
        results.push({ mutationId: m.mutationId, ...refused('server_owned') })
      } else if (fromBatch.kind === 'applied') {
        const dupFirst: Extract<Outcome, { status: 'applied' }> = { status: 'applied', seq: 0, record: fromBatch.pending.appliedResult.record }
        fromBatch.pending.duplicates.push(dupFirst)
        results.push({ mutationId: m.mutationId, status: 'duplicate', first: dupFirst })
      } else if (fromBatch.kind === 'conflict') {
        results.push({ mutationId: m.mutationId, status: 'duplicate', first: currentConflict(fromBatch.collection, fromBatch.id) })
      } else if (fromBatch.kind === 'unchanged') {
        results.push({ mutationId: m.mutationId, status: 'duplicate', first: currentUnchanged(fromBatch.collection, fromBatch.id) })
      } else {
        results.push({ mutationId: m.mutationId, status: 'duplicate', first: fromBatch.outcome })
      }
      continue
    }

    const invalid = invalidOf.get(m)
    if (invalid) {
      const outcome = refused(invalid)
      inBatch.set(m.mutationId, { kind: 'refused', outcome })
      pendingMutations.push(toRemember(m, outcome, own.has(m)))
      results.push({ mutationId: m.mutationId, ...outcome })
      continue
    }

    const key = recordKey(m.collection, m.id)
    const current = recordMap.get(key) ?? null
    const policy = rules.get(m.collection)
    const closed = origin === 'browser' && policy?.openWhile && !policy.openWhile(recordMap.get(SETTINGS_KEY)?.data?.['value'])
    const earlier = () => pendingChanges.flatMap(({ collection, id, appliedResult: { record } }) => (collection === m.collection && id === m.id && record.data ? [record.data] : []))
    const past = async (fields: readonly string[]) => {
      const asked = `${key}\0${fields.join('\0')}`
      const stored = storedPasts.get(asked) ?? readPast(tx, accountId, m.collection, m.id, fields)
      storedPasts.set(asked, stored)
      return [...await stored, ...earlier()]
    }
    const lastData = async () => earlier().at(-1) ?? (await readLastData(tx, accountId, m.collection, [m.id])).get(m.id) ?? null
    const known = (): Parameters<Rule>[1] => ({
      row: current && { data: current.data, rev: Number(current.rev), deleted: current.deleted },
      last: lastData,
      pending: pendingChanges.flatMap(({ appliedResult: { record } }) => (record.collection === m.collection && record.id === m.id ? [record] : [])),
    })
    const ruled = by ? await by.rule(withKeptStarts(m, current?.deleted ? null : current?.data ?? null), known()) : { m }
    const asked = 'm' in ruled ? ruled.m : m
    const again = origin === 'browser' && m.op === 'put' && current?.deleted && !closed ? await madeAgain(tx, accountId, asked, policy) : { m: asked, erased: null }
    const listed = origin === 'browser' && !closed && asksForMembers(again.m) ? await withMembers(again.m, {
      workspace: accountId,
      isLive: !!current && !current.deleted,
      stored: async () => (current?.deleted ? lastData() : current?.data ?? null),
      past: async () => (current ? past(['members']) : []),
      left: async people => {
        const left = await readLeft(tx, accountId, people)
        return people.filter(id => recordMap.get(recordKey(PEOPLE_COLLECTION, id))?.deleted ?? left.has(id))
      },
    }) : { m: again.m, staysOut: false }
    const settled = by?.afterMembers && 'm' in ruled && !closed ? await by.afterMembers(listed.m, known()) : 'm' in ruled ? { m: listed.m } : ruled
    const turnedAway = 'refused' in settled ? { outcome: refused(settled.refused) } : 'conflict' in settled ? { outcome: currentConflict(m.collection, m.id) } : null
    const asWritten = 'm' in settled ? settled.m : listed.m
    const kept = page ? writtenBy(page, asWritten, current?.deleted ? again.erased : current?.data ?? null) : asWritten
    const decided = turnedAway ?? (closed ? { outcome: refused('switched_off') } : decide(kept, origin, current, policy, clock.now(), again.erased, purpose === 'takeOut', author, personalSettings(m) ? shared() : undefined))
    let decision: ReturnType<typeof decide> = listed.staysOut && m.op === 'patch' && !('outcome' in decided) ? { outcome: refused('taken_out') } : decided
    if (origin === 'browser' && policy?.refuses && 'data' in decision && decision.data) {
      const refusal = await policy.refuses(tx, { workspace: accountId, person: by?.own?.person ?? accountId }, m.id, current?.deleted ? null : current?.data ?? null, decision.data, new Set(kept.baseRev === undefined ? madeOverIn(kept).map(([field]) => field) : Object.keys(decision.data)))
      if (refusal) decision = { outcome: refused(refusal.reason, refusal.text) }
    }
    if (agent && CLOSED_TO_AGENTS.has(m.collection) && !('outcome' in decision)) decision = { outcome: refused('forbidden') }
    if ('outcome' in decision) {
      const outcome = decision.outcome
      if (outcome.status === 'conflict') inBatch.set(m.mutationId, { kind: 'conflict', collection: m.collection, id: m.id })
      else inBatch.set(m.mutationId, { kind: 'refused', outcome })
      pendingMutations.push(toRemember(m, outcome, own.has(m)))
      results.push({ mutationId: m.mutationId, ...outcome })
      continue
    }

    const deleted = m.op === 'delete'
    const rev = Number(current?.rev ?? 0) + 1
    const rewritten = decision.data && policy?.rewrite ? await policy.rewrite({
      origin,
      id: m.id,
      before: current?.deleted ? await lastData() : current?.data ?? null,
      next: decision.data,
      read: async (collection, id) => {
        const row = recordMap.get(recordKey(collection, id)) ?? await readOne(tx, accountId, collection, id)
        return row && !row.deleted ? row.data : null
      },
      past,
    }) : decision.data
    const data = rewritten && m.collection === ISSUES_COLLECTION
      ? await withIssueTimes(current?.deleted ? await lastData() : current?.data ?? null, rewritten, clock.now().toISOString(), {
        lastFinished: async () => (await past(['finishedAt'])).findLast(one => one['finishedAt'])?.['finishedAt'],
        isDeleted: async (collection, id) => {
          if (mutations.slice(mutations.indexOf(m) + 1).some(later => later.op === 'delete' && later.collection === collection && later.id === id)) return true
          const itsKey = recordKey(collection, id)
          const row = recordMap.get(itsKey)
          if (row) return row.deleted
          const stored = storedDeleted.get(itsKey) ?? tx.query<{ deleted: boolean }>('select deleted from workspace_records where account_id = $1 and collection = $2 and id = $3', [accountId, collection, id]).then(({ rows }) => !!rows[0]?.deleted)
          storedDeleted.set(itsKey, stored)
          return stored
        },
      })
      : rewritten
    if (by && current && !current.deleted && isLeftUnchanged(m.data, 'm' in settled && settled.m.data, current.data, data)) {
      const outcome = currentUnchanged(m.collection, m.id)
      inBatch.set(m.mutationId, { kind: 'unchanged', collection: m.collection, id: m.id })
      pendingMutations.push({ ...toRemember(m, outcome, own.has(m)), seq: null })
      results.push({ mutationId: m.mutationId, ...outcome })
      continue
    }
    if (m.collection === ISSUES_COLLECTION) noteDeleted(gone.issues, m.id, current?.deleted ? null : current?.data ?? null, data)
    if (m.collection === PEOPLE_COLLECTION) gone.people[data ? 'delete' : 'add'](m.id)
    const serialized = data === null ? null : JSON.stringify(data)
    noteRights(accountId, touched, key, m.collection, m.id, current, data)
    recordMap.set(key, { person, data, rev: String(rev), deleted })
    dirtyRecords.set(key, { person, collection: m.collection, id: m.id, data: serialized, rev, deleted })
    const appliedResult: Extract<MutationResult, { status: 'applied' }> = {
      mutationId: m.mutationId,
      status: 'applied',
      seq: 0,
      record: { collection: m.collection, id: m.id, data, rev, deleted },
    }
    const mutationRow: PendingMutationRow = {
      mutationId: m.mutationId,
      collection: String(m.collection).slice(0, 64),
      id: (own.has(m) ? plainId(m) : m).id.slice(0, 128),
      status: 'applied',
      reason: null,
      seq: null,
    }
    const pending: PendingChange = {
      person,
      collection: m.collection,
      id: m.id,
      op: m.op,
      data: data && policy?.history ? JSON.stringify(policy.history(data)) : serialized,
      rev,
      mutationId: m.mutationId,
      appliedResult,
      mutationRow,
      duplicates: [],
    }
    if ((origin === 'browser' && (policy?.written || policy?.removed)) || (policy?.removed && (policy.serverCreated || m.collection === 'projects'))) {
      const written = gone.written ??= new Map()
      let collection = written.get(m.collection)
      if (!collection) {
        collection = { rule: policy, records: new Map() }
        written.set(m.collection, collection)
      }
      const previousWrite = collection.records.get(m.id)
      if (previousWrite) previousWrite.after = data
      else collection.records.set(m.id, { id: m.id, before: current?.deleted ? null : current?.data ?? null, after: data })
    }
    pendingChanges.push(pending)
    pendingMutations.push(mutationRow)
    inBatch.set(m.mutationId, { kind: 'applied', pending })
    results.push(appliedResult)
  }

  const now = clock.now()
  if (dirtyRecords.size > 0) {
    const list = [...dirtyRecords.values()]
    await tx.query(
      `insert into workspace_records (account_id, collection, id, data, rev, deleted, person)
       select $1, u.collection, u.id, u.data, u.rev, u.deleted, u.person
       from unnest($2::text[], $3::text[], $4::jsonb[], $5::bigint[], $6::boolean[], $7::text[]) as u(collection, id, data, rev, deleted, person)
       on conflict (account_id, collection, id) do update
         set data = excluded.data, rev = excluded.rev, deleted = excluded.deleted, person = excluded.person`,
      [accountId, list.map(r => r.collection), list.map(r => r.id), list.map(r => r.data), list.map(r => r.rev), list.map(r => r.deleted), list.map(r => r.person)],
    )
  }
  if (pendingChanges.length > 0) {
    const insertedChanges = await tx.query<{ seq: string }>(
      `insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at, person)
       select $1, u.collection, u.id, u.op, u.data, u.rev, $8, u.mutation_id, $9, u.person
       from unnest($2::text[], $3::text[], $4::text[], $5::jsonb[], $6::bigint[], $7::text[], $10::text[]) with ordinality as u(collection, id, op, data, rev, mutation_id, person, ord)
       order by u.ord
       returning seq`,
      [
        accountId,
        pendingChanges.map(c => c.collection),
        pendingChanges.map(c => c.id),
        pendingChanges.map(c => c.op),
        pendingChanges.map(c => c.data),
        pendingChanges.map(c => c.rev),
        pendingChanges.map(c => c.mutationId),
        origin,
        now,
        pendingChanges.map(c => c.person),
      ],
    )
    for (let i = 0; i < pendingChanges.length; i++) {
      const seq = Number(insertedChanges.rows[i]?.seq)
      const entry = pendingChanges[i]
      if (!entry) continue
      entry.appliedResult.seq = seq
      entry.mutationRow.seq = seq
      for (const dup of entry.duplicates) dup.seq = seq
    }
  }
  if (dirtyRecords.has(SETTINGS_KEY) && !isDeepStrictEqual(sharedSettings(before), shared())) await refreshSettings(tx, accountId, shared(), now)
  if (pendingMutations.length > 0) await remember(tx, accountId, pendingMutations, now)
  if (touched.size > 0) await advanceRights(tx, rights, accountId, touched)
  if (pendingChanges.length > 0) {
    const teams = rights.teamRenameNotice && (origin !== 'browser' || by?.own) ? renamedTeams(touched) : []
    if (teams.length) await rights.teamRenameNotice?.(tx, accountId, teams, CHANNEL)
    else await tx.query('select pg_notify($1, $2)', [CHANNEL, accountId])
  }
  return results
}

async function takeOne(tx: Tx, clock: Clock, rules: ReadonlyMap<string, Policy>, accountId: AccountId, sent: Mutation, by?: By): Promise<MutationResult> {
  const m = keyedBy(sent, by)
  await lockAccount(tx, accountId)
  const known = (await rememberedIn(tx, accountId, [m.mutationId])).get(m.mutationId)
  if (by && known && repeatOf(keptTarget(known), m) === 'another target') return { mutationId: m.mutationId, ...refused('invalid_mutation') }
  if (known && serverOwnedRepeat(rules, m, known)) return { mutationId: m.mutationId, ...refused('server_owned') }
  if (known) return { mutationId: m.mutationId, status: 'duplicate', first: firstOf(known) ?? { status: 'conflict', record: await readOne(tx, accountId, known.collection, known.id) } }
  const policy = rules.get(m.collection)!
  const decided = async (): Promise<Outcome> => {
    const invalid = validate(m)
    if (invalid) return refused(invalid)
    if (policy.openWhile && !policy.openWhile((await readOne(tx, accountId, SETTINGS_RECORD.collection, SETTINGS_RECORD.id))?.data?.['value'])) return refused('switched_off')
    const taken = await policy.takes!(tx, accountId, m, { workspace: accountId, person: by?.own?.person ?? accountId })
    return taken.status === 'refused' ? refused(taken.reason) : taken
  }
  const outcome = await decided()
  await remember(tx, accountId, [toRemember(m, outcome)], clock.now())
  return { mutationId: m.mutationId, ...outcome }
}

export async function applyMutations(tx: Tx, clock: Clock, rules: ReadonlyMap<string, Policy>, rights: Rights, accountId: AccountId, origin: Origin, mutations: readonly Mutation[], onDeleted: (issues: { id: string; isPrivate: boolean }[]) => Promise<void>, by?: By, page?: PageAgents, agent?: Agent): Promise<MutationResult[]> {
  const gone: Deleted = { issues: new Map(), people: new Set() }
  const results = await applyInOrder(tx, clock, rules, rights, accountId, origin, mutations, gone, by, page, agent)
  if (gone.people.size) await takeOut(tx, clock, rules, rights, accountId, [...gone.people])
  if (gone.issues.size) await onDeleted([...gone.issues].map(([id, { isPrivate }]) => ({ id, isPrivate })))
  if (gone.written) for (const { rule, records } of gone.written.values()) {
    const live = [...records.values()].flatMap(({ id, before, after }) => after === null ? [] : [{ id, before, after }])
    if (origin === 'browser' && live.length) await rule.written?.(tx, authorOf(accountId, by, agent), live)
    const removed = [...records.values()].flatMap(({ id, after }) => after === null ? [id] : [])
    if (removed.length) await rule.removed?.(tx, accountId, removed)
  }
  return results
}

export async function takeOut(tx: Tx, clock: Clock, rules: ReadonlyMap<string, Policy>, rights: Rights, accountId: AccountId, people: readonly string[]): Promise<void> {
  const changes = (await readWithout(tx, accountId, people)).map(({ collection, id, data }): Mutation => ({ mutationId: `workspace:left:${newId('mut', clock.now().getTime())}`, op: 'patch', collection, id, data }))
  for (let at = 0; at < changes.length; at += LIMITS.mutationsPerBatch) {
    const results = await applyBatch(tx, clock, rules, rights, accountId, 'server:workspace', changes.slice(at, at + LIMITS.mutationsPerBatch), 'workspace', undefined, 'takeOut')
    if (results.some(({ status }) => status !== 'applied')) throw new Error('Someone who left the workspace could not be taken out of a team or a project.')
  }
}

async function applyInOrder(tx: Tx, clock: Clock, rules: ReadonlyMap<string, Policy>, rights: Rights, accountId: AccountId, origin: Origin, mutations: readonly Mutation[], gone: Deleted, by?: By, page?: PageAgents, agent?: Agent): Promise<MutationResult[]> {
  const takerOf = (m: Mutation) => (origin === 'browser' ? rules.get(m?.collection)?.takes : undefined)
  if (!Array.isArray(mutations) || !mutations.some(takerOf)) return applyBatch(tx, clock, rules, rights, accountId, origin, mutations, null, gone, undefined, by, page, agent)
  checkBatch(origin, mutations, rules, null)
  const results: MutationResult[] = []
  let ordinary: Mutation[] = []
  const applyOrdinary = async () => {
    if (ordinary.length) results.push(...(await applyBatch(tx, clock, rules, rights, accountId, origin, ordinary, null, gone, undefined, by, page, agent)))
    ordinary = []
  }
  for (const m of mutations) {
    if (!takerOf(m)) {
      ordinary.push(m)
      continue
    }
    await applyOrdinary()
    results.push(await takeOne(tx, clock, rules, accountId, withWholeText(m), by))
  }
  await applyOrdinary()
  return results
}

export async function inTx<T>(db: Db, tx: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return tx ? fn(tx) : db.tx(fn)
}
