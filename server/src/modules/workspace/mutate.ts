import { isDeepStrictEqual } from 'node:util'
import type { AccountId, Clock, Db, Queryable, Tx } from '../../platform/index.ts'
import type { Mutation, MutationResult, Origin, Outcome, Policy, RefusalReason, WorkspaceRecord } from './index.ts'
import { LIMITS } from './limits.ts'

export const CHANNEL = 'workspace_changes'

const MUTATION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const RECORD_ID = /^(?!\s)\P{Cc}{1,128}$/u
const COLLECTION = /^[a-z][A-Za-z0-9_]{0,63}$/
const ORIGIN = /^(browser|server:[a-z][a-z0-9_-]{0,63})$/

export class WorkspaceError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'WorkspaceError'
    this.code = code
  }
}

const REFUSALS: Record<RefusalReason, string> = {
  invalid_mutation: 'The change is not a put, patch or delete with an object for its data.',
  invalid_collection: 'The collection name is not allowed.',
  invalid_id: 'The record id is not allowed.',
  too_large: `A record's data may be at most ${LIMITS.recordBytes} bytes.`,
  not_found: 'No record has this id.',
  deleted: 'This record was deleted.',
  server_owned: 'Only the server may change this record or field.',
}

type Row = { data: Record<string, unknown> | null; rev: string; deleted: boolean }
type Data = Record<string, unknown>

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

const toRecord = (collection: string, id: string, row: Row): WorkspaceRecord => ({
  collection,
  id,
  data: row.data,
  rev: Number(row.rev),
  deleted: row.deleted,
})

function refused(reason: RefusalReason): Outcome {
  return { status: 'refused', reason, message: REFUSALS[reason] }
}

const changedKeys = (current: Data | null, next: Data) => Object.keys(next).filter(key => !isDeepStrictEqual(current?.[key], next[key]))

function decide(m: Mutation, origin: Origin, row: Row | null, rules: Policy | undefined): { outcome: Outcome } | { data: Data | null } {
  const rev = row ? Number(row.rev) : 0
  const live = row !== null && !row.deleted
  const current = live ? row.data : null
  const record = () => (row ? toRecord(m.collection, m.id, row) : null)

  if (origin === 'browser' && rules?.serverOwned) return { outcome: refused('server_owned') }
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
  const serverOwned = rules?.serverOwnedFields ?? []
  const next: Data = m.op === 'patch' ? { ...current, ...m.data } : { ...m.data }
  if (browser && m.op === 'put') {
    for (const field of serverOwned) if (!(field in m.data) && current && field in current) next[field] = current[field]
  }
  const changed = changedKeys(current, next)
  if (browser && changed.some(key => serverOwned.includes(key))) return { outcome: refused('server_owned') }
  const strict = rules?.strictFields ?? []
  if (browser && live && m.baseRev === undefined && changed.some(key => strict.includes(key))) {
    return { outcome: { status: 'conflict', record: record() } }
  }
  if (Buffer.byteLength(JSON.stringify(next)) > LIMITS.recordBytes) return { outcome: refused('too_large') }
  return { data: next }
}

async function remembered(q: Queryable, accountId: AccountId, mutationId: string): Promise<Outcome | null> {
  const { rows } = await q.query<{ status: Outcome['status']; reason: RefusalReason | null; seq: string | null; collection: string; id: string; data: Data | null; rev: string | null; op: string | null }>(
    `select m.status, m.reason, m.seq, m.collection, m.id, c.data, c.rev, c.op
     from workspace_mutations m left join workspace_changes c on c.seq = m.seq
     where m.account_id = $1 and m.mutation_id = $2`,
    [accountId, mutationId],
  )
  const row = rows[0]
  if (!row) return null
  if (row.status === 'refused') return refused(row.reason as RefusalReason)
  if (row.status === 'applied') {
    return { status: 'applied', seq: Number(row.seq), record: { collection: row.collection, id: row.id, data: row.data, rev: Number(row.rev), deleted: row.op === 'delete' } }
  }
  const current = await q.query<Row>('select data, rev, deleted from workspace_records where account_id = $1 and collection = $2 and id = $3', [accountId, row.collection, row.id])
  return { status: 'conflict', record: current.rows[0] ? toRecord(row.collection, row.id, current.rows[0]) : null }
}

function validate(m: Mutation): RefusalReason | null {
  if (m.op !== 'put' && m.op !== 'patch' && m.op !== 'delete') return 'invalid_mutation'
  if (m.baseRev !== undefined && !(Number.isSafeInteger(m.baseRev) && m.baseRev >= 0)) return 'invalid_mutation'
  if (typeof m.collection !== 'string' || !COLLECTION.test(m.collection)) return 'invalid_collection'
  if (typeof m.id !== 'string' || !RECORD_ID.test(m.id)) return 'invalid_id'
  return null
}

async function lockAccount(q: Queryable, accountId: AccountId) {
  await q.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [accountId])
}

function checkBatch(origin: Origin, mutations: readonly Mutation[], rules: ReadonlyMap<string, Policy>, writer: string | null) {
  if (typeof origin !== 'string' || !ORIGIN.test(origin)) throw new WorkspaceError('invalid_origin', 'The origin must be browser or server:<module>.')
  if (!Array.isArray(mutations)) throw new WorkspaceError('invalid_mutations', 'Send a list of mutations.')
  if (mutations.length > LIMITS.mutationsPerBatch) {
    throw new WorkspaceError('too_many_mutations', `Send at most ${LIMITS.mutationsPerBatch} mutations at once.`)
  }
  for (const m of mutations) {
    if (typeof m?.mutationId !== 'string' || !MUTATION_ID.test(m.mutationId)) {
      throw new WorkspaceError('invalid_mutation_id', 'Every mutation needs a mutationId of letters, digits and _.:- up to 128 characters.')
    }
  }
  if (origin === 'browser') return
  const module = origin.slice('server:'.length)
  for (const m of mutations) {
    if (!m.mutationId.startsWith(`${module}:`)) {
      throw new WorkspaceError('invalid_mutation_id', `A mutation from ${origin} needs a mutationId that starts with ${module}:, so keys of different modules never collide.`)
    }
    const owner = typeof m.collection === 'string' ? rules.get(m.collection)?.owner : undefined
    if ((writer ?? module) !== owner) {
      throw new WorkspaceError('not_owner', owner
        ? `${module} may not write ${m.collection}, which ${owner} owns; call ${owner}'s functions instead.`
        : `No module owns ${String(m.collection)}; its owner claims it with workspace.policy before the server writes it.`)
    }
  }
}

export async function applyBatch(
  tx: Tx,
  clock: Clock,
  rules: ReadonlyMap<string, Policy>,
  accountId: AccountId,
  origin: Origin,
  mutations: readonly Mutation[],
  writer: string | null,
): Promise<MutationResult[]> {
  checkBatch(origin, mutations, rules, writer)
  await lockAccount(tx, accountId)
  const results: MutationResult[] = []
  let notify = false
  for (const m of mutations) {
    const first = await remembered(tx, accountId, m.mutationId)
    if (first) {
      results.push({ mutationId: m.mutationId, status: 'duplicate', first })
      continue
    }
    const outcome = await applyOne(tx, clock, rules, accountId, origin, m)
    if (outcome.status === 'applied') notify = true
    await tx.query(
      `insert into workspace_mutations (account_id, mutation_id, collection, id, status, reason, seq, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [accountId, m.mutationId, String(m.collection).slice(0, 64), String(m.id).slice(0, 128), outcome.status, outcome.status === 'refused' ? outcome.reason : null, outcome.status === 'applied' ? outcome.seq : null, clock.now()],
    )
    results.push({ mutationId: m.mutationId, ...outcome })
  }
  if (notify) await tx.query('select pg_notify($1, $2)', [CHANNEL, accountId])
  return results
}

async function applyOne(tx: Tx, clock: Clock, rules: ReadonlyMap<string, Policy>, accountId: AccountId, origin: Origin, m: Mutation): Promise<Outcome> {
  const invalid = validate(m)
  if (invalid) return refused(invalid)
  const { rows } = await tx.query<Row>(
    'select data, rev, deleted from workspace_records where account_id = $1 and collection = $2 and id = $3 for update',
    [accountId, m.collection, m.id],
  )
  const decision = decide(m, origin, rows[0] ?? null, rules.get(m.collection))
  if ('outcome' in decision) return decision.outcome
  const deleted = m.op === 'delete'
  const rev = Number(rows[0]?.rev ?? 0) + 1
  const data = decision.data === null ? null : JSON.stringify(decision.data)
  await tx.query(
    `insert into workspace_records (account_id, collection, id, data, rev, deleted) values ($1, $2, $3, $4, $5, $6)
     on conflict (account_id, collection, id) do update set data = excluded.data, rev = excluded.rev, deleted = excluded.deleted`,
    [accountId, m.collection, m.id, data, rev, deleted],
  )
  const change = await tx.query<{ seq: string }>(
    `insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning seq`,
    [accountId, m.collection, m.id, m.op, data, rev, origin, m.mutationId, clock.now()],
  )
  return { status: 'applied', seq: Number(change.rows[0]?.seq), record: { collection: m.collection, id: m.id, data: decision.data, rev, deleted } }
}

export async function inTx<T>(db: Db, tx: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return tx ? fn(tx) : db.tx(fn)
}
