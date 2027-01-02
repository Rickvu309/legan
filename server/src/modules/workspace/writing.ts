import type { Clock, Tx } from '../../platform/index.ts'
import type { PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Agent } from './agent/signing.ts'
import type { Rights } from './rights.ts'
import { fileLinksIn, noteLinked, type LinkedFiles } from './attaching.ts'
import { documentWritesIn, FOLLOWS_WRITTEN } from './documentWrites.ts'
import { checkBatch, refused } from './grammar.ts'
import type { Mutation, MutationResult, Outcome, Policy, Reader, RefusalReason, WorkspaceHandle, WorkspaceRecord } from './index.ts'
import { isItem, isNewItem, itemWritesIn, webAfterEdit } from './itemWrites.ts'
import { applyMutations, isRecordId, lockAccount } from './mutate.ts'
import { PEOPLE_COLLECTION } from './members.ts'
import { readsFor } from './policy.ts'
import { holdsOwnKinds, isOwn, isOwnKind, ownId, plainId } from './own.ts'
import { FEED, isRuled, placeWritesIn, PROJECTS, TEAMS, VIEWS } from './placeWrites.ts'
import { readLastData } from './read.ts'
import { placeRolesIn, soleOwner, withWritePlaces } from './reading.ts'
import { personIn, PROJECT_PLACED, storedPerson } from './recordAccess.ts'
import { replayKey } from './replay.ts'
import { identifierRuns } from './teamIdentifier.ts'
import { gateIn } from './visible.ts'
import { ACTIVITY_COLLECTION, ISSUES_COLLECTION } from './work.ts'

type People = Rights & Pick<IdentityHandle, 'membershipIn'>
type Row = Pick<WorkspaceRecord, 'data' | 'rev' | 'deleted'>

const DOCUMENTS = 'documents'
const READ_FROM: Readonly<Record<string, readonly string[]>> = {
  [ISSUES_COLLECTION]: [TEAMS, PROJECTS, DOCUMENTS],
  [ACTIVITY_COLLECTION]: [TEAMS, PROJECTS, DOCUMENTS, 'agentSessions'],
  [DOCUMENTS]: [TEAMS, PROJECTS, PEOPLE_COLLECTION, ISSUES_COLLECTION],
  [TEAMS]: [PROJECTS, ISSUES_COLLECTION],
  [PROJECTS]: [TEAMS, ISSUES_COLLECTION],
  ...Object.fromEntries([...VIEWS, FEED, ...PROJECT_PLACED].map(collection => [collection, [TEAMS, PROJECTS]])),
}
const MADE_FROM: Readonly<Record<string, readonly string[]>> = { [TEAMS]: [DOCUMENTS, ISSUES_COLLECTION, ...VIEWS], [PROJECTS]: [DOCUMENTS, ISSUES_COLLECTION] }
const OWNERS: readonly unknown[] = ['owner', 'workspace', 'place', 'projectFiles']
const OF_THE_REQUEST: readonly RefusalReason[] = ['invalid_mutation', 'invalid_collection', 'invalid_id', 'too_deep']

const keyOf = ({ collection, id }: Pick<Mutation, 'collection' | 'id'>) => `${collection}\0${id}`
const outcomeOf = (result: MutationResult): Outcome => (result.status === 'duplicate' ? result.first : result)
const isAbout = (outcome: Outcome, ...reasons: readonly RefusalReason[]) => outcome.status === 'refused' && reasons.includes(outcome.reason)

export function inRuns(mutations: readonly Mutation[], previous?: ReadonlyMap<string, unknown>): Mutation[][] {
  const runs: Mutation[][] = []
  const written = new Set<string>()
  const items = new Set<string>()
  for (const m of mutations) {
    const readBy = (from: typeof READ_FROM) => (Object.hasOwn(from, m.collection) ? from[m.collection]! : [])
    const reads = [...readBy(READ_FROM), ...(m.op === 'put' ? readBy(MADE_FROM) : [])]
    const changed = (id: unknown) => typeof id === 'string' && items.has(id)
    if (m.collection === ISSUES_COLLECTION && changed(m.data?.['parent'])) reads.push(ISSUES_COLLECTION)
    if (m.collection === ACTIVITY_COLLECTION && items.size) {
      const before = previous?.get(m.id)
      const issue = m.data?.['issue']
      if (typeof issue !== 'string' || changed(issue) || before === null || changed(before)) reads.push(ISSUES_COLLECTION)
    }
    if (!runs.length || reads.some(collection => written.has(collection))) {
      runs.push([])
      written.clear()
      items.clear()
    }
    runs.at(-1)!.push(m)
    written.add(m.collection)
    if (m.collection === ISSUES_COLLECTION) items.add(m.id)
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

async function writeRuns(tx: Tx, reader: Reader, allowed: readonly Mutation[]) {
  const runs = inRuns(allowed)
  const lines = runs.flatMap(run => {
    const first = run.findIndex(m => m.collection === ISSUES_COLLECTION)
    return first < 0 ? [] : run.slice(first + 1).filter(m => m.collection === ACTIVITY_COLLECTION && isRecordId(m.id))
  })
  if (!lines.length) return runs
  const stored = await rowsOf(tx, reader, lines)
  const previous = new Map<string, unknown>()
  for (const m of allowed) {
    if (m.collection !== ACTIVITY_COLLECTION) continue
    const row = stored.get(keyOf(m))
    previous.set(m.id, previous.has(m.id) || row?.deleted ? null : row?.data?.['issue'])
  }
  return runs.flatMap(run => inRuns(run, previous))
}

export async function writeAs(tx: Tx, clock: Clock, rules: ReadonlyMap<string, Policy>, people: People, reader: Reader, sent: readonly Mutation[], onDeleted: Parameters<typeof applyMutations>[7], files: readonly LinkedFiles[], sources: Parameters<typeof gateIn>[3], detach?: Parameters<WorkspaceHandle['onProjectsDeleted']>[0], whenShared?: () => readonly Mutation[], page?: PageAgents, agent?: Agent, restoring = false): Promise<MutationResult[]> {
  checkBatch('browser', sent, rules, null)
  const { workspace } = reader
  await lockAccount(tx, workspace)
  const membership = await people.membershipIn(tx, reader)
  const policies = new Map(rules)
  if (restoring) for (const [collection, policy] of rules) {
    if (policy.undeletedFields?.includes('web')) policies.set(collection, { ...policy, undeletedFields: policy.undeletedFields.filter(field => field !== 'web') })
  }
  const apply = async (mutations: readonly Mutation[], by?: Parameters<typeof applyMutations>[8]) => {
    const results = await applyMutations(tx, clock, policies, people, workspace, 'browser', mutations, onDeleted, by, page, agent)
    await noteLinked(tx, workspace, files, results)
    return results
  }
  if (membership && soleOwner(membership)) return apply(sent)

  sent = whenShared?.() ?? sent
  const transaction = tx
  tx = withWritePlaces(transaction, workspace)
  for (const collection of [ISSUES_COLLECTION, DOCUMENTS]) {
    const policy = rules.get(collection)
    if (policy && !restoring) policies.set(collection, { ...policy, rewrite: webAfterEdit(reader, policy) })
  }
  const role = membership?.role
  const mayWriteProjectRecord = (collection: string) => PROJECT_PLACED.includes(collection) && (collection === 'updates' ? role !== 'Guest' : membership?.factory)
  const mayWrite = ({ collection }: Mutation) => !!role && (collection === DOCUMENTS || FOLLOWS_WRITTEN.includes(collection) || mayWriteProjectRecord(collection) || isItem(collection) || isRuled(collection) || holdsOwnKinds(collection) || (role === 'Owner' && OWNERS.includes(readsFor(collection))))
  const allowed = sent.filter(mayWrite)
  if (!membership || !role || !allowed.length) return sent.map(({ mutationId }) => ({ mutationId, ...refused('not_found') }))
  const idOf = (m: Mutation) => (!isOwnKind(m) ? null : role === 'Owner' ? m.id : ownId(m.id, reader.person))
  const roster = await people.membersIn(tx, workspace)
  const members = new Set(roster.map(one => one.person))
  const messages = new Map<string, string>()
  const documentsNow = () => documentWritesIn(tx, { reader, membership, members, now: clock.now().getTime() })

  const links = fileLinksIn(transaction, reader, files)
  const results: MutationResult[] = []
  for await (const { run, claim } of identifierRuns(transaction, workspace, await writeRuns(tx, reader, allowed))) {
    const itemRule = itemWritesIn(tx, reader, role, roster, messages)
    const documents = run.some(m => m.collection === DOCUMENTS || FOLLOWS_WRITTEN.includes(m.collection)) ? await documentsNow() : null
    const places = placeWritesIn(tx, reader, membership, run, claim)
    const written = await apply(run, {
      keyOf: id => replayKey(reader, id).key,
      rule: async (m, stored) => {
        if (stored.row?.deleted && m.op !== 'put' && isRuled(m.collection)) return { refused: 'not_found' }
        if (isItem(m.collection)) return itemRule(m, stored)
        if (mayWriteProjectRecord(m.collection)) {
          const { answerFor } = (await placeRolesIn(tx, workspace))(reader, role, membership.factory)
          const before = stored.row?.deleted ? await stored.last() : stored.row?.data ?? null
          if ((stored.row && !answerFor(m.collection, before)) || (!stored.row && m.op !== 'put')) return { refused: 'not_found' }
          const after = m.op === 'patch' ? { ...before, ...m.data } : m.data ?? null
          if (m.op !== 'delete' && !answerFor(m.collection, after)) return { refused: 'not_found' }
          if (m.collection === 'updates' && (before ?? after)?.['kind'] === 'project') {
            if (before && personIn(workspace, before['who']) !== reader.person &&
                !(m.op === 'delete' && (role === 'Owner' || role === 'Admin'))) return { refused: 'forbidden' }
            if (m.op !== 'delete' && m.data) {
              const who = before?.['who'] ?? storedPerson(workspace, reader.person)
              return { m: { ...m, data: { ...m.data, who } } }
            }
          }
        }
        if (documents && m.collection === DOCUMENTS) return documents.rule(m, stored)
        if (documents && FOLLOWS_WRITTEN.includes(m.collection)) return documents.follows(m, stored)
        return holdsOwnKinds(m.collection) && role !== 'Owner' && !isOwn(m, reader.person) ? { refused: 'not_found' } : { m }
      },
      afterMembers: async (m, stored) => {
        const placed = await places.rule(m, stored)
        return 'm' in placed ? links(placed.m, stored) : placed
      },
      own: { person: reader.person, idOf },
    })
    await places.writeEntries(clock, people, written)
    if (written.some(result => result.status === 'applied' && (
      [TEAMS, PROJECTS, PEOPLE_COLLECTION].includes(result.record.collection) ||
      (result.record.collection === ISSUES_COLLECTION && result.record.deleted)
    ))) tx = withWritePlaces(transaction, workspace)
    results.push(...written)
  }
  const removed = results.flatMap(r => r.status === 'applied' && r.record.collection === PROJECTS && r.record.deleted ? [r.record.id] : [])
  if (detach && removed.length) {
    const { rows } = await transaction.query<{ id: string }>(
      `select d.id from workspace_records d
       join workspace_records p on p.account_id = d.account_id and p.collection = 'projects' and p.id = d.data ->> 'project'
       where d.account_id = $1 and d.collection = 'documents' and not d.deleted and p.id = any($2::text[]) and p.deleted
       order by d.id`, [workspace, removed],
    )
    if (rows.length) await detach(transaction, workspace, rows.map(row => row.id))
  }
  const answers = await answersFor(tx, reader, membership, allowed.map(m => ({ ...m, id: idOf(m) ?? m.id })), results, documentsNow, sources)
  let at = 0
  return sent.map(m => {
    const answer = mayWrite(m) ? answers[at++]! : refused('not_found')
    const message = answer.status === 'refused' && answer.reason === 'forbidden' ? messages.get(replayKey(reader, m.mutationId).key) : undefined
    return { ...answer, ...(message && { message }), mutationId: m.mutationId }
  })
}

async function lastDataOf(tx: Tx, { workspace }: Reader, gone: readonly Pick<Mutation, 'collection' | 'id'>[]): Promise<ReadonlyMap<string, Row['data']>> {
  const found = new Map<string, Row['data']>()
  for (const [collection, records] of Map.groupBy(gone, one => one.collection)) {
    for (const [id, data] of await readLastData(tx, workspace, collection, [...new Set(records.map(one => one.id))])) found.set(keyOf({ collection, id }), data)
  }
  return found
}

async function answersFor(tx: Tx, reader: Reader, membership: NonNullable<Awaited<ReturnType<People['membershipIn']>>>, sent: readonly Mutation[], results: readonly MutationResult[], documentsNow: () => ReturnType<typeof documentWritesIn>, sources: Parameters<typeof gateIn>[3]) {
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
    if (outcome.status === 'refused' && isNewItem(m)) return outcome
    const row = rows.get(keyOf(m))
    return outcome.status === 'refused' && row ? { ...outcome, record: { collection: m.collection, id: m.id, ...row } } : outcome
  })

  const gate = await gateIn(tx, reader, async () => membership, sources)
  const held = answered.flatMap((outcome, at) => {
    const { record } = outcome
    const isJustDeleted = record?.deleted && outcome.status === 'applied' && results[at]!.status === 'applied'
    return record && record.collection !== DOCUMENTS && !isOwn(record, reader.person, 'read') && !isJustDeleted ? [{ at, record }] : []
  })
  const lastData = await lastDataOf(tx, reader, held.flatMap(({ record }) => (record.deleted ? [record] : [])))
  const judged = held.map(one => ({ ...one, data: one.record.deleted ? lastData.get(keyOf(one.record)) ?? null : one.record.data })).filter(one => one.data)
  const asLast = judged.map(({ record, data }) => ({ ...record, data, deleted: false }))
  const seen = new Map((await gate?.filter(asLast, new Set(asLast.filter((_, at) => judged[at]!.record.deleted))) ?? []).map(({ ordinal, record }) => {
    const { at, record: { deleted, data } } = judged[ordinal]!
    return [at, deleted ? { ...record, data, deleted } : record]
  }))
  const isHeld = new Set(held.map(one => one.at))
  return answered.map((outcome, at): Outcome | { status: 'duplicate'; first: Outcome } => {
    const record = seen.get(at)
    const { collection, id } = sent[at]!
    const isDone = outcome.status === 'applied' && results[at]!.status === 'applied'
    const unread = isDone ? { status: 'applied', seq: 0, record: { collection, id, data: null, rev: 0, deleted: true } } as const : refused('not_found')
    const hidden = outcome.status === 'conflict' && isNewItem(sent[at]!) ? { status: 'conflict', record: null } as const : unread
    const shown = !isHeld.has(at) ? outcome : record ? { ...outcome, record } as Outcome : hidden
    const plain = shown.record ? { ...shown, record: plainId(shown.record) } as Outcome : shown
    return results[at]!.status === 'duplicate' && !isAbout(plain, 'not_found') ? { status: 'duplicate', first: plain } : plain
  })
}
