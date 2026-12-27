import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkSpec } from '../../../../shared/index.ts'
import type { AccountId } from '../../platform/index.ts'
import { DELETE_OLD_QUIET } from './sweepQuiet.ts'
import { newAccount, setup } from './testing/setup.ts'

type Row = { account?: AccountId; order?: string | null; machine?: string | null; repository?: string; pull?: number | null; state?: string; quiet?: boolean; request?: string; action?: string }

async function sweptBench() {
  const s = await setup()
  const mine = newAccount()
  let n = 0
  const add = async ({ account = mine, order = 'wor_1', machine = null, repository = 'github.com/acme/app', pull = 7, state = 'done', quiet = true, request, action = 'deliver' }: Row = {}) => {
    const id = `run_${String(++n).padStart(3, '0')}`
    const work = { action, order, key: 'WO-1', attempt: 1, repository, pullRequest: pull, ...(quiet && { quiet }) } as unknown as WorkSpec
    await s.platform.db.query(
      `insert into runs_runs (id, account_id, session_id, request_id, agent, message, prompt, inputs, folder, state, created_at, work, machine_id, last_seq, shown_seq) values ($1, $2, $3, $4, 'claude', 'Check', '', '[]', 'f', $5, now(), $6, $7, 1, 1)`,
      [id, account, `pull-${order}`, request ?? `timer:${id}`, state, JSON.stringify(work), machine],
    )
    await s.platform.db.query(`insert into runs_events (run_id, seq, type, data, created_at) values ($1, 1, 'started', '{}', now())`, [id])
    return id
  }
  const compared = (more: Row = {}) => add({ action: 'compare', order: null, pull: null, machine: 'mach_1', request: `req_${n}`, ...more })
  const left = async () => {
    const { rows } = await s.platform.db.query<{ id: string }>('select id from runs_runs order by n')
    const events = await s.platform.db.query<{ id: string }>('select run_id as id from runs_events order by run_id')
    assert.deepEqual(events.rows.map(row => row.id), rows.map(row => row.id).toSorted())
    return rows.map(row => row.id)
  }
  const sweep = async () => {
    for (let i = 0; i < 5; i++) await s.runs.sweep()
    return left()
  }
  return { ...s, mine, add, compared, left, sweep }
}

test('of the finished quiet checks of a pull request only the latest answer stays, with its events', async () => {
  const s = await sweptBench()
  await s.add()
  await s.add({ state: 'failed' })
  await s.add({ state: 'stopped' })
  const latest = await s.add()
  assert.deepEqual(await s.sweep(), [latest])
  assert.deepEqual(await s.sweep(), [latest])
})

test('the latest answer stays when later checks failed or were lost', async () => {
  const s = await sweptBench()
  const answer = await s.add()
  await s.add({ state: 'failed' })
  const failed = await s.add({ state: 'failed' })
  const lost = await s.add({ state: 'lost' })
  assert.deepEqual(await s.sweep(), [answer, failed, lost])
})

test('a build, a delivery and a check a person started all stay', async () => {
  const s = await sweptBench()
  const kept = [
    await s.add({ quiet: false, request: 'attempt:wor_1:1', action: 'build', pull: null }),
    await s.add({ quiet: false, request: 'deliver:dlv_1', pull: null }),
    await s.add({ quiet: false, request: 'refresh:dlv_1:a' }),
    await s.add({ quiet: false, request: 'refresh:dlv_1:b' }),
    await s.add({ quiet: false }),
    await s.add({ request: 'refresh:dlv_1:c' }),
    await s.add({ action: 'build' }),
  ]
  const latest = await s.add()
  assert.deepEqual(await s.sweep(), [...kept, latest])
})

test('a quiet check that has not ended stays, and does not count as an answer', async () => {
  const s = await sweptBench()
  const kept = [await s.add({ state: 'lost' }), await s.add({ state: 'waiting_input' }), await s.add(), await s.add({ state: 'lost' }), await s.add({ order: 'wor_2', state: 'failed' }), await s.add({ order: 'wor_2', state: 'lost' })]
  assert.deepEqual(await s.sweep(), kept)
})

test('the answers of another account, work order, repository or pull request stay', async () => {
  const s = await sweptBench()
  const kept = [await s.add({ account: newAccount() }), await s.add({ order: 'wor_2' }), await s.add({ repository: 'github.com/acme/other' }), await s.add({ pull: 8 }), await s.add()]
  assert.deepEqual(await s.sweep(), kept)
})

test('a check a person pressed later is no reason to delete the latest quiet answer', async () => {
  const s = await sweptBench()
  const kept = [await s.add(), await s.add({ quiet: false, request: 'refresh:dlv_1:a' })]
  assert.deepEqual(await s.sweep(), kept)
})

test('of the finished comparisons of a repository on one computer only the latest answer stays, with its events', async () => {
  const s = await sweptBench()
  await s.compared()
  await s.compared({ state: 'failed' })
  await s.compared({ state: 'stopped' })
  const latest = await s.compared()
  assert.deepEqual(await s.sweep(), [latest])
  const failed = await s.compared({ state: 'failed' })
  assert.deepEqual(await s.sweep(), [latest, failed])
})

test('a comparison that has not ended stays, and so do those of another account, computer or repository and the checks beside them', async () => {
  const s = await sweptBench()
  const kept = [
    await s.compared({ account: newAccount() }), await s.compared({ machine: 'mach_2' }), await s.compared({ repository: 'github.com/acme/other' }), await s.add({ machine: 'mach_1' }),
    await s.compared({ state: 'lost' }), await s.compared(), await s.compared({ state: 'waiting_input' }), await s.compared({ state: 'lost' }),
  ]
  assert.deepEqual(await s.sweep(), kept)
})

test('the clean-up reads quiet checks through their own index, never all runs', async t => {
  const s = await sweptBench()
  await s.add()
  const { rows: columns } = await s.platform.db.query<{ name: string }>(`select column_name as name from information_schema.columns where table_name = 'runs_runs' and column_name not in ('id', 'n', 'request_id', 'account_id', 'session_id', 'work')`)
  const rest = columns.map(column => column.name).join(', ')
  const copy = (id: string, account: string, work: string, count: number) => s.platform.db.query(
    `insert into runs_runs (id, request_id, account_id, session_id, work, ${rest}) select ${id}, 'timer:' || i, ${account}, 'ses-' || i % 800, ${work}, ${rest} from runs_runs, generate_series(1, ${count}) i where id = 'run_001'`)
  await copy(`'run_built_' || i`, `'acct_' || i % 5`, `work - 'quiet' || jsonb_build_object('action', 'build', 'order', 'wor_' || i % 3000)`, 12_000)
  await copy(`'run_kept_' || i`, `'acct_quiet_' || i % 5`, `work || jsonb_build_object('order', 'wor_' || i)`, 1000)
  await copy(`'run_compared_' || i`, `'acct_compared_' || i % 5`, `work || jsonb_build_object('action', 'compare', 'order', null, 'repository', 'github.com/acme/app-' || i)`, 1000)
  await s.platform.db.query('analyze runs_runs')
  const plan = (await s.platform.db.query<{ 'QUERY PLAN': string }>(`explain (analyze, buffers) ${DELETE_OLD_QUIET}`)).rows.map(row => row['QUERY PLAN']).join('\n')
  t.diagnostic(plan)
  assert.match(plan, /runs_runs_quiet/)
  assert.doesNotMatch(plan, /Seq Scan on runs_runs/)
})
