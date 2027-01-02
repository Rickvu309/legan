import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { DetectedAccount, HeldAccount, HubAccount, HubHolds } from '../../../../shared/index.ts'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'

const MARK = 'a'.repeat(64)
const RESETS = '2030-01-01T00:00:00.000Z'
const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347' }
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3' }
const KEY: HubAccount = { id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }
const claude = (over: object = {}): DetectedAccount => ({ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: MARK, mark: MARK, expiresAt: null, ...over })
const chatgpt = (over: object = {}) => claude({ agent: 'codex', method: 'chatgpt', plan: 'pro', label: 'c•••@e•••.com', fingerprint: 'b'.repeat(64), mark: 'b'.repeat(64), ...over })
const said = (used: number, over: object = {}) => ({ agent: 'claude', window: 'five_hour', used, resetsAt: RESETS, agoMs: 0, ...over })

type Paired = { token: string; machineId: MachineId }
type Person = Awaited<ReturnType<typeof testSignIn>>

const hub = (accounts: object[] = []) => ({ hub: { rev: null, state: { address: '100.64.0.9:47820', version: '0.2.40', accounts, callers: [] } } })

async function setup(t: TestContext, options: TestPlatformOptions = { hub: { mode: 'on' } }) {
  let handle: MachinesHandle | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_, use) {
      handle = use(machines)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  t.after(() => platform.close())
  if (!handle) throw new Error('machines did not start')
  const computers = handle
  setPollHold(platform, 0)
  const send = async <T>(method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    return { status: res.status, body: (await res.json().catch(() => null)) as T }
  }
  const person = await testSignIn(app, platform)
  const pair = async (name: string, owner: Person = person) => {
    const { code } = await computers.createPairingCode(person.accountId, owner.accountId)
    return (await send<Paired>('POST', '/runner/pair', {}, { code, name, os: 'Linux' })).body
  }
  const poll = async (on: Paired, { accounts = [claude()], ...more }: { accounts?: DetectedAccount[]; [field: string]: unknown } = {}) => {
    const agents = [CLAUDE, CODEX].filter(({ id }) => accounts.some(({ agent }) => agent === id))
    const { status, body } = await send('POST', '/runner/poll', { authorization: `Bearer ${on.token}` }, { agents, running: [], version: LATEST_RUNNER_VERSION, accounts, ...more })
    assert.equal(status, 200, JSON.stringify(body))
  }
  const ask = (on: { machineId: string }, headers = person.headers) => send<HubHolds>('GET', `/machines/${on.machineId}/hub/accounts`, headers)
  const holds = async (on: Paired, headers?: Record<string, string>) => {
    const { status, body } = await ask(on, headers)
    assert.equal(status, 200, JSON.stringify(body))
    return body
  }
  const only = async (on: Paired) => {
    const { accounts: [first, ...others] } = await holds(on)
    assert.deepEqual(others, [])
    assert.ok(first)
    return first
  }
  return { app, platform, person, send, pair, poll, ask, holds, only }
}

const brief = ({ kind, agent, name, state }: HeldAccount) => ({ kind, agent, name, state })

test('a hub’s subscriptions come first, then its keys and local models in the hub’s own order', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  await s.poll(desktop, { accounts: [chatgpt(), claude()], ...hub([
    { id: 'acc-3', label: 'Models here', kind: 'local', form: 'chat', on: true },
    KEY,
    { ...KEY, id: 'acc-2', label: 'Paused key', form: 'responses', on: false },
  ]) })
  const { accounts } = await s.holds(desktop)
  assert.deepEqual(accounts.map(brief), [
    { kind: 'subscription', agent: 'claude', name: 'Claude', state: 'ready' },
    { kind: 'subscription', agent: 'codex', name: 'ChatGPT', state: 'ready' },
    { kind: 'local', agent: null, name: 'Models here', state: 'ready' },
    { kind: 'key', agent: 'claude', name: 'Work key', state: 'ready' },
    { kind: 'key', agent: 'codex', name: 'Paused key', state: 'off' },
  ])
  assert.deepEqual([accounts[0]?.who, accounts[0]?.plan, accounts[0]?.source, accounts[0]?.renews], ['m•••@e•••.com', 'max', `claude/mark/${MARK}`, 'sign_in'])
})

test('a subscription says what is left of each limit and when that was reported, and a full plan is at its limit until it starts again', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  await s.poll(desktop, { ...hub(), left: [said(38), said(100, { window: 'seven_day_opus' })] })
  const now = s.platform.clock.now().toISOString()
  const { state, windows } = await s.only(desktop)
  assert.equal(state, 'ready')
  assert.deepEqual(windows.toSorted((a, b) => a.name.localeCompare(b.name)), [
    { name: 'five_hour', leftPercent: 62, resetsAt: RESETS, reportedAt: now },
    { name: 'seven_day_opus', leftPercent: 0, resetsAt: RESETS, reportedAt: now, someModels: true },
  ])
  s.platform.clock.advance(60_000)
  const soon = new Date(s.platform.clock.now().getTime() + 60_000).toISOString()
  await s.poll(desktop, { ...hub(), left: [said(100, { resetsAt: soon })] })
  assert.equal((await s.only(desktop)).state, 'limit')
  s.platform.clock.advance(61_000)
  await s.poll(desktop, hub())
  assert.equal((await s.only(desktop)).state, 'ready')
})

test('a sign-in that ended, a program that is missing, one that cannot start and a computer that is asleep each say so', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  const state = async (more: { accounts?: DetectedAccount[]; agents?: object[] }) => {
    await s.poll(desktop, { ...hub(), ...more })
    return (await s.only(desktop)).state
  }
  assert.equal(await state({}), 'ready')
  assert.equal(await state({ accounts: [claude({ expiresAt: '2020-01-01T00:00:00.000Z' })] }), 'expired')
  assert.equal(await state({}), 'ready')
  assert.equal(await state({ accounts: [], agents: [{ ...CLAUDE, problem: 'signed_out' }] }), 'ended')
  assert.equal(await state({ agents: [] }), 'missing')
  assert.equal(await state({ agents: [{ ...CLAUDE, problem: 'too_old' }] }), 'not_ready')
  assert.equal(await state({}), 'ready')
  s.platform.clock.advance(10 * 60_000)
  assert.equal((await s.only(desktop)).state, 'unknown')
})

test('a runner that says whether a limit is reached is believed over a full share', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  for (const [reached, state] of [[true, 'limit'], [false, 'ready'], [undefined, 'limit']] as const) {
    s.platform.clock.advance(1)
    await s.poll(desktop, { ...hub(), left: [said(100, { ...(reached !== undefined && { reached }) })] })
    assert.equal((await s.only(desktop)).state, state, String(reached))
  }
})

test('a paused hub says so in place of an account that is ready or full, and one that must sign in again still says that', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  const pause = async (paused: boolean) => assert.equal((await s.send('PUT', `/machines/${desktop.machineId}/paused`, s.person.headers, { paused })).status, 200)
  const state = async () => (await s.only(desktop)).state
  await s.poll(desktop, { ...hub(), left: [said(100)] })
  assert.equal(await state(), 'limit')
  await pause(true)
  assert.equal(await state(), 'paused')
  await s.poll(desktop, { ...hub(), accounts: [claude({ expiresAt: '2020-01-01T00:00:00.000Z' })] })
  assert.equal(await state(), 'expired')
  await s.poll(desktop, hub())
  await pause(false)
  assert.equal(await state(), 'limit')
})

test('another computer is named only while the same sign-in works there', async t => {
  const s = await setup(t)
  const [desktop, laptop] = [await s.pair('Desktop'), await s.pair('Laptop')]
  const named = async (more: { accounts?: DetectedAccount[]; [field: string]: unknown }) => {
    await s.poll(desktop, hub())
    await s.poll(laptop, more)
    return (await s.only(desktop)).alsoOn
  }
  assert.deepEqual(await named({}), ['Laptop'])
  assert.deepEqual(await named({ accounts: [], agents: [{ ...CLAUDE, problem: 'signed_out' }] }), [])
  assert.deepEqual(await named({}), ['Laptop'])
  assert.deepEqual(await named({ accounts: [claude({ expiresAt: '2020-01-01T00:00:00.000Z' })] }), [])
  assert.deepEqual(await named({ agents: [] }), [])
  assert.deepEqual(await named({}), ['Laptop'])
  assert.equal((await s.send('PUT', `/machines/${laptop.machineId}/paused`, s.person.headers, { paused: true })).status, 200)
  assert.deepEqual((await s.only(desktop)).alsoOn, [])
  assert.equal((await s.send('PUT', `/machines/${laptop.machineId}/paused`, s.person.headers, { paused: false })).status, 200)
  assert.deepEqual(await named({}), ['Laptop'])
  s.platform.clock.advance(10 * 60_000)
  await s.poll(desktop, hub())
  assert.deepEqual((await s.only(desktop)).alsoOn, [])
})

test('an account taken away in Legan says so, also while its computer is asleep', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  await s.poll(desktop, hub())
  const { id } = await s.only(desktop)
  assert.equal((await s.send('DELETE', `/machines/${desktop.machineId}/accounts/${id}`, s.person.headers)).status, 204)
  assert.equal((await s.only(desktop)).state, 'disconnected')
  s.platform.clock.advance(10 * 60_000)
  assert.equal((await s.only(desktop)).state, 'disconnected')
})

test('the same subscription on another computer is one account that names the other computer', async t => {
  const s = await setup(t)
  const [desktop, laptop] = [await s.pair('Desktop'), await s.pair('Laptop')]
  await s.poll(desktop, { ...hub(), accounts: [claude(), chatgpt()] })
  await s.poll(laptop)
  const { accounts } = await s.holds(desktop)
  assert.deepEqual(accounts.map(({ agent, alsoOn }) => [agent, alsoOn]), [['claude', ['Laptop']], ['codex', []]])
  const [onLaptop] = (await s.holds(laptop)).accounts
  assert.equal((await s.send('DELETE', `/machines/${laptop.machineId}/accounts/${onLaptop?.id}`, s.person.headers)).status, 204)
  assert.deepEqual((await s.holds(desktop)).accounts[0]?.alsoOn, [])
})

test('a computer that was removed and one of another person in the workspace are not named beside an account', async t => {
  const s = await setup(t)
  const mira = await testSignIn(s.app, s.platform)
  const [desktop, laptop, studio] = [await s.pair('Desktop'), await s.pair('Laptop'), await s.pair('Studio', mira)]
  await s.poll(desktop, hub())
  await s.poll(laptop)
  await s.poll(studio, hub([KEY]))
  assert.deepEqual((await s.only(desktop)).alsoOn, ['Laptop'])
  assert.equal((await s.ask(studio)).status, 404)
  assert.equal((await s.send('DELETE', `/machines/${laptop.machineId}`, s.person.headers)).status, 204)
  assert.deepEqual((await s.only(desktop)).alsoOn, [])
})

test('a token for another address is a key, and a token for the provider is a subscription', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  for (const [address, kind] of [[{ host: 'models.example.com', custom: true }, 'key'], [null, 'subscription']] as const) {
    await s.poll(desktop, { ...hub(), accounts: [claude({ method: 'oauth_token', plan: null, fingerprint: null, address })] })
    assert.deepEqual([(await s.only(desktop)).kind, (await s.only(desktop)).renews], [kind, 'key'])
  }
})

test('an API key the program itself uses is a key, and has no limits of a plan', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  await s.poll(desktop, { ...hub(), accounts: [claude({ method: 'api_key', plan: null, mark: null })], left: [said(38)] })
  const { kind, windows, who } = await s.only(desktop)
  assert.deepEqual([kind, windows, who], ['key', [], null])
})

test('the list says whether the hub shares its accounts with builds on other computers', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  await s.poll(desktop, hub())
  assert.equal((await s.holds(desktop)).shares, false)
  await s.poll(desktop, { ...hub(), proxy: { address: '100.64.0.9:47821', name: null } })
  assert.equal((await s.holds(desktop)).shares, true)
})

test('only the owner of a computer reads what its hub holds, and only where hubs are open', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  await s.poll(desktop, hub([KEY]))
  const other = await testSignIn(s.app, s.platform)
  assert.equal((await s.ask(desktop, other.headers)).status, 404)
  assert.equal((await s.ask(desktop, {})).status, 401)
  assert.equal((await s.ask({ machineId: 'nonsense' })).status, 404)
  const shut = await setup(t, { hub: { mode: 'off' } })
  const closed = await shut.pair('Desktop')
  await shut.poll(closed)
  assert.equal((await shut.ask(closed)).status, 403)
})

test('a page that does not know an agent is not told about its account', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  await s.poll(desktop, { ...hub(), accounts: [claude(), chatgpt()] })
  assert.deepEqual((await s.holds(desktop, { ...s.person.headers, 'x-legan-agents': 'claude' })).accounts.map(({ agent }) => agent), ['claude'])
})

test('a sign-in planted in a computer’s report is neither kept nor shown', async t => {
  const s = await setup(t)
  const desktop = await s.pair('Desktop')
  const planted = 'sk-ant-oat01-PLANTED'
  await s.poll(desktop, { ...hub([{ ...KEY, key: planted }]), accounts: [claude({ accessToken: planted, label: planted, credentials: { refreshToken: planted } })], left: [said(38, { token: planted })] })
  const { rows: tables } = await s.platform.db.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = 'public'")
  assert.ok(tables.some(({ name }) => name === 'machines_accounts'))
  for (const { name } of tables) {
    const { rows } = await s.platform.db.query<{ text: string }>(`select to_jsonb(t)::text as text from "${name}" t`)
    assert.equal(rows.some(({ text }) => text.includes(planted)), false, name)
  }
  assert.equal(JSON.stringify(await s.holds(desktop)).includes(planted), false)
})
