import type { AccountId, Db } from '../../platform/index.ts'
import { checkBatch } from './grammar.ts'
import type { Mutation, MutationResult, Policy, Reader } from './index.ts'
import { LIMITS } from './limits.ts'
import { isTooDeep } from './mutate.ts'
import { ownId } from './own.ts'
import { replayKey } from './replay.ts'
import { inRuns } from './writing.ts'

type Sizes = { known: ReadonlyMap<string, number>; conflicts: ReadonlyMap<string, string>; records: ReadonlyMap<string, number> }

const keyOf = (collection: unknown, id: unknown) => `${String(collection)}\0${String(id)}`
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? '')

const isAddedTo = (rules: ReadonlyMap<string, Policy>, personal: boolean) => ({ collection, id, op }: Mutation): boolean => {
  const policy = rules.get(collection)
  return (personal && collection === 'storeValues' && id === 'settings') || !!policy?.rewrite || (op === 'put' && !!policy?.undeleted)
}

export function inParts(mutations: readonly Mutation[], { known, conflicts, records }: Sizes, room: number, isLargest: (m: Mutation) => boolean = () => false): Mutation[][] {
  const states = new Map<string, { bytes: number; fields: Map<string, number> }>()
  const answered = new Map(conflicts)
  const parts: Mutation[][] = [[]]
  let left = room
  for (const m of mutations) {
    if (!known.has(m.mutationId) && !answered.has(m.mutationId)) {
      const key = keyOf(m.collection, m.id)
      const state = states.get(key) ?? { bytes: records.get(key) ?? 0, fields: new Map<string, number>() }
      states.set(key, state)
      answered.set(m.mutationId, key)
      if (isLargest(m)) state.bytes = Math.max(state.bytes, LIMITS.recordBytes)
      for (const [field, value] of Object.entries(isTooDeep(m) ? {} : m.data ?? {})) {
        const before = state.fields.get(field) ?? 0
        const most = Math.max(before, bytesOf(field) + bytesOf(value))
        state.bytes += most - before
        state.fields.set(field, most)
      }
    }
    const now = states.get(answered.get(m.mutationId) ?? '')?.bytes ?? 0
    const needs = Math.max(known.get(m.mutationId) ?? 0, Math.min(LIMITS.recordBytes, now))
    if (needs > left && parts.at(-1)!.length) {
      parts.push([])
      left = room
    }
    parts.at(-1)!.push(m)
    left -= needs
  }
  return parts
}

async function readSizes(db: Db, accountId: AccountId, person: AccountId | null, mutations: readonly Mutation[], growing: readonly MutationResult['status'][]): Promise<Sizes> {
  const wellFormed = mutations.filter(m => [m.collection, m.id].every(text => typeof text === 'string' && text.isWellFormed() && !text.includes('\0')))
  const targets = wellFormed.flatMap(({ collection, id }) => [id, ...(person ? [ownId(id, person)] : [])].map(stored => ({ collection, id, stored })))
  const [known, records] = await Promise.all([
    db.query<{ mutation: string; isCurrent: boolean; collection: string; id: string; bytes: number }>(
      `select m.mutation_id as mutation, told.now as "isCurrent", m.collection, m.id, coalesce(octet_length(c.data::text), max(octet_length(r.data::text)), 0) as bytes
       from workspace_mutations m left join workspace_changes c on c.seq = m.seq
       cross join lateral (select m.status = any($3::text[]) or (m.status = 'applied' and m.seq is null) as now) as told
       left join workspace_records r on told.now and r.account_id = m.account_id and r.collection = m.collection and (r.id = m.id or r.id = m.id || chr(31) || $4::text)
       where m.account_id = $1 and m.mutation_id = any($2::text[]) group by m.mutation_id, told.now, m.collection, m.id, c.data`,
      [accountId, mutations.map(m => m.mutationId), growing, person],
    ),
    db.query<{ collection: string; id: string; bytes: number }>(
      `select asked.collection, asked.id, coalesce(max(octet_length(r.data::text)), 0) as bytes
       from unnest($2::text[], $3::text[], $4::text[]) as asked(collection, id, stored)
       join workspace_records r on r.account_id = $1 and r.collection = asked.collection and r.id = asked.stored
       group by asked.collection, asked.id`,
      [accountId, targets.map(m => m.collection), targets.map(m => m.id), targets.map(m => m.stored)],
    ),
  ])
  return {
    known: new Map(known.rows.map(row => [row.mutation, row.bytes])),
    conflicts: new Map(known.rows.filter(row => row.isCurrent).map(row => [row.mutation, keyOf(row.collection, row.id)])),
    records: new Map(records.rows.map(row => [keyOf(row.collection, row.id), row.bytes])),
  }
}

function inTurns(part: readonly Mutation[]): Mutation[][] {
  const runs = inRuns(part)
  return Array.from({ length: Math.ceil(runs.length / LIMITS.partRuns) }, (_, at) => runs.slice(at * LIMITS.partRuns, (at + 1) * LIMITS.partRuns).flat())
}

export async function applyInParts(db: Db, rules: ReadonlyMap<string, Policy>, writer: AccountId | Reader, mutations: readonly Mutation[], apply: (part: readonly Mutation[], whenShared?: () => readonly Mutation[]) => Promise<MutationResult[]>): Promise<MutationResult[] | null> {
  if (mutations.length * LIMITS.recordBytes <= LIMITS.partBytes) return apply(mutations)
  checkBatch('browser', mutations, rules, null)
  const isAccount = typeof writer === 'string'
  const personal = !isAccount && writer.person !== writer.workspace
  const keyed = isAccount ? mutations : mutations.map(m => ({ ...m, mutationId: replayKey(writer, m.mutationId).key }))
  const sizes = await readSizes(db, isAccount ? writer : writer.workspace, personal ? writer.person : null, keyed, isAccount ? ['conflict'] : ['conflict', 'refused'])
  let at = 0
  const bySize = inParts(keyed, sizes, LIMITS.partBytes, isAddedTo(rules, personal)).map(part => mutations.slice(at, at += part.length))
  const parts = personal ? bySize.flatMap(inTurns) : bySize
  let results: MutationResult[] | null = []
  let answered = 0
  for (const [index, part] of parts.entries()) {
    const whenShared = () => {
      const [first, ...rest] = inTurns(part)
      parts.splice(index + 1, 0, ...rest)
      return first ?? part
    }
    const applied = await apply(part, isAccount || personal ? undefined : whenShared)
    if (mutations.length > LIMITS.answeredInFull && parts.length > 1) answered += applied.reduce((sum, result) => sum + bytesOf(result), 0)
    results = results && answered <= LIMITS.answerBytes ? [...results, ...applied] : null
  }
  return results
}
