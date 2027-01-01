import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import type { AgentAccount, DetectedAccount } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Module, Tx } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { accountState, followSignIn, readableAccounts, sameSignIn, UNREAD } from './accounts.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'
import { CODEX_ADDRESS_FROM, oneBefore } from './testing/install.ts'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const claude = (over: Partial<DetectedAccount> = {}): DetectedAccount => ({ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: A, expiresAt: null, ...over })

const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code

async function setup(t: TestContext) {
  let handle: MachinesHandle | undefined
  let kept: WorkspaceHandle | undefined
  const ended: unknown[] = []
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(platform, use) {
      handle = use(machines)
      kept = use(workspace)
      platform.outbox.on('machines.account.ended', async message => void ended.push(message.payload))
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handle || !kept) throw new Error('machines did not start')
  const [machinesHandle, workspaceHandle] = [handle, kept]
  setPollHold(platform, 0)
  const browser = await testSignIn(app, platform)
  const pair = async (accountId: AccountId, previousToken?: string) => {
    const { code } = await machinesHandle.createPairingCode(accountId)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Studio', os: 'Linux', previousToken }) })
    return (await res.json()) as { token: string; machineId: MachineId }
  }
  const { token, machineId } = await pair(browser.accountId)
  const poll = async (accounts?: unknown, by = token, agents: unknown[] = [], version?: string) => {
    const res = await app.request('/api/runner/poll', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${by}` }, body: JSON.stringify({ agents, running: [], version, ...(accounts !== undefined && { accounts }) }) })
    assert.equal(res.status, 200)
    await res.text()
  }
  const ask = (method: string, path: string, body?: unknown, headers: Record<string, string> = browser.headers) =>
    app.request(`/api${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const records = async () => (await workspaceHandle.snapshot(browser.accountId)).records.filter(r => r.collection === 'agentAccounts').toSorted((a, b) => String(a.data?.['agent']).localeCompare(String(b.data?.['agent'])))
  const shown = async () => (await records()).map(r => ({ ...(r.data as Omit<AgentAccount, 'id'>), id: r.id }))
  const only = async () => {
    const rows = await shown()
    assert.equal(rows.length, 1)
    return rows[0]!
  }
  const connect = async (account: DetectedAccount, headers?: Record<string, string>, person?: string | null) =>
    ask('POST', `/machines/${machineId}/accounts`, { agent: account.agent, method: account.method, label: account.label, person: person === undefined ? (await shown()).find(a => a.agent === account.agent)?.person ?? null : person }, headers)
  const now = (id: string, owner = browser.accountId) => platform.db.tx(tx => machinesHandle.account(tx, owner, id))
  const signIns = () => machinesHandle.signIns(platform.db, browser.accountId)
  const refusals = async () => (await signIns()).map(s => s.refusal)
  return { signIns, refusals, app, platform, machines: machinesHandle, browser, machineId, token, poll, ask, connect, records, shown, only, now, ended, pair }
}

test('every state comes from the person’s choice, what is signed in now, and whether the computer is there', () => {
  const now = new Date('2026-12-22T10:00:00Z')
  const state = (over: Partial<Parameters<typeof accountState>[0]>) => accountState({ online: true, choice: 'on', detected: claude(), now, ...over })
  assert.equal(state({}), 'ready')
  assert.equal(state({ choice: 'off' }), 'disconnected')
  assert.equal(state({ choice: 'off', online: false, detected: null }), 'disconnected')
  assert.equal(state({ online: false }), 'unknown')
  assert.equal(state({ detected: null }), 'signed_out')
  assert.equal(state({ choice: 'asks' }), 'changed')
  assert.equal(state({ choice: 'asks', online: false }), 'unknown')
  assert.equal(state({ detected: claude({ expiresAt: '2026-12-22T09:59:59Z' }) }), 'expired')
  assert.equal(state({ detected: claude({ expiresAt: '2026-12-22T10:00:01Z' }) }), 'ready')
})

test('a sign-in is another one only when the two reports say so', () => {
  const [a, b, unnamed] = [claude(), claude({ fingerprint: B }), claude({ fingerprint: null })]
  const key = claude({ method: 'api_key', fingerprint: null })
  const token = claude({ method: 'oauth_token', fingerprint: null })
  const unread = claude({ method: UNREAD, fingerprint: null })
  for (const [before, now, same] of [[a, a, true], [a, b, false], [a, key, false], [key, key, true], [token, key, false], [a, unnamed, true], [unnamed, a, true], [unread, a, true], [a, unread, true]] as const) {
    assert.equal(sameSignIn(before, now), same, `${before.method} ${before.fingerprint?.[0]} then ${now.method} ${now.fingerprint?.[0]}`)
  }
  assert.deepEqual(followSignIn({ choice: 'on', connected: null }, a), { choice: 'on', connected: a })
  assert.deepEqual(followSignIn({ choice: 'on', connected: unread }, a), { choice: 'on', connected: a })
  assert.deepEqual(followSignIn({ choice: 'on', connected: a }, unnamed), { choice: 'on', connected: a })
  assert.deepEqual(followSignIn({ choice: 'on', connected: a }, b), { choice: 'asks', connected: a })
  assert.deepEqual(followSignIn({ choice: 'asks', connected: a }, unnamed), { choice: 'asks', connected: a })
  assert.deepEqual(followSignIn({ choice: 'asks', connected: a }, a), { choice: 'on', connected: a })
  assert.deepEqual(followSignIn({ choice: 'off', connected: a }, b), { choice: 'off', connected: a })
  assert.deepEqual(followSignIn({ choice: 'on', connected: a }, null), { choice: 'on', connected: a })
})

test('with the Factory off, a first account is on, expires, comes back, and is disconnected and connected by the person', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  const found = await ctx.only()
  assert.deepEqual([found.state, found.connectedAt, found.label, found.machine], ['ready', ctx.platform.clock.now().toISOString(), 'm•••@e•••.com', ctx.machineId])
  assert.equal((await ctx.now(found.id))?.refusal, null)

  const first = await ctx.connect(claude())
  assert.equal(first.status, 200)
  const { account } = (await first.json()) as { account: AgentAccount }
  assert.deepEqual([account.id, account.state], [found.id, 'ready'])
  ctx.platform.clock.advance(1000)
  assert.equal(((await (await ctx.connect(claude())).json()) as { account: AgentAccount }).account.connectedAt, account.connectedAt)
  assert.deepEqual(await ctx.now(found.id), { machine: ctx.machineId, owner: ctx.browser.accountId, agent: 'claude', method: 'claude.ai', plan: true, fingerprint: A, state: 'ready', refusal: null, expiresAt: null })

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
  assert.deepEqual(ctx.ended.at(-1), { account: found.id, accountId: ctx.browser.accountId, machine: ctx.machineId, agent: 'claude', state: 'disconnected', onlyBuilds: false, at })
  await ctx.poll([])
  await ctx.poll([claude()])
  assert.equal((await ctx.only()).state, 'disconnected')
  assert.equal((await ctx.connect(claude())).status, 200)
  assert.equal((await ctx.only()).state, 'ready')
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
  assert.equal((await ctx.now(id))?.state, 'changed')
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

test('a day of checks that find nothing new saves no account again, and a change is saved at once', async t => {
  const ctx = await setup(t)
  const codex: DetectedAccount = { agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'd•••@e•••.com', fingerprint: B, mark: 'c'.repeat(32), expiresAt: null, address: null }
  const poll = (...found: DetectedAccount[]) => ctx.poll(found, undefined, [], CODEX_ADDRESS_FROM)
  const revs = async () => (await ctx.records()).map(record => record.rev)
  await poll(claude(), codex)
  const first = await revs()
  assert.equal(first.length, 2)
  for (let n = 0; n < 24 * 12; n++) {
    ctx.platform.clock.advance(5 * 60_000)
    await poll(claude(), codex)
  }
  assert.deepEqual(await revs(), first)
  let last = first
  const changes: Array<[DetectedAccount, (account: AgentAccount) => unknown, unknown]> = [
    [{ ...codex, plan: 'pro' }, account => account.plan, 'pro'],
    [{ ...codex, plan: 'pro', expiresAt: '2020-01-01T00:00:00.000Z' }, account => account.state, 'expired'],
    [{ ...codex, plan: 'pro' }, account => account.state, 'ready'],
    [{ ...codex, plan: 'pro', address: elsewhere }, account => account.address, elsewhere],
  ]
  for (const [found, read, wanted] of changes) {
    ctx.platform.clock.advance(1000)
    await poll(claude(), found)
    const [same, changed] = await revs()
    assert.equal(same, first[0])
    assert.notEqual(changed, last[1])
    const account = (await ctx.shown())[1]
    assert.ok(account)
    assert.deepEqual(read(account), wanted)
    assert.equal(account.checkedAt, ctx.platform.clock.now().toISOString())
    last = await revs()
  }
})

test('an unnamed account keeps the last check once when its computer goes offline and the first on return', async t => {
  for (const method of ['api_key', 'grok.com']) {
    const ctx = await setup(t)
    ctx.platform.config.openAgents = async () => () => true
    const account = { agent: 'grok', method, plan: null, label: null, fingerprint: null, mark: null, address: null, expiresAt: null }
    const poll = () => ctx.poll([account], undefined, [{ id: 'grok', name: 'Grok Build', version: '1.0.121' }], LATEST_RUNNER_VERSION)
    const saved = async () => {
      const { state, checkedAt } = await ctx.only()
      assert.equal(state, 'unknown')
      return { rev: (await ctx.records())[0]?.rev, checkedAt }
    }
    const { clock } = ctx.platform
    await poll()
    const initial = await saved()
    for (let i = 0; i < 288; i++) {
      clock.advance(25_000)
      await poll()
    }
    const last = clock.now().toISOString()
    assert.deepEqual(await saved(), initial)
    clock.advance(45_000)
    await ctx.machines.sweep()
    const offline = await saved()
    assert.equal(offline.checkedAt, last)
    assert.equal(await ctx.machines.sweep(), 0)
    assert.deepEqual(await saved(), offline)
    clock.advance(1000)
    await poll()
    assert.equal((await saved()).checkedAt, clock.now().toISOString())
  }
})

test('a computer that goes offline leaves the exact time of its last check, and its return is saved at once', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  ctx.platform.clock.advance(4 * 60_000)
  await ctx.poll([claude()])
  const lastCheck = ctx.platform.clock.now().toISOString()
  ctx.platform.clock.advance(46_000)
  assert.equal(await ctx.machines.sweep(), 2)
  assert.deepEqual([(await ctx.only()).state, (await ctx.only()).checkedAt], ['unknown', lastCheck])
  ctx.platform.clock.advance(1000)
  await ctx.poll([claude()])
  assert.deepEqual([(await ctx.only()).state, (await ctx.only()).checkedAt], ['ready', ctx.platform.clock.now().toISOString()])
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

const PROGRAM = { id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet' }

test('a ready program whose account can’t be read is on, from any runner, and stays on when its account can be read', async t => {
  const ctx = await setup(t)
  await ctx.poll(undefined, ctx.token, [PROGRAM])
  const found = await ctx.only()
  assert.deepEqual([found.agent, found.method, found.label, found.state], ['claude', UNREAD, 'Account Legan can’t read', 'ready'])
  assert.deepEqual(await ctx.refusals(), [null])
  for (const agents of [[], [{ ...PROGRAM, problem: 'sandbox' }], [PROGRAM]]) {
    await ctx.poll([], ctx.token, agents)
    assert.equal((await ctx.only()).state, 'ready')
  }
  await ctx.poll([claude()], ctx.token, [PROGRAM])
  assert.deepEqual([(await ctx.only()).state, (await ctx.only()).label], ['ready', 'm•••@e•••.com'])
  assert.deepEqual((await ctx.signIns()).map(a => [a.version, a.refusal]), [[1, null]])
  await ctx.poll([], ctx.token, [PROGRAM])
  assert.deepEqual([(await ctx.only()).state, (await ctx.only()).label], ['ready', 'm•••@e•••.com'])
  await ctx.poll([claude({ fingerprint: B })], ctx.token, [PROGRAM])
  assert.equal((await ctx.only()).state, 'changed')
  await ctx.poll([], ctx.token, [{ ...PROGRAM, problem: 'signed_out' }])
  assert.equal((await ctx.only()).state, 'signed_out')
})

test('a computer that has not checked its accounts yet adds none and changes none', async t => {
  const ctx = await setup(t)
  await ctx.poll(null, ctx.token, [PROGRAM])
  assert.deepEqual([await ctx.shown(), await ctx.signIns()], [[], []])
  await ctx.poll([claude()], ctx.token, [PROGRAM])
  const before = await ctx.only()
  ctx.platform.clock.advance(1000)
  for (const agents of [[PROGRAM], [{ ...PROGRAM, problem: 'signed_out' }], []]) {
    await ctx.poll(null, ctx.token, agents)
    assert.deepEqual(await ctx.only(), before)
  }
  await ctx.poll([claude({ fingerprint: B })], ctx.token, [PROGRAM])
  assert.equal((await ctx.only()).state, 'changed')
  await ctx.poll(null, ctx.token, [PROGRAM])
  assert.equal((await ctx.only()).state, 'changed')
})

test('an account that was refused once still takes other work, and one whose own date has passed takes none', async t => {
  const ctx = await setup(t)
  const expiresAt = ctx.platform.clock.now().toISOString()
  await ctx.poll([claude({ method: 'api_key', fingerprint: null })])
  await ctx.poll([claude({ method: 'api_key', fingerprint: null, expiresAt })])
  assert.equal((await ctx.only()).state, 'expired')
  assert.deepEqual(await ctx.refusals(), [null])
  const person = await ctx.pair(ctx.browser.accountId)
  await ctx.poll([claude()], person.token)
  await ctx.poll([claude({ expiresAt, refused: true })], person.token)
  assert.deepEqual(await ctx.refusals(), [null, null])
  await ctx.poll([claude()], person.token)
  assert.deepEqual((await ctx.shown()).map(a => a.state).toSorted(), ['expired', 'ready'], 'a run that succeeds clears the mark')
  await ctx.poll([claude({ expiresAt, refused: false })], person.token)
  assert.deepEqual((await ctx.refusals()).toSorted(), ['account_expired', null])
  await ctx.platform.outbox.drain()
  assert.deepEqual(ctx.ended.map(e => (e as { onlyBuilds: boolean }).onlyBuilds), [true, true, false])
})

test('the version of an account goes up only when the person says yes to one that replaced another', async t => {
  const ctx = await setup(t)
  const other = claude({ fingerprint: B, label: 't•••@k•••.org' })
  const version = async () => (await ctx.signIns())[0]?.version
  const disconnect = async () => assert.equal((await ctx.ask('DELETE', `/machines/${ctx.machineId}/accounts/${(await ctx.only()).id}`)).status, 204)
  await ctx.poll([claude()])
  await ctx.connect(claude())
  await disconnect()
  await ctx.connect(claude())
  await ctx.poll([other])
  await ctx.poll([claude()])
  assert.deepEqual([await version(), (await ctx.only()).state], [1, 'ready'])
  await ctx.poll([other])
  assert.deepEqual([await version(), await ctx.refusals()], [1, ['account_changed']])
  await ctx.connect(other)
  assert.deepEqual([await version(), await ctx.refusals()], [2, [null]])
  await disconnect()
  await ctx.poll([claude()])
  assert.deepEqual([await version(), await ctx.refusals()], [2, ['account_disconnected']])
  await ctx.connect(claude())
  assert.equal(await version(), 3)
})

test('after an update the same sign-in says more about itself, stays on and keeps its counter, and only a real change asks', async t => {
  const token = claude({ method: 'oauth_token', plan: null, label: 'Token set on this computer', fingerprint: null })
  const through = (host: string, mark: string | null) => ({ ...token, label: 'Custom address', mark, address: { host, custom: true } })
  const plain = { ...token, mark: null, address: null }
  const gateway = through('ai.example.net', A)
  for (const [before, now, same] of [
    [token, gateway, true], [token, plain, true], [gateway, token, true], [through('ai.example.net', null), gateway, true],
    [gateway, through('ai.example.net', B), false], [through('ai.example.net', null), through('ai.example.org', null), false], [gateway, plain, false], [plain, gateway, false],
    [claude(), claude({ mark: A, address: null }), true], [claude({ mark: A, address: null }), claude({ mark: B, address: null }), false],
    [claude({ mark: A, address: null }), claude({ mark: A, address: { host: 'ai.example.net', custom: false } }), true],
  ] as const) assert.equal(sameSignIn(before, now), same, `${JSON.stringify(before)} then ${JSON.stringify(now)}`)

  const ctx = await setup(t)
  const now = async () => { const [signIn] = await ctx.signIns(); return [signIn?.version, signIn?.refusal, signIn?.mark ?? null, signIn?.label] }
  await ctx.poll([token])
  const { id, source } = await ctx.only()
  assert.equal(source, `${id}/1`)
  await ctx.poll([through('ai.example.net', null)])
  await ctx.poll([gateway])
  assert.deepEqual(await now(), [1, null, A, 'Custom address'])
  assert.deepEqual([(await ctx.only()).state, (await ctx.only()).source], ['ready', `claude/mark/${A}`])
  await ctx.poll([token])
  await ctx.poll([through('ai.example.net', null)])
  assert.deepEqual(await now(), [1, null, A, 'Custom address'], 'a report that says less takes nothing away')
  await ctx.poll([through('ai.example.org', B)])
  assert.deepEqual(await now(), [1, 'account_changed', A, 'Custom address'])
})

const codex = (over: Partial<DetectedAccount> = {}) => claude({ agent: 'codex', method: 'chatgpt', plan: 'plus', mark: null, ...over })
const elsewhere = { host: 'ai.example.net', custom: false }

test('that Codex sends its requests to OpenAI is believed only from a runner that reads it', async t => {
  const ctx = await setup(t)
  const addressAfter = async (account: DetectedAccount, version?: string) => {
    await ctx.poll([account], undefined, [], version)
    const { accounts } = (await (await ctx.ask('GET', '/runner/accounts', undefined, { authorization: `Bearer ${ctx.token}` })).json()) as { accounts: AgentAccount[] }
    const row = accounts.find(a => a.agent === account.agent)
    return row && 'address' in row ? row.address : 'not known'
  }
  for (const version of [undefined, '0.2.41', oneBefore(CODEX_ADDRESS_FROM)]) assert.equal(await addressAfter(codex({ address: null }), version), 'not known', version)
  assert.equal(await addressAfter(codex({ address: null }), CODEX_ADDRESS_FROM), null)
  assert.deepEqual(await addressAfter(codex({ address: elsewhere }), CODEX_ADDRESS_FROM), elsewhere)
  assert.equal(await addressAfter(codex(), CODEX_ADDRESS_FROM), 'not known')
  assert.equal(await addressAfter(claude({ address: null }), oneBefore(CODEX_ADDRESS_FROM)), null, 'Claude Code was read before')
})

test('an account of Codex is saved again when its address changes, not when Legan only learns that it is OpenAI’s own', async t => {
  const ctx = await setup(t)
  const savedAfter = async (address?: DetectedAccount['address'], version = CODEX_ADDRESS_FROM) => {
    await ctx.poll([codex(address === undefined ? {} : { address })], undefined, [], version)
    return (await ctx.records())[0]?.rev
  }
  const first = await savedAfter(null, oneBefore(CODEX_ADDRESS_FROM))
  assert.notEqual(first, undefined)
  assert.deepEqual([await savedAfter(null), await savedAfter(), await savedAfter(null)], [first, first, first], 'an update and a start of the runner')
  const moved = await savedAfter(elsewhere)
  assert.notEqual(moved, first)
  assert.deepEqual((await ctx.only()).address, elsewhere)
  assert.equal(await savedAfter(elsewhere), moved)
  assert.notEqual(await savedAfter(null), moved)
  assert.equal((await ctx.only()).address ?? null, null)
})

test('a connected Codex account stays connected when the runner is updated and first says an address', async t => {
  for (const [method, fingerprint] of [['chatgpt', A], ['api_key', null], ['own_provider', null]] as const) for (const address of [elsewhere, null]) {
    const ctx = await setup(t)
    const account = codex({ method, fingerprint })
    await ctx.poll([{ ...account, address: null }], undefined, [], oneBefore(CODEX_ADDRESS_FROM))
    const [before] = await ctx.signIns()
    await ctx.poll([{ ...account, address }], undefined, [], CODEX_ADDRESS_FROM)
    const [after] = await ctx.signIns()
    assert.deepEqual([(await ctx.only()).state, after?.version, after?.refusal, after?.label], ['ready', before?.version, null, before?.label], `${method} to ${address?.host}`)
    assert.deepEqual(ctx.ended, [])
  }
})

test('an account that comes back is on again, also when its address is not known then', async t => {
  for (const [first, other] of [[codex({ address: null }), codex({ address: null, fingerprint: B })], [codex({ method: 'api_key', fingerprint: null, address: elsewhere }), codex({ address: elsewhere })], [claude({ address: null }), claude({ address: null, fingerprint: B })]] as const) {
    const ctx = await setup(t)
    const { address: _address, ...unread } = first
    await ctx.poll([first], undefined, [], CODEX_ADDRESS_FROM)
    await ctx.poll([other], undefined, [], CODEX_ADDRESS_FROM)
    assert.equal((await ctx.only()).state, 'changed')
    await ctx.poll([unread], undefined, [], CODEX_ADDRESS_FROM)
    assert.equal((await ctx.only()).state, 'ready', `${first.agent} by ${first.method}`)
  }
})

test('a computer whose runner sends no mark and no address works as before, and its account is a source on that computer only', async t => {
  const ctx = await setup(t)
  const second = await ctx.pair(ctx.browser.accountId)
  await ctx.poll([claude()])
  await ctx.poll([claude()], second.token)
  const accounts = await ctx.shown()
  assert.deepEqual(accounts.map(a => [a.state, a.source, 'address' in a]), accounts.map(a => ['ready', `${a.id}/1`, false]))
  assert.equal(new Set(accounts.map(a => a.source)).size, 2)
  assert.deepEqual((await ctx.signIns()).map(s => [s.mark ?? null, s.refusal]), [[null, null], [null, null]])
})

test('a page gets the source of the account that is signed in now, also when the person disconnected or was asked about another one', async t => {
  const ctx = await setup(t)
  const [a, b] = [claude({ mark: A, address: null }), claude({ fingerprint: B, mark: B, address: null })]
  const shown = async () => { const { state, source } = await ctx.only(); return [state, source] }
  await ctx.poll([a])
  assert.deepEqual(await shown(), ['ready', `claude/mark/${A}`])
  await ctx.poll([b])
  assert.deepEqual(await shown(), ['changed', `claude/mark/${B}`])
  await ctx.poll([a])
  assert.equal((await ctx.ask('DELETE', `/machines/${ctx.machineId}/accounts/${(await ctx.only()).id}`)).status, 204)
  await ctx.poll([b])
  assert.deepEqual(await shown(), ['disconnected', `claude/mark/${B}`])
  assert.deepEqual((await ctx.signIns()).map(s => s.mark), [A], 'the rule still reads the account the person agreed to')
})

for (const [when, leave] of [
  ['the first one was disconnected', async (ctx: Awaited<ReturnType<typeof setup>>, machine: MachineId, id: string) => void await ctx.ask('DELETE', `/machines/${machine}/accounts/${id}`)],
  ['the first one was on and the computer went offline', async () => {}],
] as const) test(`another account with the same mask is never shown as the account of the other computer, when ${when}`, async t => {
  const ctx = await setup(t)
  const [a, b] = [claude({ mark: A, address: null }), claude({ fingerprint: B, mark: B, address: null })]
  const desktop = await ctx.pair(ctx.browser.accountId)
  await ctx.poll([a])
  await ctx.poll([a], desktop.token)
  const at = async (machine: MachineId) => (await ctx.shown()).find(one => one.machine === machine)!
  assert.equal((await at(ctx.machineId)).source, (await at(desktop.machineId)).source)
  await leave(ctx, desktop.machineId, (await at(desktop.machineId)).id)
  await ctx.poll([b], desktop.token)
  ctx.platform.clock.advance(46_000)
  await ctx.poll([a])
  await ctx.machines.sweep()
  const [here, there] = [await at(ctx.machineId), await at(desktop.machineId)]
  assert.deepEqual([here.label, here.state, there.state === 'ready'], [there.label, 'ready', false])
  assert.deepEqual([here.source, there.source], [`claude/mark/${A}`, `claude/mark/${B}`])
})

test('a computer that is paired again keeps what the person disconnected', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  assert.equal((await ctx.ask('DELETE', `/machines/${ctx.machineId}/accounts/${(await ctx.only()).id}`)).status, 204)
  const again = await ctx.pair(ctx.browser.accountId, ctx.token)
  assert.notEqual(again.machineId, ctx.machineId)
  await ctx.poll([claude()], again.token)
  const account = await ctx.only()
  assert.deepEqual([account.machine, account.state], [again.machineId, 'disconnected'])
  const fresh = await ctx.pair(ctx.browser.accountId)
  await ctx.poll([claude()], fresh.token)
  const onFresh = async () => (await ctx.shown()).find(a => a.machine === fresh.machineId)?.state
  assert.equal(await onFresh(), 'disconnected')
  assert.equal((await ctx.ask('POST', `/machines/${fresh.machineId}/same`, { earlier: again.machineId, same: false })).status, 204)
  assert.equal(await onFresh(), 'ready')
})

test('a computer that is paired again keeps its accounts: the same record, the same source, now on the new computer, and nothing ends', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  const before = await ctx.only()
  assert.equal(before.source, `${before.id}/1`)
  const again = await ctx.pair(ctx.browser.accountId, ctx.token)
  const between = await ctx.only()
  assert.deepEqual([between.id, between.source, between.machine, between.state], [before.id, before.source, again.machineId, 'unknown'])
  await ctx.poll([claude()], again.token)
  const after = await ctx.only()
  assert.deepEqual([after.id, after.source, after.machine, after.state, after.connectedAt], [before.id, before.source, again.machineId, 'ready', before.connectedAt])
  await ctx.poll([claude({ mark: B })], again.token)
  const marked = await ctx.only()
  assert.deepEqual([marked.id, marked.source, (await ctx.signIns()).map(s => [s.id, s.version])], [before.id, `claude/mark/${B}`, [[before.id, 1]]])
  await ctx.platform.outbox.drain()
  assert.deepEqual(ctx.ended, [])
})

test('pairing again never lets another account in without the person’s yes', async t => {
  const ctx = await setup(t)
  await ctx.poll([claude()])
  const again = await ctx.pair(ctx.browser.accountId, ctx.token)
  await ctx.poll([claude({ fingerprint: B, label: 't•••@k•••.org' })], again.token)
  assert.deepEqual([(await ctx.only()).state, await ctx.refusals()], ['changed', ['account_changed']])
  await ctx.poll([claude()], again.token)
  assert.deepEqual([(await ctx.only()).state, await ctx.refusals()], ['ready', [null]])
})

test('the migration turns on every account that exists, and an old disconnected one shows as on after the next check', async t => {
  const ctx = await setup(t)
  const sql = readFileSync(new URL('./migrations/008_account_choice.sql', import.meta.url), 'utf8')
  const other = claude({ fingerprint: B })
  const old = { never: { detected: claude(), connected: null }, connected: { detected: claude(), connected: claude() }, changed: { detected: other, connected: claude() }, signedOut: { detected: null, connected: claude() } }
  await ctx.platform.db.query('alter table machines_accounts drop column choice, drop column version')
  const tokens: Record<string, string> = {}
  for (const [id, { detected, connected }] of Object.entries(old)) {
    const { token, machineId } = await ctx.pair(ctx.browser.accountId)
    tokens[id] = token
    await ctx.platform.db.query("insert into machines_accounts (id, account_id, machine_id, agent, detected, connected, checked_at) values ($1, $2, $3, 'claude', $4, $5, now())", [id, ctx.browser.accountId, machineId, detected && JSON.stringify(detected), connected && JSON.stringify(connected)])
  }
  await ctx.platform.db.query(sql)
  const { rows } = await ctx.platform.db.query('select id, choice, version, connected from machines_accounts')
  assert.deepEqual(new Map(rows.map(row => [row['id'], [row['choice'], row['version'], row['connected']]])), new Map([['never', ['on', 1, claude()]], ['connected', ['on', 1, claude()]], ['changed', ['on', 1, other]], ['signedOut', ['on', 1, claude()]]]))
  await ctx.poll([claude()], tokens['never'])
  await ctx.poll([other], tokens['changed'])
  assert.deepEqual((await ctx.shown()).filter(a => ['never', 'changed'].includes(a.id)).map(a => a.state), ['ready', 'ready'])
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
  assert.deepEqual(readableAccounts([claude({ method: 'api_key', label: 'minh', plan: 'max' })]), [{ agent: 'claude', method: 'api_key', plan: null, fingerprint: null, mark: null, expiresAt: null, label: 'API key' }])
})
