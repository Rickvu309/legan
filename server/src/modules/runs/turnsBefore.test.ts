import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { SourceKind } from './latest.ts'
import { bench } from './testing/router.ts'
import { hasUpTo } from './turnsBefore.ts'
import { readAs, type NotedKinds } from './watched.ts'

const SEED = 20_270_101
const ROUNDS = 2

function randomFrom(seed: number) {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
  const below = (most: number) => Math.floor(next() * most)
  const isIn = (share: number) => next() < share
  return { below, isIn, one: <T>(all: readonly T[]): T => all[below(all.length)]!, some: <T>(all: readonly T[], share: number): T[] => all.filter(() => isIn(share)) }
}

const sorted = (ids: ReadonlySet<string>) => [...ids].toSorted()

type Turn = { id: string; session_id: string; n: string; without: string[] }

const upToBefore = <R extends Turn>(rows: readonly R[], runId: string): R[] => {
  const asked = rows.find(row => row.id === runId)
  return asked ? rows.filter(row => row.session_id === asked.session_id && Number(row.n) <= Number(asked.n) && !asked.without.includes(row.id)) : []
}

test('which turns stand behind a closed one is the same as when each turn is compared with all earlier ones', () => {
  const { below, isIn, one, some } = randomFrom(SEED)
  let [shut, open] = [0, 0]
  for (let i = 0; i < 2_000; i++) {
    const ids = Array.from({ length: below(25) }, (_, at) => `run-${at}`)
    const chats = Array.from({ length: 1 + below(4) }, (_, at) => `chat-${at}`)
    const rows = ids.map((id, at) => ({ id, session_id: one(chats), n: String(at * 7 + 95), without: isIn(0.5) ? some(ids, 0.4) : [] }))
    const closed = new Set(some(ids, one([0, 0.1, 0.5, 1])))
    const isBehind = hasUpTo(rows, ({ id }) => closed.has(id))
    for (const id of [...ids, 'run-nobody-knows']) {
      const was = upToBefore(rows, id).some(run => closed.has(run.id))
      assert.equal(isBehind(id), was, JSON.stringify({ i, id }))
      if (was) shut++
      else open++
    }
  }
  assert.ok(shut > 2_000 && open > 2_000)
})

test('a long chat is gone through once, not once for each of its turns', () => {
  const rows = Array.from({ length: 1_000 }, (_, at) => ({ id: `run-${at}`, session_id: 'chat', without: [] }))
  let looks = 0
  const isBehind = hasUpTo(rows, () => { looks++; return false })
  assert.deepEqual(rows.filter(({ id }) => isBehind(id)), [])
  assert.equal(looks, rows.length)
})

type Given = Turn & { created_at: Date; document_id: string | null; project_id: string | null; issue_id: string | null; read_runs: RunId[]; named: string[]; given: string[]; documents: string[]; sources: string[]; kinds: NotedKinds | null }

async function givenBefore(q: Queryable, accountId: AccountId, runIds: readonly string[]): Promise<Given[]> {
  const { rows } = await q.query<Given>(
    `select id, session_id, n, created_at, without, document_id, read_runs, project_id, issue_id, coalesce(given, named) as given, named, documents, sources, kinds
     from runs_runs cross join lateral (select array(
       select document_id where document_id is not null and (given is null or document_id = any(given))
       union select input ->> 'document' from jsonb_array_elements(inputs) as input where input ->> 'document' is not null
       union select place ->> 'document' from jsonb_array_elements(quote) as place where place ->> 'document' is not null
     ) as documents) as pages cross join lateral (select array(
       select issue_id where issue_id is not null union select unnest(documents) union select jsonb_array_elements_text(sources)
     ) as named) as directly where account_id = $1 and session_id in (select session_id from runs_runs where account_id = $1 and id = any($2)) order by n`,
    [accountId, runIds],
  )
  return rows
}

const ANY = ['documents', 'issues'] as const
function kindsBefore(row: Given, id: string): readonly SourceKind[] {
  const noted = readAs(row.kinds, id)
  if (!noted && row.sources.includes(id)) return ANY
  const kinds = new Set<SourceKind>(noted)
  if (id === row.issue_id) kinds.add('issues')
  if (row.documents.includes(id)) kinds.add('documents')
  return kinds.size ? [...kinds] : ANY
}

async function studio() {
  const s = await bench({ router: true })
  const workspace = s.person.accountId
  const [member, guest] = [await testSignIn(s.app, s.platform), await testSignIn(s.app, s.platform)]
  assert.equal((await s.post('/api/auth/workspace', { name: 'Studio' })).status, 201)
  const members = membersFor(s.platform.db, workspace)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  await members.join(guest.accountId, 'Admin')
  const { db } = s.platform
  assert.equal(await s.accounts.isShared(db, workspace), true)
  let n = 0
  const change = async (collection: string, id: string, op: 'put' | 'patch' | 'delete', data?: Record<string, unknown>) => {
    const baseRev = op === 'put' ? undefined : (await s.records.get(workspace, collection, id))?.rev
    const [result] = await s.records.mutate<string>(workspace, 'browser', [{ mutationId: `change-${++n}`, collection, id, op, ...(data && { data }), ...(baseRev !== undefined && { baseRev }) } as Parameters<typeof s.records.mutate<string>>[2][number]])
    assert.equal(result?.status, 'applied', `${op} ${collection} ${id}: ${JSON.stringify(result)}`)
  }
  return { s, db, workspace, readers: [workspace, member.accountId, guest.accountId], change }
}

test('who may read which turn is the same as before, for made-up chats whose sources are closed, opened, deleted and made again', { timeout: 120_000 }, async () => {
  const { s, db, workspace, readers, change } = await studio()
  const { below, isIn, one, some } = randomFrom(SEED)
  const removed = new Set<RunId>()
  s.runs.deletedMessages(async (_tx, _accountId, runs) => new Set(runs.filter(run => removed.has(run))))

  await change('teams', 'quiet', 'put', { name: 'Quiet', access: 'invite', members: readers.slice(0, 2) })
  await change('teams', 'small', 'put', { name: 'Small', access: 'invite', members: [workspace, readers[2]] })
  const teams = ['quiet', 'small']
  const issue = (id: string) => ({ title: `Issue ${id}`, project: null, team: isIn(0.3) ? one(teams) : null, importedPrivate: isIn(0.2) })
  const page = (id: string) => ({ title: `Page ${id}`, owner: one(readers), body: [], ...(isIn(0.3) ? { visibility: 'Quiet', team: one(teams) } : { visibility: one(['Workspace', 'Workspace', 'Only you']) }), ...(isIn(0.3) && { issue: one(issues) }) })
  const [issues, pages] = [['i-0', 'i-1', 'i-2', 'i-3', 'i-4'], ['d-0', 'd-1', 'd-2', 'd-3', 'd-4']]
  for (const id of issues) await change('issues', id, 'put', issue(id))
  for (const id of pages) await change('documents', id, 'put', page(id))
  await change('projects', 'p-0', 'put', { name: 'Open' })
  await change('projects', 'p-1', 'put', { name: 'Quiet', team: 'quiet', members: [] })
  const first = await s.start({ sessionId: 'ses-first' })
  await s.runs.stop(workspace, first.id)

  const all: RunId[] = []
  async function addTurns(chats: readonly string[], count: number) {
    for (let i = 0; i < count; i++) {
      const id = `run_made_${all.length}` as RunId
      const session = one(chats)
      const earlier = all.length ? one(all) : null
      const quoted = earlier && isIn(0.3) ? earlier : null
      const behind = quoted ? (await givenBefore(db, workspace, [quoted])).find(({ id: run }) => run === quoted) : null
      const { rows: [again] } = earlier && isIn(0.2) ? await db.query<{ row: object }>('select to_jsonb(r) as row from runs_runs r where id = $1', [earlier]) : { rows: [] }
      const sources = some([...issues, ...pages], 0.08)
      const document = isIn(0.3) ? one(pages) : null
      const made = again
        ? { ...again.row, repeats: earlier }
        : {
            issue_id: isIn(0.15) ? one(issues) : null, document_id: document, project_id: isIn(0.15) ? one(['p-0', 'p-1']) : null, sources,
            given: !quoted && isIn(0.5) ? null : [...new Set([...sources, ...behind?.given ?? [], ...some([...issues, ...pages, 'unknown'], 0.04)])],
            kinds: isIn(0.6) ? null : Object.fromEntries(some([...issues, ...pages], 0.3).map(source => [source, some(['documents', 'issues', 'watched'], 0.5)])),
            quote: [...(quoted ? [{ run: quoted }] : []), ...(isIn(0.1) ? [{ document: one(pages) }] : [])],
            read_runs: some(all, 0.03), started_by: one(readers),
          }
      await db.query(
        `insert into runs_runs select (jsonb_populate_record(r, $2::jsonb || jsonb_build_object('n', (select max(n) + 1 from runs_runs)))).* from runs_runs r where id = $1`,
        [first.id, JSON.stringify({ ...made, id, request_id: id, session_id: session, without: isIn(0.5) ? some([...all, ...(isIn(0.1) ? [id] : [])], one([0.3, 0.9, 1])) : [], created_at: s.platform.clock.now() })],
      )
      all.push(id)
      if (isIn(0.1)) removed.add(id)
    }
  }

  async function closedBefore(ids: readonly string[], asked: string | null): Promise<Set<string>> {
    const rows = await givenBefore(db, workspace, ids)
    const onPage = new Set(asked === null ? [] : await s.records.withOrigins(workspace, [asked]))
    const isOfPage = (row: Given, id: string) => id === asked || (row.document_id === asked && onPage.has(id) && !row.named.includes(id))
    const refs = rows.flatMap(row => row.given.filter(id => !isOfPage(row, id)).map(id => ({ run: row.id, id, at: row.created_at })))
    const closed = new Set([...(await s.records.closedRefs(workspace, refs)).map(({ run }) => run), ...rows.flatMap(row => (row.read_runs.some(run => removed.has(run)) ? [row.id] : []))])
    const known = new Set(rows.map(({ id }) => id))
    return new Set(ids.filter(id => !known.has(id) || upToBefore(rows, id).some(run => closed.has(run.id))))
  }

  async function allowedBefore(tx: Tx, person: AccountId, ids: ReadonlySet<string>, editing: string | null): Promise<Set<string>> {
    const rows = await givenBefore(tx, workspace, [...ids])
    const open = await s.records.openRunSources(tx, { workspace, person }, [...new Set(rows.flatMap(row => [...row.given, ...row.named, ...(row.project_id ? [row.project_id] : [])]))])
    const sourceOpen = (row: Given, id: string) => open(id, ...kindsBefore(row, id))
    const origins = editing && open(editing, 'documents') && rows.some(row => row.given.some(id => !sourceOpen(row, id))) ? new Set(await s.records.withOrigins(workspace, [editing], { tx })) : null
    const sourcesOpen = (row: Given) =>
      (row.project_id === null || open(row.project_id, 'projects')) &&
      (row.issue_id === null || open(row.issue_id, 'issues')) &&
      row.documents.every(id => open(id, 'documents')) &&
      row.named.every(id => sourceOpen(row, id)) &&
      row.given.every(id => sourceOpen(row, id) || (row.document_id === editing && !!origins?.has(id)))
    return new Set(rows.flatMap(row => {
      if (!ids.has(row.id)) return []
      const turns = upToBefore(rows, row.id)
      return turns.includes(row) && turns.every(sourcesOpen) ? [row.id] : []
    }))
  }

  async function closedForBefore(person: AccountId, ids: readonly RunId[]): Promise<Set<string>> {
    return db.tx(async tx => {
      const { rows } = await tx.query<{ id: RunId; document_id: string | null }>('select id, document_id from runs_runs where account_id = $1 and id = any($2)', [workspace, ids])
      const closed = new Set<string>()
      for (const [documentId, asked] of Map.groupBy(rows, row => row.document_id)) {
        const allowed = await allowedBefore(tx, person, new Set(asked.map(({ id }) => id)), documentId)
        for (const { id } of asked) if (!allowed.has(id)) closed.add(id)
      }
      return closed
    })
  }

  const seen = { closed: 0, open: 0, shut: 0, readable: 0 }
  async function compare(chats: readonly string[], at: string) {
    const { rows } = await db.query<{ id: RunId }>('select id from runs_runs where session_id = any($1) order by n', [chats])
    const every = rows.map(({ id }) => id)
    for (const ids of [every, some(every, 0.3)]) {
      for (const asked of [null, one(pages)]) {
        const was = await closedBefore([...ids, 'run_nobody_knows'], asked)
        assert.deepEqual(sorted(await s.runs.closedRuns(workspace, [...ids, 'run_nobody_knows'], { asked })), sorted(was), `${at}, page ${asked}`)
        seen.closed += was.size - 1
        seen.open += ids.length + 1 - was.size
      }
      for (const person of readers) {
        const was = await closedForBefore(person, ids)
        assert.deepEqual(sorted(await s.runs.chats.closedFor({ workspace, person }, ids)), sorted(was), `${at}, for ${person}`)
        seen.shut += was.size
        seen.readable += ids.length - was.size
      }
    }
  }

  const gone = new Set<string>()
  const again = async (collection: 'issues' | 'documents', id: string) => {
    gone.delete(id)
    await change(collection, id, 'put', collection === 'issues' ? issue(id) : page(id))
  }
  for (let round = 0; round < ROUNDS; round++) {
    if (round === ROUNDS - 1) await change('teams', 'quiet', 'patch', { members: [workspace] })
    const chats = [0, 1, 2].map(at => `ses-${round}-${at}`)
    await addTurns(chats, 14)
    await compare(chats, `round ${round}, made`)
    for (let step = 0; step < 4; step++) {
      s.platform.clock.advance(60_000)
      const collection = one(['issues', 'documents'] as const)
      const id = one(collection === 'issues' ? issues : pages)
      if (gone.has(id)) await again(collection, id)
      else if (isIn(0.25)) {
        gone.add(id)
        await change(collection, id, 'delete')
      } else await change(collection, id, 'patch', collection === 'issues' ? { importedPrivate: isIn(0.5), team: isIn(0.3) ? one(teams) : null } : { visibility: one(['Workspace', 'Only you']) })
      await addTurns(chats, 2 + below(3))
      await compare(chats, `round ${round}, step ${step}`)
    }
  }
  for (const [name, count] of Object.entries(seen)) assert.ok(count > 100, `${name}: ${count}`)
})

test('a turn behind a Factory turn is open only to a person who may use the Factory, unless it left that turn out', async () => {
  const { s, db, workspace, readers } = await studio()
  const first = await s.start({ sessionId: 'ses-first' })
  await s.runs.stop(workspace, first.id)
  for (const [kind, more] of Object.entries({ chat: { factory: { record: null } }, build: { work: { action: 'build' } } })) {
    const [plain, made, behind, without] = ['plain', 'made', 'behind', 'without'].map(name => `run_${kind}_${name}` as RunId)
    for (const [id, own] of [[plain, {}], [made, more], [behind, {}], [without, { without: [made] }]] as const) {
      await db.query(
        `insert into runs_runs select (jsonb_populate_record(r, $2::jsonb || jsonb_build_object('n', (select max(n) + 1 from runs_runs)))).* from runs_runs r where id = $1`,
        [first.id, JSON.stringify({ id, request_id: id, session_id: `ses-${kind}`, ...own })],
      )
    }
    const closed = async (person: AccountId) => sorted(await s.runs.chats.closedFor({ workspace, person }, [plain!, behind!, without!]))
    assert.deepEqual(await closed(readers[0]!), [], 'the owner may use the Factory')
    assert.deepEqual(await closed(readers[1]!), [behind], 'this person may not')
  }
})
