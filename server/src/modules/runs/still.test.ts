import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type MachineId, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import { waitFor } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { changedNothing } from './testing/saved.ts'
import { CLAUDE, setup } from './testing/setup.ts'

const REPO = 'github.com/acme/app'
const BUILDER = { version: LATEST_RUNNER_VERSION, commands: true, repos: [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github' }] }

const ended = async (): Promise<void> => {
  throw new HttpError(403, 'connection_ended', 'This connection has ended.')
}
const REFUSED = { code: 'connection_ended' }

async function bench() {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const desk = await s.pair(accountId, 'Desk')
  const claim = async () => (await s.poll(desk.token, [], [CLAUDE], BUILDER)).flatMap(c => (c.type === 'run' ? [c.run] : []))
  await claim()
  const account = (await s.machines.signIns(s.platform.db, accountId, desk.machineId))[0]?.id ?? ''
  const stored = async () => {
    const { rows: tables } = await s.platform.db.query<{ name: string }>('select tablename as name from pg_tables where schemaname = current_schema() and tablename <> $1 order by 1', ['connection'])
    assert.ok(tables.length > 10)
    return Object.fromEntries(await Promise.all(tables.map(async ({ name }) => [name, (await s.platform.db.query(`select to_jsonb(t) as row from "${name}" t order by to_jsonb(t)::text`)).rows] as const)))
  }
  const leavesNothing = async (act: () => Promise<unknown>) => {
    await waitFor('the texts of all files', async () => !JSON.stringify(await stored()).includes('"text_status":"pending"'))
    const before = await stored()
    await assert.rejects(act(), REFUSED)
    assert.deepEqual(await stored(), before)
    assert.deepEqual(await claim(), [])
  }
  const asks = async (input: Partial<StartInput> = {}) => {
    const run = await s.start(accountId, input)
    const [spec] = await claim()
    assert.equal(spec?.id, run.id)
    assert.equal((await s.report(desk.token, run.id, spec!.leaseToken, [{ seq: 1, type: 'question', text: 'Which floor?' }])).status, 200)
    await changedNothing(s.platform.db, run.id)
    return run
  }
  return { ...s, accountId, desk, claim, account, leavesNothing, asks }
}

const build = (accountId: AccountId, machineId: MachineId, account: string) => ({
  sessionId: 'wo-1', requestId: 'attempt-1', startedBy: accountId, title: 'WO-1', message: 'Build it', prompt: 'Build it.', agent: 'claude', machineId,
  work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add the job', repository: REPO, from: null, account, proxy: null } satisfies WorkSpec,
} satisfies StartInput)

test('a start refused at once leaves nothing, also with a file and also when the request came before', async () => {
  const s = await bench()
  const { id } = await s.files.put(s.accountId, { name: 'plan.docx', body: readFileSync(new URL('./fixtures/report.docx', import.meta.url)), source: 'upload' })
  await waitFor('the text of the file', async () => (await s.files.meta(s.accountId, id))?.text.status === 'ok')
  const input = { sessionId: 'talk', requestId: 'one', startedBy: s.accountId, message: 'Read it', inputs: [{ fileId: id, path: 'inputs/plan.docx' }] } satisfies StartInput
  await s.leavesNothing(() => s.runs.start(s.accountId, input, { still: ended }))
  const run = await s.runs.start(s.accountId, input)
  assert.deepEqual((await s.claim())[0]?.inputs.map(({ path }) => path), ['inputs/plan.docx', 'inputs/plan.docx.txt'])
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'running')
  await s.leavesNothing(() => s.runs.start(s.accountId, input, { still: ended }))
})

test('a refused build leaves nothing, in its own transaction and in the one it was given', async () => {
  const s = await bench()
  const input = build(s.accountId, s.desk.machineId, s.account)
  await s.leavesNothing(() => s.runs.start(s.accountId, input, { still: ended }))
  await s.leavesNothing(() => s.platform.db.tx(tx => s.runs.start(s.accountId, input, { tx, still: ended })))
  const seen: Tx[] = []
  await s.platform.db.tx(async tx => {
    await s.runs.start(s.accountId, input, { tx, still: async inside => void seen.push(inside) })
    assert.deepEqual(seen, [tx])
  })
  assert.equal((await s.claim()).length, 1)
})

const kept = async (q: Queryable) => (await q.query<{ run: string }>('select run from beside')).rows.map(({ run }) => run)
const writeBeside = async (tx: Tx, { id }: { id: string }) => void (await tx.query('insert into beside values ($1)', [id]))

test('what is asked for beside a start is written in its transaction, for a chat and for a build, and is there to be looked at before the commit', async () => {
  const s = await bench()
  const { db } = s.platform
  await db.query('create table beside (run text not null)')
  const started: string[] = []
  const looked: string[][] = []
  for (const input of [{ sessionId: 'talk', startedBy: s.accountId, message: 'Go' }, build(s.accountId, s.desk.machineId, s.account)] satisfies StartInput[]) {
    const before = started.length
    await s.leavesNothing(() => db.during(async tx => { if ((await kept(tx)).length > before) await ended() }, () => s.runs.start(s.accountId, input, { also: writeBeside })))
    started.push((await db.during(async tx => void looked.push(await kept(tx)), () => s.runs.start(s.accountId, input, { also: writeBeside }))).id)
    assert.deepEqual([looked.at(-1), await kept(db)], [started, started])
    await s.claim()
  }
})

test('a refused answer leaves the question as it was, for a chat and for a build', async () => {
  const s = await bench()
  const chat = await s.asks({ sessionId: 'talk' })
  const work = await s.asks(build(s.accountId, s.desk.machineId, s.account))
  for (const run of [chat, work]) {
    await s.leavesNothing(() => s.runs.answer(s.accountId, run.id, { startedBy: s.accountId, text: 'The third', requestId: `answer-${run.id}` }, { still: ended }))
    assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'waiting_input')
    const next = await s.runs.answer(s.accountId, run.id, { startedBy: s.accountId, text: 'The third', requestId: `answer-${run.id}` }, { still: async () => {} })
    assert.equal(next.sessionId, run.sessionId)
    assert.deepEqual((await s.claim()).map(({ id }) => id), [next.id])
  }
})

test('a refused stop lets the work go on', async () => {
  const s = await bench()
  const run = await s.start(s.accountId)
  const before = await s.runs.get(s.accountId, run.id)
  await assert.rejects(s.runs.stop(s.accountId, run.id, { still: ended }), REFUSED)
  assert.deepEqual(await s.runs.get(s.accountId, run.id), before)
  assert.equal((await s.runs.stop(s.accountId, run.id, { still: async () => {} }))?.state, 'stopped')
})

test('the check runs in the transaction that writes the run: what ends while the start gets ready stops it', async () => {
  const s = await bench()
  const { db } = s.platform
  await db.query('create table connection (open boolean not null)')
  await db.query('insert into connection values (true)')
  let looks = 0
  const still = async (tx: Tx) => {
    looks++
    const { rows } = await tx.query<{ open: boolean }>('select open from connection for share')
    if (!rows[0]?.open) await ended()
  }
  s.runs.promptRules(async () => {
    await db.query('update connection set open = false')
    return null
  })
  await s.leavesNothing(() => s.runs.start(s.accountId, { sessionId: 'talk', startedBy: s.accountId, message: 'Go' }, { still }))
  assert.equal(looks, 2)
})

test('what ends after the check waits until the run is written', async () => {
  const s = await bench()
  const { db } = s.platform
  await db.query('create table connection (open boolean not null)')
  await db.query('insert into connection values (true)')
  let closing: Promise<number> | undefined
  let looks = 0
  const still = async (tx: Tx) => {
    await tx.query('select open from connection for share')
    if (++looks === 2) closing = db.tx(async other => {
      await other.query('update connection set open = false')
      return (await other.query('select 1 from runs_runs where account_id = $1', [s.accountId])).rowCount
    })
  }
  const run = await s.runs.start(s.accountId, { sessionId: 'talk', startedBy: s.accountId, message: 'Go' }, { still })
  assert.equal(run.state, 'queued')
  assert.equal(await closing, 1)
})

test('a repeated request for an issue that closed since is refused, and does not give the earlier run back', async () => {
  const s = await bench()
  const issue = (mutationId: string, data: object) => s.records.mutate<string>(s.accountId, 'browser', [{ mutationId, collection: 'issues', id: 'ADV-1', op: 'put', data: { title: 'Report', ...data } }])
  await issue('made', {})
  const input = { sessionId: 'talk', requestId: 'one', startedBy: s.accountId, issueId: 'ADV-1', message: 'Go' } satisfies StartInput
  const run = await s.runs.start(s.accountId, input)
  await issue('closed', { importedPrivate: true })
  const again = async (refusedAt: number) => {
    let looks = 0
    const { id } = await s.runs.start(s.accountId, input, { still: async () => (++looks === refusedAt ? ended() : undefined) })
    return { id, looks }
  }
  assert.deepEqual(await again(0), { id: run.id, looks: 2 })
  await s.leavesNothing(() => again(2))
})

test('the check comes before every other statement of its transaction, so its lock is taken before any lock of Runs', async t => {
  const s = await bench()
  const { db } = s.platform
  await db.query('create table connection (open boolean not null)')
  await db.query('insert into connection values (true)')
  const CHECK = 'select open from connection for share'
  const still = async (tx: Tx) => void await tx.query(CHECK)
  const work = build(s.accountId, s.desk.machineId, s.account)
  const chat = await s.asks({ sessionId: 'asked' })
  const built = await s.asks({ ...work, sessionId: 'wo-2', requestId: 'attempt-2', work: { ...work.work, order: 'wor_2' } })
  const real = db.tx
  let said: string[][] = []
  t.mock.method(db, 'tx', (fn: (tx: Tx) => Promise<unknown>, ...limits: []) => real.call(db, tx => {
    const statements: string[] = []
    said.push(statements)
    const query: Tx['query'] = (sql, params) => {
      statements.push(sql)
      return tx.query(sql, params)
    }
    return fn({ ...tx, query })
  }, ...limits))
  let started = ''
  const acts: Record<string, () => Promise<unknown>> = {
    'start a chat': async () => started = (await s.runs.start(s.accountId, { sessionId: 'talk', startedBy: s.accountId, message: 'Go', machineId: s.desk.machineId }, { still })).id,
    'start a build': () => s.runs.start(s.accountId, work, { still }),
    'answer a chat': () => s.runs.answer(s.accountId, chat.id, { startedBy: s.accountId, text: 'The third' }, { still }),
    'answer a build': () => s.runs.answer(s.accountId, built.id, { startedBy: s.accountId, text: 'The third' }, { still }),
    stop: () => s.runs.stop(s.accountId, started as typeof chat.id, { still }),
  }
  for (const [name, act] of Object.entries(acts)) {
    said = []
    await act()
    const writes = said.filter(statements => statements.some(sql => /^\s*(insert into|update) runs_runs/.test(sql)))
    assert.equal(writes.length, 1, name)
    assert.ok(writes[0]!.length > 1, name)
    for (const statements of said.filter(one => one.includes(CHECK) || writes.includes(one))) assert.equal(statements.indexOf(CHECK), 0, name)
  }
})

test('what a start, an answer and a stop touched is told in the transaction that wrote it, also when the request came before, and a refusal there leaves nothing', async () => {
  const s = await bench()
  const told: unknown[] = []
  const refuses = { done: ended }
  const tells = {
    async done(tx: Tx, touched: readonly { kind: 'run'; id: RunId; before: number | null; after: number }[]) {
      const [run] = touched
      assert.ok(run)
      assert.ok(await s.runs.get(s.accountId, run.id, { tx }))
      told.push([touched.length, run.kind, run.id, run.before === null ? 'new' : run.after > run.before ? 'changed' : 'same'])
    },
  }
  const take = () => told.splice(0)
  const work = build(s.accountId, s.desk.machineId, s.account)
  for (const [name, input] of Object.entries({ chat: { sessionId: 'talk', requestId: 'one', startedBy: s.accountId, message: 'Go' }, build: work } satisfies Record<string, StartInput>)) {
    await s.leavesNothing(() => s.runs.start(s.accountId, input, refuses))
    const run = await s.runs.start(s.accountId, input, tells)
    assert.deepEqual(take(), [[1, 'run', run.id, 'new']], name)
    assert.equal((await s.runs.start(s.accountId, input, tells)).id, run.id)
    assert.deepEqual(take(), [[1, 'run', run.id, 'same']], name)
    const [spec] = await s.claim()
    assert.equal((await s.report(s.desk.token, run.id, spec!.leaseToken, [{ seq: 1, type: 'question', text: 'Which floor?' }])).status, 200)
    const answer = { startedBy: s.accountId, text: 'The third', requestId: `answer-${name}` }
    await s.leavesNothing(() => s.runs.answer(s.accountId, run.id, answer, refuses))
    const next = await s.runs.answer(s.accountId, run.id, answer, tells)
    assert.deepEqual(take(), [[1, 'run', next.id, 'new']], name)
    await assert.rejects(s.runs.stop(s.accountId, next.id, refuses), REFUSED)
    assert.equal((await s.runs.get(s.accountId, next.id))?.state, 'queued', name)
    await s.runs.stop(s.accountId, next.id, tells)
    assert.deepEqual(take(), [[1, 'run', next.id, 'changed']], name)
    await s.runs.stop(s.accountId, next.id, tells)
    assert.deepEqual(take(), [[1, 'run', next.id, 'same']], name)
  }
  assert.equal(await s.runs.stop(s.accountId, 'run_nowhere' as RunId, tells), null)
  assert.deepEqual(take(), [])
})
