import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { migrate, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { ASK_LIMITS, askedFor, askedQuery } from './store.ts'

const ACCOUNT = 'acct_asked' as AccountId
const ISSUE = 'ISS-1'

async function setup(t: TestContext) {
  const { db, close } = await testPlatform()
  t.after(close)
  await migrate(db, [{ name: 'channels', migrations: new URL('./migrations/', import.meta.url) }])
  const run = (id: string, issue: string | null = ISSUE) =>
    db.query('insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) values ($1, $2, $3, $1, now())', [id, ACCOUNT, issue])
  const says = (id: string, { runId = null, joinedTo = null, account = ACCOUNT }: { runId?: string | null; joinedTo?: string | null; account?: string } = {}) =>
    db.query(
      `insert into channels_inbound (id, channel, source_id, account_id, status, kind, payload, received_at, run_id, joined_to)
       values ($1, 'email', $1, $2, 'accepted', 'new', jsonb_build_object('id', $1::text, 'text', 'pdf'), now(), $3, $4)`,
      [id, account, runId, joinedTo],
    )
  const asked = async (id: string, issueId: string | null = ISSUE) =>
    (await askedFor(db, ACCOUNT, { id, issueId })).map(({ payload, runs }) => [(payload as { id: string }).id, ...runs.toSorted()])
  return { db, run, says, asked }
}

test('joined messages count for the work of the message they joined, whichever came first, and deleted ones for none', async t => {
  const { db, run, says, asked } = await setup(t)
  await run('early')
  await run('now')
  await run('alone', null)
  await says('first')
  await says('photo', { joinedTo: 'first', runId: 'now' })
  await says('stranger', { joinedTo: 'first', account: 'acct_other' })
  await says('last', { runId: 'early' })
  await says('own', { runId: 'alone' })
  assert.deepEqual(await asked('now'), [['photo', 'now'], ['last', 'early']])
  await db.query("update channels_inbound set run_id = 'early' where id = 'first'")
  assert.deepEqual(await asked('now'), [['photo', 'early', 'now'], ['last', 'early'], ['first', 'early']])
  assert.deepEqual(await asked('alone', null), [['own', 'alone']])
  await db.query("update channels_inbound set text_deleted_at = now() where id = 'first'")
  assert.deepEqual(await asked('early'), [['last', 'early'], ['photo', 'early', 'now']])
  await db.query("update channels_inbound set joined_to = null where id = 'photo'")
  assert.deepEqual(await asked('early'), [['last', 'early'], ['photo', 'now']])
})

test('with 5,000 messages on an issue the look reads as many as with 100', async t => {
  const { db, run } = await setup(t)
  type Plan = { 'Relation Name'?: string; 'Node Type': string; 'Actual Rows': number; 'Actual Loops': number; 'Rows Removed by Filter'?: number; Plans?: Plan[] }
  const reads = async (runId: string, issueId: string) => {
    const { sql, params } = askedQuery(ACCOUNT, { id: runId, issueId })
    const { rows } = await db.query<{ 'QUERY PLAN': Array<{ Plan: Plan }> }>(`explain (analyze, format json) ${sql}`, params)
    const count = (plan: Plan): number =>
      (plan['Relation Name'] ? (plan['Actual Rows'] + (plan['Rows Removed by Filter'] ?? 0)) * plan['Actual Loops'] : 0) + (plan.Plans ?? []).reduce((sum, child) => sum + count(child), 0)
    const plan = rows[0]?.['QUERY PLAN'][0]?.Plan
    assert.ok(plan)
    return count(plan)
  }
  for (const [issue, messages, runs] of [['few', 100, 1], ['many', 5000, 1], ['few-runs', 100, 100], ['many-runs', 5000, 5000]] as const) {
    await db.query("insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) select $1 || '-' || n, $2, $1, '', now() from generate_series(0, $3::int - 1) n", [issue, ACCOUNT, runs])
    await db.query(
      `insert into channels_inbound (id, channel, source_id, account_id, status, kind, payload, received_at, run_id)
       select $1 || '-' || n, 'email', $1 || '-' || n, $2, 'accepted', 'new', '{"text": "hello"}', now(), $1 || '-' || n % $4::int from generate_series(1, $3::int) n`,
      [issue, ACCOUNT, messages, runs],
    )
    await run(`${issue}-next`, issue)
  }
  await db.query('analyze')
  const most = ASK_LIMITS.searched * 10
  for (const issue of ['few', 'few-runs']) for (const runId of ['0', 'next']) {
    const [small, large] = [await reads(`${issue}-${runId}`, issue), await reads(`${issue.replace('few', 'many')}-${runId}`, issue.replace('few', 'many'))]
    t.diagnostic(`${issue} ${runId}: ${small} rows with 100 messages, ${large} with 5,000`)
    assert.ok(small <= most && large <= most, `${small} and ${large} rows`)
  }
})
