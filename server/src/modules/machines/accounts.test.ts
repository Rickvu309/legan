import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, type TestContext } from 'node:test'
import type { AgentAccount, DetectedAccount } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Module, Tx } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { accountState, readableAccounts } from './accounts.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const claude = (over: Partial<DetectedAccount> = {}): DetectedAccount => ({ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: A, expiresAt: null, ...over })

const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code

async function setup(t: TestContext) {
  let handle: MachinesHandle | undefined
  let records: WorkspaceHandle | undefined
  const ended: unknown[] = []
  const probe: Module = {
    name: 'probe',
    migrations: pathToFileURL(mkdtempSync(join(tmpdir(), 'legan-probe-')) + '/'),
    start(platform, use) {
      handle = use(machines)
      records = use(workspace)
      handle.workSwitch(async () => null)
      platform.outbox.on('machines.account.ended', async message => void ended.push(message.payload))
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handle || !records) throw new Error('machines did not start')
  const [machinesHandle, workspaceHandle] = [handle, records]
  setPollHold(platform, 0)
  const browser = await testSignIn(app, platform)
  const pair = async (accountId: AccountId) => {
    const { code } = await machinesHandle.createPairingCode(accountId)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Studio', os: 'Linux' }) })
    return (await res.json()) as { token: string; machineId: MachineId }
  }
  const { token, machineId } = await pair(browser.accountId)
  const poll = async (accounts?: unknown, by = token) => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${by}` }, body: JSON.stringify({ agents: [], running: [], ...(accounts !== undefined && { accounts }) }) })
    assert.equal(res.status, 200)
    await res.text()
  }
  const ask = (method: string, path: string, body?: unknown, headers: Record<string, string> = browser.headers) =>
    app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const shown = async () => (await workspaceHandle.snapshot(browser.accountId)).records.filter(r => r.collection === 'agentAccounts').map(r => ({ ...(r.data as Omit<AgentAccount, 'id'>), id: r.id }))
  const only = async () => {
    const rows = await shown()
    assert.equal(rows.length, 1)
    return rows[0]!
  }
  const connect = async (account: DetectedAccount, headers?: Record<string, string>, person?: string | null) =>
    ask('POST', `/machines/${machineId}/accounts`, { agent: account.agent, method: account.method, label: account.label, person: person === undefined ? (await shown()).find(a => a.agent === account.agent)?.person ?? null : person }, headers)
  const now = (id: string, owner = browser.accountId) => platform.db.tx(tx => machinesHandle.account(tx, owner, id))
  return { app, platform, machines: machinesHandle, browser, machineId, token, poll, ask, connect, shown, only, now, ended, pair }
}

test('every state comes from what was connected, what is signed in now, and whether the computer is there', () => {
  const now = new Date('2026-12-22T10:00:00Z')
  const connected = { method: 'claude.ai', fingerprint: A }
  const key = claude({ method: 'api_key', fingerprint: null })
  const state = (over: Partial<Parameters<typeof accountState>[0]>) => accountState({ online: true, connected, detected: claude(), now, ...over })
  assert.equal(state({}), 'ready')
  assert.equal(state({ connected: null }), 'disconnected')
  assert.equal(state({ connected: null, online: false }), 'disconnected')
  assert.equal(state({ online: false }), 'unknown')
  assert.equal(state({ detected: null }), 'signed_out')
  assert.equal(state({ detected: claude({ fingerprint: B }) }), 'changed')
  assert.equal(state({ detected: claude({ fingerprint: null }) }), 'changed')
  assert.equal(state({ detected: key }), 'changed')
  assert.equal(state({ connected: { method: 'api_key', fingerprint: null }, detected: key }), 'ready')
  assert.equal(state({ connected: { method: 'oauth_token', fingerprint: null }, detected: key }), 'changed')
  assert.equal(state({ detected: claude({ expiresAt: '2026-12-22T09:59:59Z' }) }), 'expired')
  assert.equal(state({ detected: claude({ expiresAt: '2026-12-22T10:00:01Z' }) }), 'ready')
})

test('an account is found, connected once, expires, comes back, and is disconnected', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  const found = await ctx.only()
  assert.deepEqual([found.state, found.connectedAt, found.label, found.machine], ['disconnected', null, 'm•••@e•••.com', ctx.machineId])
  assert.equal((await ctx.now(found.id))?.refusal, 'account_disconnected')

  const first = await ctx.connect(claude())
  assert.equal(first.status, 200)
  const { account } = (await first.json()) as { account: AgentAccount }
  assert.deepEqual([account.id, account.state], [found.id, 'ready'])
  ctx.platform.clock.advance(1000)
  assert.equal(((await (await ctx.connect(claude())).json()) as { account: AgentAccount }).account.connectedAt, account.connectedAt)
  assert.deepEqual(await ctx.now(found.id), { machine: ctx.machineId, agent: 'claude', method: 'claude.ai', fingerprint: A, state: 'ready', refusal: null, expiresAt: null })

  await ctx.poll([claude({ expiresAt: ctx.platform.clock.now().toISOString() })])
  assert.equal((await ctx.only()).state, 'expired')
  assert.equal((await ctx.now(found.id))?.refusal, 'account_expired')
  await ctx.poll([claude()])
  assert.equal((await ctx.only()).state, 'ready')
  await ctx.poll([])
  assert.equal((await ctx.only()).state, 'signed_out')
  assert.equal((await ctx.now(found.id))?.refusal, 'account_signed_out')
  await ctx.poll([claude()])

  const path = `/machines/${ctx.machineId}/accounts/${found.id}`
  ctx.platform.clock.advance(2000)
  const at = ctx.platform.clock.now().toISOString()
  assert.equal((await ctx.ask('DELETE', path)).status, 204)
  assert.equal((await ctx.ask('DELETE', path)).status, 204)
  ctx.platform.clock.advance(3000)
  assert.equal((await ctx.only()).state, 'disconnected')
  assert.equal((await ctx.now(found.id))?.refusal, 'account_disconnected')
  await ctx.poll([claude()])
  assert.equal((await ctx.only()).state, 'disconnected')
  await ctx.platform.outbox.drain()
  assert.deepEqual(ctx.ended.map(e => (e as { state: string }).state), ['expired', 'signed_out', 'disconnected'])
  assert.deepEqual(ctx.ended.at(-1), { account: found.id, accountId: ctx.browser.accountId, machine: ctx.machineId, state: 'disconnected', at })
  await ctx.poll([])
  assert.deepEqual(await ctx.shown(), [])
})

test('another person signed in on the computer must be connected again, and only as who is there now', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  await ctx.connect(claude())
  const other = claude({ fingerprint: B, label: 't•••@k•••.org' })
  await ctx.poll([other])
  const changed = await ctx.only()
  assert.deepEqual([changed.state, changed.label], ['changed', 't•••@k•••.org'])
  assert.equal((await ctx.now(changed.id))?.refusal, 'account_changed')
  assert.equal((await ctx.now(changed.id))?.fingerprint, A)
  const stale = await ctx.connect(claude())
  assert.equal(stale.status, 409)
  assert.equal(await errorCode(stale), 'account_moved')
  assert.equal((await ctx.connect(other)).status, 200)
  assert.deepEqual([(await ctx.now(changed.id))?.state, (await ctx.now(changed.id))?.fingerprint], ['ready', B])
})

test('connecting connects the person who was shown, not another one with the same masked label', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  const { person, id } = await ctx.only()
  assert.ok(person && !A.includes(person))
  await ctx.poll([claude({ fingerprint: B })])
  assert.notEqual((await ctx.only()).person, person)
  assert.equal(await errorCode(await ctx.connect(claude(), undefined, person)), 'account_moved')
  assert.equal(await errorCode(await ctx.connect(claude(), undefined, null)), 'account_moved')
  assert.equal((await ctx.now(id))?.state, 'disconnected')
  assert.equal((await ctx.connect(claude())).status, 200)
  assert.deepEqual([(await ctx.now(id))?.state, (await ctx.now(id))?.fingerprint], ['ready', B])
})

test('a change the browser made under a guessed id never hides a disconnect', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  await ctx.connect(claude())
  const { id } = await ctx.only()
  await ctx.ask('POST', '/sync/mutations', { mutations: [2, 3, 4].map(n => ({ mutationId: `machines:account:${id}:${n}`, collection: 'notes', id: `x${n}`, op: 'put', data: {} })) })
  assert.equal((await ctx.ask('DELETE', `/machines/${ctx.machineId}/accounts/${id}`)).status, 204)
  assert.equal((await ctx.only()).state, 'disconnected')
})

test('an offline computer makes its account unknown at once, and it is ready only after a new check', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  await ctx.connect(claude())
  const { id } = await ctx.only()
  ctx.platform.clock.advance(46_000)
  assert.deepEqual([(await ctx.now(id))?.state, (await ctx.now(id))?.refusal], ['unknown', 'machine_offline'])
  const refused = await ctx.connect(claude())
  assert.equal(await errorCode(refused), 'computer_offline')
  assert.equal(await ctx.machines.sweep(), 2)
  assert.equal((await ctx.only()).state, 'unknown')
  assert.equal(await ctx.machines.sweep(), 0)
  await ctx.poll([claude()])
  assert.equal((await ctx.only()).state, 'ready')
})

test('only the owner sees, connects or uses an account, and removing the computer removes it', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  const { id } = await ctx.only()
  const stranger = await testSignIn(ctx.app, ctx.platform, 'stranger@example.com')
  assert.notEqual(stranger.accountId, ctx.browser.accountId)
  assert.equal((await ctx.connect(claude(), stranger.headers)).status, 404)
  await ctx.connect(claude())
  assert.equal((await ctx.ask('DELETE', `/machines/${ctx.machineId}/accounts/${id}`, undefined, stranger.headers)).status, 404)
  assert.equal(await ctx.now(id, stranger.accountId), null)
  assert.equal((await ctx.now(id))?.state, 'ready')
  assert.equal((await ctx.ask('GET', '/runner/accounts', undefined, {})).status, 401)
  const second = await ctx.pair(ctx.browser.accountId)
  await ctx.poll([], second.token)
  assert.equal((await ctx.ask('DELETE', `/machines/${second.machineId}/accounts/${id}`)).status, 404)
  assert.equal((await ctx.ask('DELETE', '/runner/accounts/claude', undefined, { authorization: `Bearer ${second.token}` })).status, 404)
  assert.equal(await ctx.machines.revoke(ctx.browser.accountId, ctx.machineId), true)
  assert.deepEqual(await ctx.shown(), [])
  assert.equal(await ctx.now(id), null)
})

test('a disconnect waits for a build that is starting on the account, and one that starts after it is refused', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  await ctx.connect(claude())
  const { id } = await ctx.only()
  const order: string[] = []
  const hold = Promise.withResolvers<void>()
  t.after(() => hold.resolve())
  const holding = Promise.withResolvers<void>()
  const start = async (tx: Tx) => {
    await tx.query('select 1 from machines_computers where id = $1 for share', [ctx.machineId])
    return (await ctx.machines.account(tx, ctx.browser.accountId, id))?.refusal
  }
  const building = ctx.platform.db.tx(async tx => {
    assert.equal(await start(tx), null)
    holding.resolve()
    await hold.promise
    assert.equal((await ctx.machines.account(tx, ctx.browser.accountId, id))?.refusal, null)
    order.push('build started')
  })
  await holding.promise
  const disconnecting = Promise.resolve(ctx.ask('DELETE', `/machines/${ctx.machineId}/accounts/${id}`)).then(res => { order.push('disconnected'); return res })
  const waits = async () => (await ctx.platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows.length > 0
  for (const end = Date.now() + 5_000; !(await waits()); await new Promise(ok => setTimeout(ok, 10))) if (Date.now() > end) { hold.resolve(); await building; assert.fail(`the disconnect never waited for the build: ${order.join(', ')}`) }
  hold.resolve()
  await building
  assert.equal((await disconnecting).status, 204)
  assert.deepEqual(order, ['build started', 'disconnected'])
  assert.equal(await ctx.platform.db.tx(start), 'account_disconnected')
})

test('the computer can list and disconnect its own accounts', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  await ctx.connect(claude())
  const device = { authorization: `Bearer ${ctx.token}` }
  const list = async () => ((await (await ctx.ask('GET', '/runner/accounts', undefined, device)).json()) as { accounts: AgentAccount[] }).accounts.map(a => [a.agent, a.state])
  assert.deepEqual(await list(), [['claude', 'ready']])
  assert.equal((await ctx.ask('DELETE', '/runner/accounts/claude', undefined, device)).status, 204)
  assert.deepEqual(await list(), [['claude', 'disconnected']])
})

test('a runner that reports nothing, or nonsense, keeps polling and never makes an account ready', async t => {
  const ctx = await setup(t)
  for (const accounts of [undefined, 'x', [7, null, { agent: 'gemini' }]]) await ctx.poll(accounts)
  assert.deepEqual(await ctx.shown(), [])
  await ctx.poll([claude()])
  await ctx.connect(claude())
  await ctx.poll()
  assert.equal((await ctx.only()).state, 'signed_out')
})

const cleaned = (over: Partial<DetectedAccount>) => {
  const [account] = readableAccounts([claude(over)]) ?? []
  return [account?.label, account?.plan]
}

test('a label or a plan from a computer is kept only when it has the exact shape Legan writes itself', () => {
  assert.deepEqual(cleaned({}), ['m•••@e•••.com', 'max'])
  assert.deepEqual(cleaned({ label: 'и•••@п•••.рф' }), ['и•••@п•••.рф', 'max'])
  for (const label of ['minh.tran@example.com', 'm•••@example.com', 'minh•••@e•••.com', 'm•••@e•••.com sk-ant-PLANTED', 'sk-ant-PLANTED', `m•••@e•••.${'k'.repeat(24)}`, 'm•••@e•••.xn--k3yk3yk3yk3yk3y', '\u202e•••@e•••.com', '', 'x'.repeat(5000)]) {
    assert.deepEqual(cleaned({ label }), ['Claude account', 'max'], label)
  }
  for (const plan of ['sk-ant-PLANTED', 'sk_live_4f9a2b7c', 'k3yk3yk3yk3y', 'minh.tran@example.com', 'constructor', 'MAX', '']) assert.deepEqual(cleaned({ plan }), ['m•••@e•••.com', null], plan)
})

test('a secret or a full address in a report is dropped before it is stored, synced or logged', async t => {
  const secrets = ['sk-ant-oat01-PLANTED', 'eyJhbGciOiJQTEFOVEVE', '/home/minh/.claude/.credentials.json', 'minh.tran@example.com']
  const [token, jwt, path, email] = secrets as [string, string, string, string]
  const ctx = await setup(t)
  await ctx.poll([{ ...claude({ label: email, plan: token, fingerprint: jwt }), accessToken: token, credentials: path }, { ...claude({ agent: 'codex', method: token, label: `x ${path}` }), refreshToken: jwt }])
  const rows = await ctx.shown()
  assert.deepEqual(rows.map(r => [r.agent, r.method, r.label, r.plan]).toSorted(), [['claude', 'claude.ai', 'Claude account', null], ['codex', 'other', 'Another sign-in method', null]])
  const refused = await ctx.ask('POST', `/machines/${ctx.machineId}/accounts`, { agent: 'claude', method: 'claude.ai', label: email, person: null })
  assert.equal(refused.status, 409)
  const tables = await ctx.platform.db.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = current_schema() and table_type = 'BASE TABLE'")
  let kept = ''
  for (const { name } of tables.rows) kept += JSON.stringify((await ctx.platform.db.query(`select to_jsonb(t) as row from "${name}" t`)).rows)
  assert.match(kept, /Another sign-in method/)
  const places = { database: kept, sync: JSON.stringify(rows), answer: await refused.text(), log: JSON.stringify(ctx.platform.logs) }
  for (const [place, text] of Object.entries(places)) for (const secret of secrets) assert.ok(!text.includes(secret), `${secret} is in the ${place}`)
  assert.deepEqual(readableAccounts([claude({ method: 'api_key', label: 'minh', plan: 'max' })]), [{ agent: 'claude', method: 'api_key', plan: null, fingerprint: null, expiresAt: null, label: 'API key' }])
})
