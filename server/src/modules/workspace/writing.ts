import type { Clock, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { fileLinksIn, noteLinked, type LinkedFiles } from './attaching.ts'
import { documentWritesIn, type Rule } from './documentWrites.ts'
import { checkBatch, refused } from './grammar.ts'
import type { Mutation, MutationResult, Outcome, Policy, Reader, RefusalReason, WorkspaceRecord } from './index.ts'
import { applyMutations, lockAccount } from './mutate.ts'
import { readsFor } from './policy.ts'
import { projectWritesIn } from './projectWrites.ts'
import { readLastData } from './read.ts'
import { soleOwner } from './reading.ts'
import { replayKey } from './replay.ts'
import { gateIn } from './visible.ts'
import { ISSUES_COLLECTION } from './work.ts'

type People = Pick<IdentityHandle, 'membershipIn' | 'membersIn' | 'advanceReaders'>
type Row = Pick<WorkspaceRecord, 'data' | 'rev' | 'deleted'>

const DOCUMENTS = 'documents'
const PROJECTS = 'projects'
const OPENING: readonly string[] = ['teams', PROJECTS, 'people', ISSUES_COLLECTION]
const OWNERS: readonly unknown[] = ['owner', 'workspace', 'place', 'projectFiles']
const OF_THE_REQUEST: readonly RefusalReason[] = ['invalid_mutation', 'invalid_collection', 'invalid_id', 'too_deep']

const keyOf = ({ collection, id }: Pick<Mutation, 'collection' | 'id'>) => `${collection}\0${id}`
const outcomeOf = (result: MutationResult): Outcome => (result.status === 'duplicate' ? result.first : result)
const isAbout = (outcome: Outcome, ...reasons: readonly RefusalReason[]) => outcome.status === 'refused' && reasons.includes(outcome.reason)

function inRuns(mutations: readonly Mutation[]): Mutation[][] {
  const runs: Mutation[][] = []
  let opensOthers = false
  for (const m of mutations) {
    if (!runs.length || (opensOthers && m.collection === DOCUMENTS)) {
      runs.push([])
      opensOthers = false
    }
    runs.at(-1)!.push(m)
    opensOthers ||= OPENING.includes(m.collection)
  }
  return runs
}

async function rowsOf(tx: Tx, { workspace }: Reader, targets: readonly Mutation[]): Promise<Map<string, Row>> {
  if (!targets.length) return new Map()
  const { rows } = await tx.query<{ collection: string; id: string; data: Row['data']; rev: string; deleted: boolean }>(
    `select r.collection, r.id, r.data, r.rev, r.deleted from workspace_records r
     where r.account_id = $1 and (r.collection, r.id) in (select * from unnest($2::text[], $3::text[]))`,
    [workspace, targets.map(m => m.collection), targets.map(m => m.id)],
  )
  return new Map(rows.map(row => [keyOf(row), { data: row.data, rev: Number(row.rev), deleted: row.deleted }]))
}

export async function writeAs(tx: Tx, clock: Clock, rules: ReadonlyMap<string, Policy>, people: People, reader: Reader, sent: readonly Mutation[], onDeleted: Parameters<typeof applyMutations>[7], files: readonly LinkedFiles[]): Promise<MutationResult[]> {
  checkBatch('browser', sent, rules, null)
  const { workspace } = reader
  await lockAccount(tx, workspace)
  const membership = await people.membershipIn(tx, reader)
  const apply = async (mutations: readonly Mutation[], by?: Parameters<typeof applyMutations>[8]) => {
    const results = await applyMutations(tx, clock, rules, people, workspace, 'browser', mutations, onDeleted, by)
    await noteLinked(tx, workspace, files, results)
    return results
  }
  if (membership && soleOwner(membership)) return apply(sent)

  const role = membership?.role
  const mayWrite = ({ collection }: Mutation) => !!role && (collection === DOCUMENTS || (role === 'Owner' && OWNERS.includes(readsFor(collection))))
  const allowed = sent.filter(mayWrite)
  if (!membership || !role || !allowed.length) return sent.map(({ mutationId }) => ({ mutationId, ...refused('not_found') }))
  const members = new Set((await people.membersIn(tx, workspace)).map(one => one.person))
  const documentsNow = () => documentWritesIn(tx, { reader, membership, members, now: clock.now().getTime() })

  const projects = projectWritesIn(tx, reader, membership)
  const links = fileLinksIn(tx, reader, files)
  const results: MutationResult[] = []
  for (const run of inRuns(allowed)) {
    const documents = run.some(m => m.collection === DOCUMENTS) ? await documentsNow() : null
    const ownRule: Rule = async (m, stored) => {
      if (m.collection === PROJECTS) return projects(m, stored)
      return documents && m.collection === DOCUMENTS ? documents.rule(m, stored) : { m }
    }
    results.push(...await apply(run, {
      keyOf: id => replayKey(reader, id).key,
      rule: async (m, stored) => {
        const ruled = await ownRule(m, stored)
        return 'm' in ruled ? links(ruled.m, stored) : ruled
      },
    }))
  }
  const answers = await answersFor(tx, reader, membership, allowed, results, documentsNow)
  let at = 0
  return sent.map(m => ({ ...(mayWrite(m) ? answers[at++]! : refused('not_found')), mutationId: m.mutationId }))
}

async function answersFor(tx: Tx, reader: Reader, membership: NonNullable<Awaited<ReturnType<People['membershipIn']>>>, sent: readonly Mutation[], results: readonly MutationResult[], documentsNow: () => ReturnType<typeof documentWritesIn>) {
  const told = results.map(outcomeOf)
  const isAsked = (m: Mutation, outcome: Outcome) => !isAbout(outcome, 'not_found', ...OF_THE_REQUEST) && (m.collection === DOCUMENTS || outcome.status === 'refused')
  const rows = await rowsOf(tx, reader, sent.filter((m, at) => isAsked(m, told[at]!)))
  const documents = [...new Set(sent.filter(m => m.collection === DOCUMENTS && rows.has(keyOf(m))).map(m => m.id))]
  const last = await readLastData(tx, reader.workspace, DOCUMENTS, documents.filter(id => rows.get(keyOf({ collection: DOCUMENTS, id }))?.deleted))
  const { roleOf } = documents.length ? await documentsNow() : { roleOf: () => null }
  const closed = new Set(documents.filter(id => {
    const row = rows.get(keyOf({ collection: DOCUMENTS, id }))!
    return !roleOf(row.deleted ? last.get(id) ?? null : row.data)
  }))

  const answered = sent.map((m, at): Outcome => {
    const outcome = told[at]!
    if (isAbout(outcome, ...OF_THE_REQUEST)) return outcome
    const isClosed = m.collection === DOCUMENTS && closed.has(m.id)
    if (outcome.status === 'applied') {
      if (!isClosed) return { ...outcome, seq: 0 }
      if (results[at]!.status === 'applied') return { status: 'applied', seq: 0, record: { collection: m.collection, id: m.id, data: null, rev: 0, deleted: true } }
    }
    if (isClosed || isAbout(outcome, 'not_found')) return refused('not_found')
    const row = rows.get(keyOf(m))
    return outcome.status === 'refused' && row ? { ...outcome, record: { collection: m.collection, id: m.id, ...row } } : outcome
  })

  const gate = await gateIn(tx, reader, async () => membership)
  const held = answered.flatMap(({ record }, at) => (record?.data && record.collection !== DOCUMENTS ? [{ at, record }] : []))
  const seen = new Map((await gate?.filter(held.map(one => one.record)) ?? []).map(({ ordinal, record }) => [held[ordinal]!.at, record]))
  const isHeld = new Set(held.map(one => one.at))
  return answered.map((outcome, at): Outcome | { status: 'duplicate'; first: Outcome } => {
    const record = seen.get(at)
    const shown = !isHeld.has(at) ? outcome : record ? { ...outcome, record } as Outcome : refused('not_found')
    return results[at]!.status === 'duplicate' && !isAbout(shown, 'not_found') ? { status: 'duplicate', first: shown } : shown
  })
}
