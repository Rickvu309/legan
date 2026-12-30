import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { LATEST_RUNS } from './latest.ts'
import { claimedRun, setup } from './testing/setup.ts'

test('the latest run of each session comes back once, with why it waits, what it asked and how it ended', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const waits = await s.start(accountId, { sessionId: 'ses-waits' })
  const { token } = await s.pair(accountId)
  const [spec] = await s.claim(token)
  assert.equal(spec?.id, waits.id)
  await s.report(token, waits.id, spec!.leaseToken, [{ seq: 1, type: 'question', text: 'Which year?' }])
  const [asked] = await s.runs.latest(accountId)
  assert.deepEqual([asked?.id, asked?.state, asked?.question, asked?.queuedCause, asked?.endedAt], [waits.id, 'waiting_input', 'Which year?', null, s.platform.clock.now().toISOString()])
  const next = await s.runs.answer(accountId, waits.id, { startedBy: accountId, text: '2026' })
  const alone = await s.start(accountId, { sessionId: 'ses-factory', factory: { record: null } })
  await claimedRun(s)
  const latest = await s.runs.latest(accountId)
  assert.deepEqual(latest.map(run => [run.id, run.sessionId, run.state, run.factory]).toSorted(), [[next.id, 'ses-waits', 'queued', null], [alone.id, 'ses-factory', 'queued', { record: null }]].toSorted())
})

test('the latest run of a session has the sources of every run in it, each once', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  for (const sources of [['doc-1', 'ISS-1'], [], ['doc-2', 'doc-1'], []]) {
    await s.start(accountId, { sessionId: 'ses-1', sources })
    const [spec] = await s.claim(token)
    assert.ok(spec)
    await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'done', result: 'Ready.' }])
  }
  await s.start(accountId, { sessionId: 'ses-2' })
  assert.deepEqual((await s.runs.latest(accountId)).map(run => [run.sessionId, run.sources.toSorted()]), [['ses-1', ['ISS-1', 'doc-1', 'doc-2']], ['ses-2', []]])
})

async function planOf(runs: number, sessions: number, sources: readonly string[]) {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  await s.start(accountId, { sessionId: 'ses-seed', sources: [...sources] })
  const { rows: columns } = await s.platform.db.query<{ name: string }>(`select column_name as name from information_schema.columns where table_name = 'runs_runs' and column_name not in ('id', 'n', 'request_id', 'account_id', 'session_id')`)
  const rest = columns.map(column => column.name).join(', ')
  await s.platform.db.query(
    `insert into runs_runs (id, request_id, account_id, session_id, ${rest}) select 'run_plan_' || i, null, case when i <= $2 then $1 else 'acct_other_' || i % 5 end, 'ses-' || i % $3, ${rest}
     from runs_runs, generate_series(1, 12000) i where account_id = $1`,
    [accountId, runs, sessions],
  )
  await s.platform.db.query('analyze runs_runs')
  const { rows } = await s.platform.db.query<{ 'QUERY PLAN': string }>(`explain (analyze, buffers) ${LATEST_RUNS}`, [accountId])
  return { plan: rows.map(row => row['QUERY PLAN']).join('\n'), latest: await s.runs.latest(accountId) }
}

test('a large account reads its latest runs through an index of the account', async t => {
  const { plan, latest } = await planOf(4000, 800, [])
  t.diagnostic(plan)
  assert.match(plan, /Index Cond: \(account_id = /)
  assert.doesNotMatch(plan, /Seq Scan/)
  assert.equal(latest.length, 801)
})

test('a chat of many runs carries its sources once, not once for each run', async t => {
  const sources = Array.from({ length: 10 }, (_, i) => `doc-${i}`)
  const { plan, latest } = await planOf(4000, 4, sources)
  t.diagnostic(plan)
  assert.doesNotMatch(plan, /Seq Scan|Disk:|temp read|temp written/)
  assert.deepEqual(latest.map(run => run.sources), Array.from({ length: 5 }, () => sources))
})
