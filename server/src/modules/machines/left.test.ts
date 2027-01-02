import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { DetectedAccount, PlansLeft } from '../../../../shared/index.ts'
import { newId, type AccountId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'
import { fullUntil, readableLeft } from './left.ts'

const MINUTE = 60_000
const MARK = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const RESETS = '2030-01-01T00:00:00.000Z'
const claude = (over: Partial<DetectedAccount> = {}): DetectedAccount => ({ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: MARK, mark: MARK, expiresAt: null, ...over })
const codex = (over: Partial<DetectedAccount> = {}): DetectedAccount => claude({ agent: 'codex', method: 'chatgpt', plan: 'pro', ...over })
const said = (used: number, over: object = {}) => ({ agent: 'claude', window: 'five_hour', used, resetsAt: RESETS, agoMs: 0, ...over })
const SOURCE = `claude/mark/${MARK}`

async function setup(t: TestContext) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const ready = handle
  setPollHold(platform, 0)
  const { accountId, headers } = await testSignIn(app, platform)
  const pair = async (owner?: AccountId) => {
    const { code } = await ready.createPairingCode(accountId, owner)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Studio', os: 'Linux' }) })
    const { token, machineId } = (await res.json()) as { token: string; machineId: MachineId }
    const poll = async (left?: unknown, accounts: DetectedAccount[] = [claude()]) => {
      const answer = await app.request('/api/runner/poll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ agents: [], running: [], accounts, ...(left !== undefined && { left }) }) })
      assert.equal(answer.status, 200)
      await answer.text()
    }
    return { machineId, poll }
  }
  const left = async () => ((await (await app.request('/api/machines/left', { headers })).json()) as PlansLeft).plans
  const stored = async () => (await platform.db.query<{ used: number; reported_at: Date }>('select * from machines_plan_windows order by sign_in_id, window_name')).rows
  const saves = async () => (await platform.db.query<{ shown_rev: number }>('select shown_rev from machines_accounts')).rows.map(row => row.shown_rev)
  const iso = (ago = 0) => new Date(platform.clock.now().getTime() - ago).toISOString()
  const disconnect = async (machine: MachineId) => {
    const { rows: [row] } = await platform.db.query<{ id: string }>('select id from machines_accounts where machine_id = $1', [machine])
    assert.equal((await app.request(`/api/machines/${machine}/accounts/${row?.id}`, { method: 'DELETE', headers })).status, 204)
  }
  return { app, disconnect, platform, machines: ready, accountId, headers, pair, left, stored, saves, iso }
}

test('a window is kept with its name, the share used, its reset time and the time of the report, and nothing else a computer sends', async t => {
  const s = await setup(t)
  const { poll } = await s.pair()
  await poll([said(38, { agoMs: 2 * MINUTE, email: 'minh@example.com', spent: 12 }), said(10, { window: 'seven_day', resetsAt: null })])
  assert.deepEqual(await s.left(), [{ source: SOURCE, windows: [
    { window: 'seven_day', used: 10, resetsAt: null, reportedAt: s.iso() },
    { window: 'five_hour', used: 38, resetsAt: RESETS, reportedAt: s.iso(2 * MINUTE) },
  ] }])
  assert.deepEqual((await s.stored()).map(row => Object.keys(row).toSorted().join()), ['account_id,reached,reported_at,resets_at,sign_in_id,source,used,window_name', 'account_id,reached,reported_at,resets_at,sign_in_id,source,used,window_name'])
  assert.equal((await s.app.request('/api/machines/left')).status, 401)
})

test('what makes no sense is left out, and the rest of the report still counts', () => {
  assert.deepEqual(readableLeft([said(5), said(101), said(-1), said(1.5), said(5, { window: 'Five hour!' }), said(5, { agent: 'somebody' }), said(5, { agoMs: -1 }), 7, null]), [said(5)])
  assert.deepEqual(readableLeft([said(5, { resetsAt: 'soon' })]), [said(5, { resetsAt: null })])
  for (const value of [undefined, null, 'text', {}]) assert.deepEqual(readableLeft(value), [])
})

test('a new number is saved at once, the same one after five minutes, and neither saves the account again', async t => {
  const s = await setup(t)
  const { poll } = await s.pair()
  await poll([said(38)])
  const [first] = await s.stored()
  const saves = await s.saves()
  const after = async (minutes: number, used: number, over = {}) => {
    s.platform.clock.advance(minutes * MINUTE)
    await poll([said(used, over)])
    const [row] = await s.stored()
    assert.ok(first && row)
    return [row.used, (row.reported_at.getTime() - first.reported_at.getTime()) / MINUTE]
  }
  assert.deepEqual(await after(1, 38), [38, 0])
  assert.deepEqual(await after(1, 39), [39, 2])
  assert.deepEqual(await s.saves(), saves)
  assert.deepEqual(await after(1, 38, { agoMs: 2 * MINUTE }), [39, 2], 'an older report changes nothing')
  assert.deepEqual(await after(3, 39), [39, 2])
  assert.deepEqual(await after(1, 39), [39, 7])
  await poll()
  await poll([])
  assert.equal((await s.stored()).length, 1, 'silence takes nothing away')
})

test('of two computers with the same account the newest report counts, for each window', async t => {
  const s = await setup(t)
  const [laptop, desk] = [await s.pair(), await s.pair()]
  await laptop.poll([said(38, { agoMs: 3 * MINUTE }), said(20, { window: 'seven_day' })])
  await desk.poll([said(55, { agoMs: MINUTE }), said(10, { window: 'seven_day', agoMs: 9 * MINUTE })])
  const [plan, ...more] = await s.left()
  assert.deepEqual([plan?.source, more], [SOURCE, []])
  assert.deepEqual(plan?.windows.map(({ window, used }) => [window, used]), [['seven_day', 20], ['five_hour', 55]])
  await s.machines.revoke(s.accountId, desk.machineId)
  assert.deepEqual((await s.left())[0]?.windows.map(({ used }) => used), [20, 38])
  await s.machines.revoke(s.accountId, laptop.machineId)
  assert.deepEqual([await s.left(), await s.stored()], [[], []])
})

test('a report counts for the account of the computer that sent it, so a lent build counts for the lender', async t => {
  const s = await setup(t)
  const [builds, lends] = [await s.pair(), await s.pair()]
  await builds.poll([], [claude({ mark: OTHER, fingerprint: OTHER })])
  await lends.poll([said(70)])
  assert.deepEqual((await s.left()).map(({ source, windows }) => [source, windows[0]?.used]), [[SOURCE, 70]])
})

test('another account on the same computer starts without a number, and a key, a token or a custom address never has one', async t => {
  const s = await setup(t)
  const { poll } = await s.pair()
  await poll([said(38), said(5, { agent: 'codex', window: 'seven_day' })], [claude(), codex()])
  assert.equal((await s.left()).length, 2)
  await poll([], [claude({ mark: OTHER, fingerprint: OTHER }), codex()])
  assert.deepEqual((await s.left()).map(({ source }) => source), [`codex/mark/${MARK}`])
  await poll([said(3)], [claude({ mark: OTHER, fingerprint: OTHER }), codex()])
  assert.deepEqual((await s.left()).find(({ source }) => source === `claude/mark/${OTHER}`)?.windows.map(({ used }) => used), [3])
  for (const method of ['api_key', 'oauth_token', 'third_party', 'other']) {
    const { poll: from } = await s.pair()
    const before = await s.left()
    await from([said(50)], [claude({ method, fingerprint: null, mark: OTHER })])
    assert.deepEqual(await s.left(), before, method)
  }
})

test('an account that is disconnected is not listed, and its reports are not kept', async t => {
  const s = await setup(t)
  const { machineId, poll } = await s.pair()
  await poll([said(38)])
  await s.disconnect(machineId)
  s.platform.clock.advance(6 * MINUTE)
  assert.deepEqual(await s.left(), [])
  await poll([said(60)])
  assert.deepEqual((await s.stored()).map(({ used }) => used), [38])
})

test('a report for an account without a mark is not kept, because the next account could not be told from it', async t => {
  const s = await setup(t)
  const { poll } = await s.pair()
  await poll([said(38)], [claude({ mark: null })])
  assert.deepEqual([await s.left(), await s.stored()], [[], []])
})

test('a window the program has not named for fourteen days is not listed any more', async t => {
  const s = await setup(t)
  const { poll } = await s.pair()
  await poll([said(38), said(10, { window: 'seven_day' })])
  s.platform.clock.advance(14 * 24 * 60 * MINUTE - 1)
  await poll([said(40)])
  assert.deepEqual((await s.left())[0]?.windows.map(({ window }) => window), ['five_hour', 'seven_day'])
  s.platform.clock.advance(1)
  assert.deepEqual((await s.left())[0]?.windows.map(({ window }) => window), ['five_hour'])
})

test('nobody sees what is left of another person’s account', async t => {
  const s = await setup(t)
  const theirs = await s.pair(newId('acct', 0))
  await theirs.poll([said(38)])
  assert.equal((await s.stored()).length, 1)
  assert.deepEqual(await s.left(), [])
})

test('a plan is full until its latest full window starts again, a window of one model counts only for that model, and a disconnected account has none', async t => {
  const s = await setup(t)
  const { machineId, poll } = await s.pair()
  const LATER = '2030-01-02T00:00:00.000Z'
  const until = async (model: string | null = null, now = s.platform.clock.now(), account = s.accountId) => (await fullUntil(s.platform.db, account, { source: SOURCE, model }, now))?.toISOString() ?? null
  await poll([said(99), said(100, { window: 'seven_day_opus', resetsAt: LATER }), said(100, { window: 'seven_day', resetsAt: null })])
  assert.deepEqual([await until(), await until('claude-sonnet-5-6'), await until('claude-opus-5-6')], [null, null, LATER])
  s.platform.clock.advance(1)
  await poll([said(100)])
  assert.deepEqual([await until(), await until('claude-opus-5-6'), await until(null, new Date(RESETS)), await until(null, undefined, newId('acct'))], [RESETS, LATER, null, null])
  await s.disconnect(machineId)
  assert.equal(await until(), null)
})
