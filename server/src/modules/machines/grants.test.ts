import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { DetectedAccount, WorkFailure } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { newId, type AccountId, type MachineId, type Module, type RunId } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { fixtureMember, membersFor } from '../identity/testing/members.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { UNREAD } from './accounts.ts'
import { machines, setPollHold, type MachinesHandle } from './index.ts'
import * as install from './install.ts'
import { LENDS_CODEX_FROM, oneBefore } from './testing/install.ts'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const CALLER = '100.64.0.7'
const HOLDER = '100.64.0.9:47810'
const claude = (over: Partial<DetectedAccount> = {}): DetectedAccount => ({ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: A, expiresAt: null, ...over })

type Paired = { token: string; machineId: MachineId }
type Answer = { status: number; body: { error?: { code: string; message: string }; proof?: string; address?: string | null; computer?: string; run?: string; agent?: string } }

const signedIn = (over: object = {}) => [{ agent: 'claude', method: 'claude.ai', fingerprint: A, expiresAt: null, ...over }]

async function setup(t: TestContext, options: TestPlatformOptions = {}, { readsRuns = true } = {}) {
  let handle: MachinesHandle | undefined
  let records: WorkspaceHandle | undefined
  const gate: { refusal: { reason: WorkFailure; error: string } | null } = { refusal: null }
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handle = use(machines)
      records = use(workspace)
      handle.workSwitch(async () => null)
      handle.buildGate(async () => gate.refusal)
      if (readsRuns) handle.grants.readSource(async () => null)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe], options)
  t.after(() => platform.close())
  if (!handle || !records) throw new Error('machines did not start')
  const [computers, workspaceHandle] = [handle, records]
  setPollHold(platform, 0)
  const send = async (token: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Answer> => {
    const res = await app.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify(body) })
    const text = await res.text()
    return { status: res.status, body: text ? (JSON.parse(text) as Answer['body']) : {} }
  }
  const pair = async (accountId: AccountId, name: string): Promise<Paired> => {
    const { code } = await computers.createPairingCode(accountId)
    const res = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name, os: 'Linux' }) })
    return (await res.json()) as Paired
  }
  const poll = (machine: Paired, more: object = {}) => send(machine.token, 'poll', { agents: [], running: [], ...more })
  const owner = await testSignIn(app, platform)
  const build = await pair(owner.accountId, 'Laptop')
  const mac = await pair(owner.accountId, 'Mac mini')
  const awake = async (account: DetectedAccount | null = claude(), proxy: object | null = { address: HOLDER, name: null }) => {
    await poll(build)
    await poll(mac, { accounts: account ? [account] : [], proxy })
  }
  await awake()
  const connect = async (machine: Paired, account: DetectedAccount) => {
    const { records: all } = await workspaceHandle.snapshot(owner.accountId)
    const shown = all.find(r => r.collection === 'agentAccounts' && r.data?.['machine'] === machine.machineId && r.data['agent'] === account.agent)
    const res = await app.request(`/api/machines/${machine.machineId}/accounts`, { method: 'POST', headers: { ...owner.headers, 'content-type': 'application/json' }, body: JSON.stringify({ agent: account.agent, method: account.method, label: account.label, person: shown?.data?.['person'] ?? null }) })
    assert.equal(res.status, 200)
    return ((await res.json()) as { account: { id: string } }).account.id
  }
  const signIn = await connect(mac, claude())
  const disconnect = () => app.request(`/api/machines/${mac.machineId}/accounts/${signIn}`, { method: 'DELETE', headers: owner.headers })
  const issue = async (over: Partial<{ run: RunId; owner: AccountId; startedBy: AccountId; caller: MachineId; account: string }> = {}) =>
    platform.db.tx(tx => computers.grants.issue(tx, { run: newId('run'), owner: owner.accountId, startedBy: owner.accountId, caller: build.machineId, account: signIn, ...over }))
  const granted = async (over: Parameters<typeof issue>[0] = {}) => {
    const issued = await issue(over)
    assert.ok('proxy' in issued, JSON.stringify(issued))
    return issued.proxy
  }
  const open = (grant: string, by = build, address: string | null = CALLER) => send(by.token, 'grants/open', { grant, address })
  const redeem = (grant: string, over: object = {}, by = mac) => send(by.token, 'grants/redeem', { grant, session: randomUUID(), address: CALLER, signedIn: signedIn(), ...over })
  const live = async (over: Parameters<typeof issue>[0] = {}) => {
    const { grant } = await granted(over)
    assert.equal((await open(grant)).status, 200)
    const session = randomUUID()
    assert.equal((await redeem(grant, { session })).status, 200)
    return { grant, session }
  }
  const beat = (session: string, by = mac) => send(by.token, 'grants/beat', { session })
  return { gate, app, platform, computers, workspaceHandle, send, pair, poll, owner, build, mac, awake, connect, signIn, disconnect, issue, granted, open, redeem, live, beat }
}

const denied = (answer: Answer, reason: string, message: RegExp) => {
  assert.equal(answer.status, 403, JSON.stringify(answer))
  assert.equal(answer.body.error?.code, reason)
  assert.match(answer.body.error?.message ?? '', message)
}
const failed = (issued: object, reason: string, message: RegExp) => {
  assert.ok('reason' in issued && 'error' in issued, JSON.stringify(issued))
  assert.equal(issued.reason, reason)
  assert.match(String(issued.error), message)
}

test('a grant is opened by the build computer, redeemed once by the account computer, and tells both that they reached the right one', async t => {
  const { granted, open, redeem, beat, mac, send } = await setup(t)
  const run = newId('run')
  const proxy = await granted({ run })
  assert.deepEqual({ ...proxy, grant: '' }, { machine: mac.machineId, address: HOLDER, grant: '' })
  const opened = await open(proxy.grant)
  assert.equal(opened.status, 200)
  assert.equal(opened.body.address, HOLDER)
  assert.equal(opened.body.computer, 'Mac mini')
  const session = randomUUID()
  const redeemed = await redeem(proxy.grant, { session })
  assert.deepEqual(redeemed, { status: 200, body: { run, agent: 'claude', proof: opened.body.proof } })
  assert.equal((opened.body.proof ?? '').length, 43)
  assert.deepEqual(await redeem(proxy.grant, { session }), redeemed)
  denied(await redeem(proxy.grant), 'grant_refused', /used already/)
  denied(await open(proxy.grant), 'grant_refused', /used already/)
  assert.equal((await beat(session)).status, 200)
  assert.equal((await send(mac.token, 'grants/finish', { session })).status, 204)
  denied(await beat(session), 'grant_refused', /used already/)
  denied(await redeem(proxy.grant, { session }), 'grant_refused', /used already/)
})

test('a lent build goes on when either computer moves to the other address, before it starts and while it runs', async t => {
  const name = 'runner.legan.test'
  const { granted, send, build, mac, platform, awake } = await setup(t, { runnerHost: { name, told: true } })
  const [old, own] = [{}, { host: name }]
  const ways = [[old, own, own, own, old], [own, old, old, old, own], [old, old, own, old, own], [own, own, old, own, old]]
  for (const [i, [opens, redeems, first, second, ends]] of ways.entries()) {
    await awake()
    const { grant } = await granted()
    const opened = await send(build.token, 'grants/open', { grant, address: CALLER }, opens)
    assert.equal(opened.status, 200, `way ${i}`)
    const session = randomUUID()
    const redeemed = await send(mac.token, 'grants/redeem', { grant, session, address: CALLER, signedIn: signedIn() }, redeems)
    assert.deepEqual([redeemed.status, redeemed.body.proof], [200, opened.body.proof], `way ${i}`)
    for (const at of [first, second, first]) {
      platform.clock.advance(5000)
      assert.equal((await send(mac.token, 'grants/beat', { session }, at)).status, 200, `way ${i}`)
    }
    assert.equal((await send(mac.token, 'grants/finish', { session }, ends)).status, 204, `way ${i}`)
    denied(await send(mac.token, 'grants/beat', { session }, own), 'grant_refused', /used already/)
  }
})

test('a build borrows an account only for the person who paired the computer that has it', async t => {
  const { platform, owner, build, mac, issue, granted } = await setup(t)
  const colleague = newId('acct')
  failed(await issue({ startedBy: colleague }), 'not_your_source', /somebody else’s/)
  await platform.db.query('update machines_computers set owner_id = $2 where id = $1', [mac.machineId, colleague])
  failed(await issue({ startedBy: owner.accountId }), 'not_your_source', /somebody else’s/)
  await membersFor(platform.db, owner.accountId).allowSeveral()
  await fixtureMember(platform.db, owner.accountId, colleague)
  await platform.db.query('update machines_computers set owner_id = $2 where id = $1', [build.machineId, colleague])
  await granted({ startedBy: colleague })
})

test('a grant on a shared computer follows the current kind of sign-in', async t => {
  const bench = await setup(t)
  const { platform, owner, mac, signIn, issue, granted, poll, connect, open, redeem, beat } = bench
  const colleague = newId('acct')
  await membersFor(platform.db, owner.accountId).allowSeveral()
  await fixtureMember(platform.db, owner.accountId, colleague)
  await platform.db.query("update machines_computers set audience = 'workspace' where id = $1", [mac.machineId])
  const plan = { startedBy: colleague, caller: mac.machineId, account: signIn }
  failed(await issue(plan), 'personal_plan', /Admin can add an AI address/)
  await granted({ ...plan, startedBy: owner.accountId })

  const key = claude({ method: 'api_key', plan: null, label: 'API key', fingerprint: null })
  await poll(mac, { accounts: [key] })
  const use = { ...plan, account: await connect(mac, key) }
  const different = await granted(use)
  assert.equal((await open(different.grant, mac, null)).status, 200)
  denied(await redeem(different.grant, { address: null, signedIn: [claude()] }, mac), 'personal_plan', /Admin can add an AI address/)
  denied(await redeem(different.grant, { address: null, signedIn: [key] }, mac), 'grant_refused', /ended/)
  const waiting = await granted(use)
  const opened = await granted(use)
  const started = await granted(use)
  const session = randomUUID()
  for (const { grant } of [opened, started]) assert.equal((await open(grant, mac, null)).status, 200)
  assert.equal((await redeem(started.grant, { session, address: null, signedIn: [key] }, mac)).status, 200)
  assert.equal((await beat(session, mac)).status, 200)
  await poll(mac, { accounts: [claude()] })
  denied(await open(waiting.grant, mac, null), 'personal_plan', /Admin can add an AI address/)
  denied(await redeem(opened.grant, { address: null, signedIn: [key] }, mac), 'personal_plan', /Admin can add an AI address/)
  denied(await beat(session, mac), 'personal_plan', /Admin can add an AI address/)
  denied(await beat(session, mac), 'grant_refused', /ended/)
})

test('a workspace that may not build gets no grant, and one given before is refused, while a run that has started goes on', async t => {
  const { gate, issue, granted, open, redeem, live, beat } = await setup(t)
  const { session } = await live()
  const unopened = await granted()
  const opened = await granted()
  await open(opened.grant)
  gate.refusal = { reason: 'factory_off', error: 'Building isn’t open here.' }
  failed(await issue(), 'factory_off', /isn’t open/)
  denied(await open(unopened.grant), 'factory_off', /isn’t open/)
  denied(await redeem(opened.grant), 'factory_off', /isn’t open/)
  assert.equal((await beat(session)).status, 200)
  gate.refusal = null
  assert.equal((await redeem(opened.grant)).status, 200)
})

test('a grant nobody opened, or shown from another address, is worth nothing', async t => {
  const { granted, open, redeem } = await setup(t)
  const { grant } = await granted()
  denied(await redeem(grant), 'grant_refused', /gave no permission/)
  await open(grant)
  denied(await redeem(grant, { address: '100.64.0.66' }), 'grant_refused', /gave no permission/)
  denied(await redeem(grant, { address: null }), 'grant_refused', /gave no permission/)
  denied(await redeem(`lgg_${'x'.repeat(43)}`), 'grant_refused', /gave no permission/)
  assert.equal((await redeem(grant)).status, 200)
})

test('the two minutes start when the grant is opened, and end on time', async t => {
  const { granted, open, redeem, platform, awake } = await setup(t)
  const { grant } = await granted()
  platform.clock.advance(30 * 60_000)
  await awake()
  await open(grant)
  platform.clock.advance(2 * 60_000)
  await awake()
  denied(await redeem(grant), 'grant_refused', /within two minutes/)
  assert.equal((await open(grant)).status, 200)
  platform.clock.advance(2 * 60_000 - 1)
  assert.equal((await redeem(grant)).status, 200)
  const late = await (async () => { await awake(); return granted() })()
  platform.clock.advance(60 * 60_000)
  await awake()
  denied(await open(late.grant), 'grant_refused', /longer than an hour/)
})

test('only the two computers named in the grant can use it, whoever owns the others', async t => {
  const { granted, open, redeem, pair, poll, owner, app, platform, live, beat, send, build } = await setup(t)
  const other = await testSignIn(app, platform, 'other@example.com')
  const [third, stranger] = [await pair(owner.accountId, 'Third'), await pair(other.accountId, 'Stranger')]
  for (const machine of [third, stranger]) await poll(machine)
  const { grant } = await granted()
  for (const machine of [third, stranger]) {
    denied(await open(grant, machine), 'grant_refused', /gave no permission/)
    await open(grant)
    denied(await redeem(grant, {}, machine), 'grant_refused', /gave no permission/)
  }
  denied(await redeem(grant, {}, build), 'grant_refused', /gave no permission/)
  assert.equal((await redeem(grant)).status, 200)
  const { session } = await live()
  denied(await beat(session, stranger), 'grant_refused', /gave no permission/)
  await send(stranger.token, 'grants/finish', { session })
  assert.equal((await beat(session)).status, 200)
  assert.equal((await send('lgn_no', 'grants/open', { grant, address: CALLER })).status, 401)
  assert.equal((await send(build.token, 'grants/open', { grant, address: CALLER }, { origin: 'https://legan.test' })).status, 403)
})

test('another person can’t get a grant for this account or from this computer', async t => {
  const { issue, app, platform, pair, poll, build, signIn } = await setup(t)
  const other = await testSignIn(app, platform, 'other@example.com')
  const theirs = await pair(other.accountId, 'Theirs')
  await poll(theirs)
  failed(await issue({ owner: other.accountId, caller: theirs.machineId }), 'account_disconnected', /no longer in Legan/)
  failed(await issue({ owner: other.accountId, caller: build.machineId }), 'account_disconnected', /no longer in Legan/)
  failed(await issue({ caller: theirs.machineId }), 'grant_refused', /gave no permission/)
  failed(await issue({ account: 'agac_nothing' }), 'account_disconnected', /no longer in Legan/)
  assert.ok(signIn)
})

test('each problem with a computer or an account has its own reason and names it', async t => {
  const { issue, awake, computers, owner, mac, build, disconnect, platform, poll } = await setup(t)
  await awake(claude(), null)
  failed(await issue(), 'proxy_off', /proxy is off on Mac mini/)
  await awake(claude({ fingerprint: B }))
  failed(await issue(), 'account_changed', /Someone else is signed in to Claude Code on Mac mini/)
  await awake(claude({ expiresAt: new Date(platform.clock.now().getTime() - 1000).toISOString() }))
  failed(await issue(), 'account_expired', /Claude Code account on Mac mini has expired/)
  await awake(null)
  failed(await issue(), 'account_signed_out', /signed out/)
  await awake()
  await computers.setPaused(owner.accountId, mac.machineId, true)
  failed(await issue(), 'machine_paused', /Mac mini is paused/)
  await computers.setPaused(owner.accountId, mac.machineId, false)
  await computers.setPaused(owner.accountId, build.machineId, true)
  failed(await issue(), 'machine_paused', /Laptop is paused/)
  await computers.setPaused(owner.accountId, build.machineId, false)
  platform.clock.advance(60_000)
  await poll(build)
  failed(await issue(), 'machine_offline', /Mac mini is offline/)
  await awake()
  assert.equal((await disconnect()).status, 204)
  failed(await issue(), 'account_disconnected', /Claude Code account on Mac mini is disconnected/)
  await computers.revoke(owner.accountId, build.machineId)
  failed(await issue(), 'machine_revoked', /Laptop was removed/)
})

test('who is signed in is checked again at the moment of use', async t => {
  const { granted, open, redeem, platform } = await setup(t)
  const { grant } = await granted()
  await open(grant)
  denied(await redeem(grant, { signedIn: [] }), 'account_signed_out', /signed out/)
  denied(await redeem(grant, { signedIn: signedIn({ fingerprint: B }) }), 'account_changed', /Someone else/)
  denied(await redeem(grant, { signedIn: signedIn({ method: 'api_key' }) }), 'account_changed', /Someone else/)
  denied(await redeem(grant, { signedIn: signedIn({ expiresAt: new Date(platform.clock.now().getTime()).toISOString() }) }), 'account_expired', /expired/)
  denied(await redeem(grant, { signedIn: signedIn({ expiresAt: 'soon' }) }), 'account_expired', /expired/)
  assert.equal((await redeem(grant)).status, 200)
})

for (const [name, version] of [['knows the two reasons', install.SAYS_UNSURE_FROM], ['is from before them', '0.2.86'], ['never said its version', undefined]] as const) {
  test(`when the building computer ${name}, a sign-in nobody could check or name reads ${version === install.SAYS_UNSURE_FROM ? 'as that' : 'as it did before'}`, async t => {
    const { granted, open, redeem, poll, build } = await setup(t)
    await poll(build, version ? { version } : {})
    const { grant } = await granted()
    await open(grant)
    const now = version === install.SAYS_UNSURE_FROM
    const unasked = await redeem(grant, { signedIn: [], unasked: ['claude'] })
    if (now) denied(unasked, 'account_unasked', /^Legan couldn’t check which account Claude Code on Mac mini uses, so this build did not start\. Run the work order again\.$/)
    else denied(unasked, 'account_signed_out', /^The Claude Code account on Mac mini is signed out\. Sign in again/)
    const unnamed = await redeem(grant, { signedIn: signedIn({ fingerprint: null }) })
    if (now) denied(unnamed, 'account_unnamed', /^Claude Code on Mac mini didn’t say which account it uses, so this build did not start\. Run the work order again\. If it happens again, sign in again on that computer\.$/)
    else denied(unnamed, 'account_changed', /^Someone else is signed in/)
    denied(await redeem(grant, { signedIn: signedIn({ fingerprint: B }) }), 'account_changed', /Someone else/)
    denied(await redeem(grant, { signedIn: signedIn({ method: 'api_key', fingerprint: null }) }), 'account_changed', /Someone else/)
    denied(await redeem(grant, { signedIn: [], unasked: ['codex'] }), 'account_signed_out', /signed out/)
    assert.equal((await redeem(grant, { unasked: ['codex'] })).status, 200)
  })
}

test('a lent build starts when its computer also names an agent the server doesn’t know, and that agent is never counted', async t => {
  const { granted, open, redeem } = await setup(t)
  const later = { agent: 'later-agent', method: 'claude.ai', fingerprint: A, expiresAt: null }
  const opened = async () => {
    const { grant } = await granted()
    assert.equal((await open(grant)).status, 200)
    return grant
  }
  const grant = await opened()
  denied(await redeem(grant, { signedIn: [later] }), 'account_signed_out', /signed out/)
  denied(await redeem(grant, { signedIn: [later], unasked: [later.agent] }), 'account_signed_out', /signed out/)
  denied(await redeem(grant, { signedIn: [later, ...signedIn({ fingerprint: B })] }), 'account_changed', /Someone else/)
  for (const wrong of [{ signedIn: [...signedIn({ method: 7 })] }, { signedIn: 'claude' }, { signedIn: [{ method: 'claude.ai' }] }]) assert.equal((await redeem(grant, wrong)).status, 400)
  for (const passes of [{ signedIn: [later, ...signedIn()] }, { unasked: [later.agent] }]) {
    const { status, body } = await redeem(await opened(), passes)
    assert.deepEqual([status, body.agent], [200, 'claude'])
  }
})

for (const [agent, name, method] of [['claude', 'Claude Code', 'claude.ai'], ['codex', 'Codex', 'chatgpt']] as const) {
  test(`a ${name} account Legan has not read yet is lent while its sign-in is there and has not expired`, async t => {
    const { platform, owner, pair, poll, connect, granted, open, redeem } = await setup(t)
    const studio = await pair(owner.accountId, 'Studio')
    const seen = async (version?: string) => {
      assert.equal((await poll(studio, { ...(version && { version }), agents: [{ id: agent, name, version: '9.0.0', model: null }], accounts: [], proxy: { address: HOLDER, name: null } })).status, 200)
    }
    await seen(install.SAYS_UNSURE_FROM)
    const account = await connect(studio, claude({ agent, method: UNREAD, label: 'Account Legan can’t read', fingerprint: null }))
    const opened = async () => {
      const { grant } = await granted({ account })
      assert.equal((await open(grant)).status, 200)
      return grant
    }
    const there = (expiresAt: string | null = null, fingerprint: string | null = A) => ({ signedIn: [{ agent, method, fingerprint, expiresAt }] })
    const at = (ms: number) => new Date(platform.clock.now().getTime() + ms).toISOString()
    const out = new RegExp(`^The ${name} account on Studio is signed out\\. Sign in again on that computer`)
    const expired = new RegExp(`^The ${name} account on Studio has expired\\. Sign in again on that computer`)
    const other = agent === 'claude' ? 'codex' : 'claude'

    const grant = await opened()
    denied(await redeem(grant, there(at(0)), studio), 'account_expired', expired)
    denied(await redeem(grant, { signedIn: [] }, studio), 'account_signed_out', out)
    denied(await redeem(grant, { signedIn: [], unasked: [other] }, studio), 'account_signed_out', out)
    assert.equal((await redeem(grant, there(at(60_000)), studio)).status, 200)
    for (const passes of [there(), there(null, null), { signedIn: [], unasked: [agent] }]) assert.equal((await redeem(await opened(), passes, studio)).status, 200, JSON.stringify(passes))
  })
}

test('a sign-in that names nobody matches only the same kind of sign-in', async t => {
  const { awake, connect, mac, granted, open, redeem } = await setup(t)
  const token = claude({ method: 'oauth_token', fingerprint: null, plan: null, label: 'Token set on this computer' })
  await awake(token)
  const account = await connect(mac, token)
  const { grant } = await granted({ account })
  await open(grant)
  denied(await redeem(grant), 'account_changed', /Someone else/)
  assert.equal((await redeem(grant, { signedIn: signedIn({ method: 'oauth_token', fingerprint: null }) })).status, 200)
})

test('a live run ends when the account is disconnected, swapped, or either computer is removed', async t => {
  const { live, beat, disconnect, awake, computers, owner, mac, build, connect, open, redeem } = await setup(t)
  const swapped = await live()
  await awake(claude({ fingerprint: B }))
  denied(await beat(swapped.session), 'account_changed', /Someone else/)
  await awake()
  denied(await beat(swapped.session), 'grant_refused', /ended/)
  const expired = await live()
  await awake(null)
  assert.equal((await beat(expired.session)).status, 200)
  await awake()
  await computers.setPaused(owner.accountId, mac.machineId, true)
  assert.equal((await beat(expired.session)).status, 200)
  await computers.setPaused(owner.accountId, mac.machineId, false)
  await disconnect()
  denied(await beat(expired.session), 'account_disconnected', /disconnected/)
  denied(await open(expired.grant), 'grant_refused', /ended/)
  denied(await redeem(expired.grant, { session: expired.session }), 'grant_refused', /ended/)
  const account = await connect(mac, claude())
  const orphan = await live({ account })
  await computers.revoke(owner.accountId, build.machineId)
  denied(await beat(orphan.session), 'machine_revoked', /Laptop was removed/)
  await computers.revoke(owner.accountId, mac.machineId)
  assert.equal((await beat(orphan.session)).status, 401)
  await t.test('opening a grant says the lending computer was removed', async sub => {
    const bench = await setup(sub)
    const { grant } = await bench.granted()
    await bench.computers.revoke(bench.owner.accountId, bench.mac.machineId)
    denied(await bench.open(grant), 'machine_revoked', /Mac mini was removed from Legan/)
  })
  await t.test('opening a grant whose account is no longer known says that the account is disconnected', async sub => {
    const bench = await setup(sub)
    const { grant } = await bench.granted()
    await bench.platform.db.query('delete from machines_accounts where machine_id = $1', [bench.mac.machineId])
    denied(await bench.open(grant), 'account_disconnected', /on Mac mini is disconnected in Legan/)
  })
})

test('a grant opens only once the machines module knows how to read a run', async t => {
  const { granted, open } = await setup(t, {}, { readsRuns: false })
  const { status, body: { error } } = await open((await granted()).grant)
  assert.equal(status, 403)
  assert.equal(error?.code === 'grant_refused' && /no permission for this run/.test(error.message), true)
})

test('a run that settles or starts again leaves no earlier grant alive', async t => {
  const { live, beat, granted, open, platform, computers } = await setup(t)
  const run = newId('run')
  const first = await live({ run })
  const again = await granted({ run })
  denied(await beat(first.session), 'grant_refused', /newer attempt/)
  await platform.db.tx(tx => computers.grants.end(tx, run))
  await platform.db.tx(tx => computers.grants.end(tx, newId('run')))
  denied(await open(again.grant), 'grant_refused', /run has ended/)
})

test('an account on the build computer passes the same checks with no address', async t => {
  const { poll, build, connect, granted, open, redeem, beat, app, owner } = await setup(t)
  await poll(build, { accounts: [claude()] })
  const account = await connect(build, claude())
  const proxy = await granted({ account })
  assert.equal(proxy.address, null)
  denied(await open(proxy.grant), 'grant_refused', /gave no permission/)
  const opened = await open(proxy.grant, build, null)
  assert.equal(opened.body.address, null)
  const session = randomUUID()
  assert.equal((await redeem(proxy.grant, { session, address: null }, build)).status, 200)
  assert.equal((await beat(session, build)).status, 200)
  await app.request(`/api/machines/${build.machineId}/accounts/${account}`, { method: 'DELETE', headers: owner.headers })
  denied(await beat(session, build), 'account_disconnected', /Laptop is disconnected/)
})

test('two redeems at once give one session', async t => {
  const { granted, open, redeem } = await setup(t)
  const { grant } = await granted()
  await open(grant)
  const answers = await Promise.all([redeem(grant), redeem(grant), redeem(grant)])
  assert.deepEqual(answers.map(a => a.status).toSorted((a, b) => a - b), [200, 403, 403])
})

test('a grant is never stored, logged or synced in the clear', async t => {
  const { live, platform, workspaceHandle, owner } = await setup(t)
  const { grant } = await live()
  const { rows } = await platform.db.query('select * from machines_grants')
  assert.equal(rows.length, 1)
  for (const [place, value] of [['the table', rows], ['the logs', platform.logs], ['the workspace', await workspaceHandle.snapshot(owner.accountId)]] as const) {
    assert.ok(!JSON.stringify(value).includes(grant), `${place} holds the grant`)
  }
})

test('a proxy on a loopback address counts only when the server was started for it', async t => {
  const local = { address: '127.77.0.2:47810', name: null }
  const plain = await setup(t)
  await plain.awake(claude(), local)
  failed(await plain.issue(), 'proxy_off', /proxy is off/)
  const testing = await setup(t, { loopbackProxies: true })
  await testing.awake(claude(), local)
  assert.equal((await testing.granted()).address, local.address)
  await testing.awake(claude(), { address: '192.168.1.4:47810', name: null })
  failed(await testing.issue(), 'proxy_off', /proxy is off/)
})

test('a run that nobody stops ends by itself, after four hours or once its build computer is silent', async t => {
  const { live, beat, platform, awake, poll, mac } = await setup(t)
  const long = await live()
  for (let hour = 1; hour < 4; hour++) {
    platform.clock.advance(60 * 60_000)
    await awake()
    assert.equal((await beat(long.session)).status, 200)
  }
  platform.clock.advance(60 * 60_000)
  await awake()
  denied(await beat(long.session), 'timed_out', /four hours/)
  const silent = await live()
  const macOnly = () => poll(mac, { accounts: [claude()], proxy: { address: HOLDER, name: null } })
  platform.clock.advance(4 * 60_000)
  await macOnly()
  assert.equal((await beat(silent.session)).status, 200)
  platform.clock.advance(60_000)
  await macOnly()
  denied(await beat(silent.session), 'machine_offline', /Laptop hasn’t been heard from/)
})

test('asking about a grant before the sign-in is read uses nothing up', async t => {
  const { granted, open, redeem } = await setup(t)
  const { grant } = await granted()
  denied(await redeem(grant, { signedIn: undefined }), 'grant_refused', /gave no permission/)
  await open(grant)
  denied(await redeem(grant, { signedIn: undefined, address: '100.64.0.66' }), 'grant_refused', /gave no permission/)
  assert.deepEqual(await redeem(grant, { signedIn: undefined }), { status: 200, body: { ok: true } })
  assert.equal((await redeem(grant)).status, 200)
  denied(await redeem(grant, { signedIn: undefined }), 'grant_refused', /used already/)
})

test('the Legan that lends its Codex is looked at when a grant is given, opened and redeemed, and a run that has started goes on', async t => {
  const { poll, mac, build, connect, awake, issue, granted, open, redeem, beat, live } = await setup(t)
  const codex: DetectedAccount = { ...claude(), agent: 'codex', method: 'chatgpt', plan: 'plus' }
  const lending = (version?: string, notTaken?: object) => poll(mac, { version, ...(notTaken && { notTaken }), accounts: [claude(), codex], proxy: { address: HOLDER, name: null } })
  await lending(LENDS_CODEX_FROM)
  const account = await connect(mac, codex)
  const signedInThere = { signedIn: [{ agent: 'codex', method: 'chatgpt', fingerprint: A, expiresAt: null }] }
  const why = /^Legan on Mac mini is too old to lend its Codex account to a build\. Update it there/
  const [unopened, opened, running] = [await granted({ account }), await granted({ account }), await granted({ account })]
  for (const { grant } of [opened, running]) assert.equal((await open(grant)).status, 200)
  const session = randomUUID()
  assert.equal((await redeem(running.grant, { session, ...signedInThere })).status, 200)
  for (const version of [oneBefore(LENDS_CODEX_FROM), undefined]) {
    await lending(version)
    failed(await issue({ account }), 'runner_outdated', why)
    denied(await open(unopened.grant), 'runner_outdated', why)
    denied(await redeem(opened.grant, signedInThere), 'runner_outdated', why)
    denied(await redeem(opened.grant, { signedIn: undefined }), 'runner_outdated', why)
    assert.equal((await beat(session)).status, 200)
    await live()
  }
  const command = 'The computer’s page in Legan shows the command for the update. Run it on that computer, then run the work order again.'
  for (const [reason, says] of [['needs_command', command], ['went_back', 'Update it there, or wait until it has updated itself, then run the work order again.']]) {
    await lending(oneBefore(LENDS_CODEX_FROM), { version: install.LATEST_RUNNER_VERSION, why: reason })
    failed(await issue({ account }), 'runner_outdated', new RegExp(`^Legan on Mac mini is too old to lend its Codex account to a build\\. ${says}$`))
  }
  await lending(LENDS_CODEX_FROM)
  assert.equal((await open(unopened.grant)).status, 200)
  assert.equal((await redeem(opened.grant, signedInThere)).status, 200)
  await awake()
  await poll(build, { version: oneBefore(LENDS_CODEX_FROM), accounts: [codex] })
  assert.equal((await granted({ account: await connect(build, codex) })).address, null)
})

test('no grant is given, opened or redeemed for an account that Legan never lends, and its own computer still uses it', async t => {
  const { poll, mac, build, connect, awake, issue, granted, open, redeem, beat, live } = await setup(t)
  const { session } = await live()
  const [unopened, opened] = [await granted(), await granted()]
  assert.equal((await open(opened.grant)).status, 200)
  t.mock.property(AGENTS.claude.can, 'lending', false)
  const why = /^Legan can’t lend a Claude Code account yet\. Choose another account, then run the work order again\.$/
  failed(await issue(), 'account_not_lent', why)
  denied(await open(unopened.grant), 'account_not_lent', why)
  denied(await redeem(opened.grant), 'account_not_lent', why)
  assert.equal((await beat(session)).status, 200)
  assert.equal((await granted({ caller: mac.machineId })).address, null)
  await awake()
  await poll(build, { accounts: [claude()] })
  assert.equal((await granted({ account: await connect(build, claude()) })).address, null)
})

test('every version from which a runner can do something is one that exists', () => {
  const from = Object.entries(install).flatMap(([name, value]) => name.endsWith('_FROM') && typeof value === 'string' ? [[name, value] as const] : [])
  assert.ok(from.some(([name]) => name === 'SAYS_UNSURE_FROM'))
  assert.deepEqual(from.filter(([, version]) => install.isBehind(install.LATEST_RUNNER_VERSION, version)), [])
})
