import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { AgentAccount } from '../../../../shared/index.ts'
import { newId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle } from './index.ts'
import { sourceFacts } from './sources.ts'
import { workAvailability } from './availability.ts'
import { sameSignIn } from './accounts.ts'

const PROGRAM = { id: 'grok', name: 'Grok Build', version: '1.0.121' }
const PLAN = { agent: 'grok', method: 'grok.com', plan: null, label: null, fingerprint: null, mark: null, address: null, expiresAt: null }
const KEY = { ...PLAN, method: 'api_key' }
const ONE = { ...PLAN, fingerprint: 'a'.repeat(64) }
const KEY_TEXT = 'Legan uses Grok Build only with a grok.com account for now.'
const CODEX = { ...PLAN, agent: 'codex', method: 'chatgpt', fingerprint: 'a'.repeat(64) }
const OTHER = { ...PLAN, fingerprint: 'b'.repeat(64) }

const facts = (agent: 'claude' | 'codex' | 'grok', fingerprint: string | null) => ({ agent, method: AGENTS[agent].planSignIn.method, fingerprint, mark: null, address: null })
const signedIn = (fingerprint: string | null) => ({ signedIn: [{ agent: 'grok', method: 'grok.com', fingerprint, expiresAt: null }] })
const same = (before: string | null, now: string | null) => (['claude', 'codex', 'grok'] as const).map(agent => sameSignIn(facts(agent, before), facts(agent, now)))
const later = (fingerprint: string | null) => ({ agent: 'later-agent' as 'grok', method: 'later', fingerprint, mark: null, address: null })

async function connected(t: TestContext) {
  let handles: { computers: MachinesHandle; records: WorkspaceHandle } | undefined
  const endings: string[] = []
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(platform, use) {
      platform.outbox.on<{ agent: string; state: string }>('machines.account.ended', async ({ payload }) => void endings.push(`${payload.agent} ${payload.state}`))
      handles = { computers: use(machines), records: use(workspace) }
      handles.computers.workSwitch(async () => null)
      handles.computers.buildGate(async () => null)
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, machines, probe])
  t.after(() => platform.close())
  if (!handles) throw new Error('machines did not start')
  const { computers, records } = handles
  setPollHold(platform, 0)
  const { accountId, headers } = await testSignIn(app, platform)
  const send = (path: string, body: object, token?: string) => app.request(`/api/runner/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const { code } = await computers.createPairingCode(accountId)
  const { token, machineId } = (await (await send('pair', { code, name: 'Desk', os: 'Ubuntu 24.04' })).json()) as { token: string; machineId: MachineId }
  const poll = async (accounts: object[], program: object = PROGRAM) => {
    const res = await send('poll', { agents: [program], running: [], version: LATEST_RUNNER_VERSION, accounts }, token)
    assert.equal(res.status, 200)
    await res.text()
  }
  const shown = async () => (await records.snapshot(accountId)).records.flatMap(({ collection, data }) => {
    if (collection !== 'agentAccounts' || !data) return []
    const { agent, method, label, plan, state } = data as Omit<AgentAccount, 'id'>
    return [{ agent, method, label, plan, state }]
  })
  const id = async () => (await records.snapshot(accountId)).records.find(({ collection }) => collection === 'agentAccounts')?.id ?? ''
  const connect = async (account: typeof PLAN | typeof ONE) => {
    const record = (await records.snapshot(accountId)).records.find(({ collection }) => collection === 'agentAccounts')
    const res = await app.request(`/api/machines/${machineId}/accounts`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'grok', method: account.method, label: record?.data?.['label'], person: record?.data?.['person'] ?? null }) })
    const { error } = (await res.json()) as { error?: { code: string; message: string } }
    return { status: res.status, code: error?.code ?? null, text: error?.message ?? null }
  }
  const signIn = async (agent = 'grok') => (await computers.signIns(platform.db, accountId)).find(one => one.agent === agent)
  const place = async () => sourceFacts(await computers.list(accountId), await computers.signIns(platform.db, accountId)).places.find(({ agent }) => agent === 'grok')
  const issue = async (caller = machineId) => platform.db.tx(async tx => computers.grants.issue(tx, { run: newId('run'), owner: accountId, startedBy: accountId, caller, account: await id() }))
  const granted = async () => {
    const issued = await issue()
    assert.ok('proxy' in issued, JSON.stringify(issued))
    assert.equal(issued.proxy.address, null)
    const opened = await send('grants/open', { grant: issued.proxy.grant, address: null }, token)
    assert.equal(opened.status, 200)
    return issued.proxy.grant
  }
  const redeem = async (grant: string, more: object, session: string = randomUUID()) => {
    const res = await send('grants/redeem', { grant, session, address: null, ...more }, token)
    const body = (await res.json()) as { agent?: string; error?: { code: string; message: string } }
    return { status: res.status, agent: body.agent, code: body.error?.code, text: body.error?.message }
  }
  const building = async () => {
    const session = randomUUID()
    assert.equal((await redeem(await granted(), signedIn(ONE.fingerprint), session)).status, 200)
    return async () => {
      const res = await send('grants/beat', { session }, token)
      return res.status === 200 ? 'goes on' : ((await res.json()) as { error: { code: string } }).error.code
    }
  }
  const disconnect = async () => assert.equal((await app.request(`/api/machines/${machineId}/accounts/${await id()}`, { method: 'DELETE', headers })).status, 204)
  const connectedAt = async () => (await records.snapshot(accountId)).records.find(({ collection }) => collection === 'agentAccounts')?.data?.['connectedAt']
  const ended = async () => {
    await platform.outbox.drain()
    return endings.splice(0)
  }
  const close = (closed: boolean) => { platform.config.openAgents = async () => agent => !closed || agent !== 'grok' }
  close(false)
  return { close, poll, ended, shown, connect, connectedAt, disconnect, signIn, place, issue, granted, redeem, building, computers, accountId }
}

test('a Grok Build sign-in without a fingerprint starts no work: it is not connected, has no ready place and gets no grant', async t => {
  const s = await connected(t)
  for (const unclear of [PLAN, KEY]) {
    await s.poll([unclear])
    assert.deepEqual((await s.shown()).map(one => [one.method, one.state]), [[unclear.method, 'unknown']])
    const { status, code } = await s.connect(unclear)
    assert.deepEqual([status, code], [409, 'account_unnamed'])
    assert.deepEqual([(await s.signIn())?.refusal, (await s.signIn())?.buildRefusal], ['account_unnamed', 'account_unnamed'])
    const place = await s.place()
    assert.deepEqual([place?.state, place?.buildState, place?.unnamed], ['agent_not_ready', 'agent_not_ready', unclear === KEY ? 'key' : 'account'])
    const issued = await s.issue()
    assert.ok('reason' in issued)
    assert.equal(issued.reason, 'account_unnamed')
  }
})

test('the first sign-in that has a fingerprint is on by itself, with the name of the sign-in', async t => {
  const s = await connected(t)
  await s.poll([PLAN])
  await s.poll([ONE])
  assert.deepEqual(await s.shown(), [{ agent: 'grok', method: 'grok.com', label: 'grok.com account', plan: null, state: 'ready' }])
  assert.equal((await s.signIn())?.refusal, null)
  assert.equal((await s.place())?.state, 'ready')
})

test('another person who signs in to Grok Build between two reports must be connected again', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  await s.poll([OTHER])
  assert.deepEqual((await s.shown()).map(one => one.state), ['changed'])
  assert.equal((await s.signIn())?.refusal, 'account_changed')
})

test('a report without the fingerprint stops new work, and only the same person’s fingerprint opens it again', async t => {
  const s = await connected(t)
  for (const report of [[PLAN], []]) {
    await s.poll([ONE])
    assert.equal((await s.signIn())?.refusal, null)
    await s.poll(report)
    assert.equal((await s.signIn())?.refusal, 'account_unnamed', JSON.stringify(report))
  }
  await s.poll([OTHER])
  assert.equal((await s.signIn())?.refusal, 'account_changed')
  await s.poll([PLAN])
  await s.poll([ONE])
  assert.equal((await s.signIn())?.refusal, null)
})

test('an account of Grok Build stays as it was while Legan is still checking the program, and none is made up before', async t => {
  const s = await connected(t)
  const checking = { ...PROGRAM, version: null, problem: 'unchecked' }
  await s.poll([], checking)
  assert.deepEqual(await s.shown(), [])
  await s.poll([ONE])
  await s.poll([], checking)
  assert.deepEqual((await s.shown()).map(one => [one.method, one.state]), [['grok.com', 'ready']])
  assert.notEqual((await s.place())?.state, 'ready')
})

test('two sign-ins without a fingerprint are never the same one for Grok Build, and Claude Code and Codex are compared as before', () => {
  assert.deepEqual(same(null, null), [true, true, false])
  assert.deepEqual(same('a', null), [true, true, false])
  assert.deepEqual(same(null, 'a'), [true, true, false])
  assert.deepEqual(same('a', 'a'), [true, true, true])
  assert.deepEqual(same('a', 'b'), [false, false, false])
})

test('a sign-in of an agent that isn’t on the list needs a fingerprint too', () => {
  assert.equal(sameSignIn(later(null), later(null)), false)
  assert.equal(sameSignIn(later('a'), later('a')), true)
})

test('a build on the account’s own computer redeems its grant with the same Grok Build sign-in only', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  const grant = await s.granted()
  assert.deepEqual([(await s.redeem(grant, signedIn(null))).code, (await s.redeem(grant, signedIn(OTHER.fingerprint))).code], ['account_unnamed', 'account_changed'])
  assert.deepEqual([(await s.redeem(grant, { signedIn: [], unasked: ['grok'] })).code, (await s.redeem(grant, { signedIn: [] })).code], ['account_unasked', 'account_signed_out'])
  const redeemed = await s.redeem(grant, signedIn(ONE.fingerprint))
  assert.deepEqual([redeemed.status, redeemed.agent], [200, 'grok'])
})

test('a grant given before the sign-in became unclear is not redeemed', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  const grant = await s.granted()
  await s.poll([PLAN])
  const answer = await s.redeem(grant, { signedIn: [{ agent: 'grok', method: 'grok.com', fingerprint: ONE.fingerprint, expiresAt: null }] })
  assert.equal(answer.code, 'account_unnamed')
  assert.match(answer.text ?? '', /^Grok Build on Desk didn’t say which account it uses/)
})

test('an agent this version doesn’t know is left out of what a computer says when it redeems, and the request goes on', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  const unknown = { agent: 'later-agent', method: 'unknown', fingerprint: null, more: 7 }
  const mine = { agent: 'grok', method: 'grok.com', fingerprint: ONE.fingerprint, expiresAt: null }
  const redeemed = await s.redeem(await s.granted(), { signedIn: [unknown, mine], unasked: ['later-agent'] })
  assert.deepEqual([redeemed.status, redeemed.agent], [200, 'grok'])
  assert.equal((await s.redeem(await s.granted(), { signedIn: [unknown] })).code, 'account_signed_out')
})

test('an unclear sign-in is refused for a build with a sentence about the account, not about a computer that is off', async t => {
  t.mock.property(AGENTS.grok.can, 'builds', true)
  const s = await connected(t)
  await s.poll([PLAN])
  const [computer] = await s.computers.list(s.accountId)
  assert.ok(computer)
  const account = { id: 'account-1', machine: computer.id, agent: 'grok' as const, method: 'grok.com', plan: null, label: 'grok.com account', state: 'unknown' as const, connectedAt: null, checkedAt: null, expiresAt: null }
  const { block } = workAvailability({ computer: { ...computer, repos: [] }, repository: null, account, accountComputer: computer })
  assert.equal(block?.reason, 'account_unnamed')
  assert.match(block?.text ?? '', /^Grok Build on Desk doesn’t say which account it uses/)
})

test('a computer that redeems without saying who is signed in is refused for Grok Build, and the grant isn’t used up', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  const grant = await s.granted()
  const refused = await s.redeem(grant, {})
  assert.deepEqual([refused.status, refused.code], [403, 'account_unnamed'])
  assert.equal((await s.redeem(grant, signedIn(ONE.fingerprint))).status, 200)
})

for (const [what, reports] of [
  ['an API key', [KEY]],
  ['another account that then stops saying which one it is', [OTHER, PLAN]],
] as const) {
  test(`a running build ends when the sign-in changes to ${what}`, async t => {
    const s = await connected(t)
    await s.poll([ONE])
    const beat = await s.building()
    assert.equal(await beat(), 'goes on')
    for (const report of reports) await s.poll([report])
    assert.equal(await beat(), 'account_changed')
  })
}

test('a running build ends when its account is disconnected, also while the sign-in doesn’t say which account it is', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  const beat = await s.building()
  await s.poll([PLAN])
  await s.disconnect()
  await s.poll([PLAN])
  assert.equal(await beat(), 'account_disconnected')
})

for (const [what, report, expected] of [
  ['ends when its sign-in stops saying which account it is', [PLAN], 'account_unnamed'],
  ['goes on while the computer can’t read its sign-in at all', [], 'goes on'],
] as const) {
  test(`a running build ${what}, and no new build starts`, async t => {
    const s = await connected(t)
    await s.poll([ONE])
    const beat = await s.building()
    await s.poll([...report])
    assert.equal(await beat(), expected)
    const issued = await s.issue()
    assert.equal('reason' in issued && issued.reason, 'account_unnamed')
  })
}

test('work that runs with an account is told once when the sign-in stops saying which account it is, and not when a check fails', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  await s.poll([])
  assert.deepEqual(await s.ended(), [])
  await s.poll([PLAN])
  assert.deepEqual(await s.ended(), ['grok unnamed'])
  await s.poll([PLAN])
  await s.poll([])
  await s.poll([ONE])
  assert.deepEqual(await s.ended(), [])
  await s.poll([OTHER])
  await s.poll([PLAN])
  assert.deepEqual(await s.ended(), ['grok changed'])
})

test('an earlier Legan that doesn’t report Grok Build at all ends no work with it, and starts none', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  await s.poll([], { id: 'claude', name: 'Claude Code', version: '99.0.0' })
  assert.deepEqual(await s.ended(), [])
  assert.equal((await s.signIn())?.refusal, 'account_unnamed')
  assert.equal((await s.place())?.state, 'agent_missing')
})

test('a sign-in of Grok Build stays as it is while Grok Build is closed to the owner of the computer, ends no work, and is followed again once it is open', async t => {
  const s = await connected(t)
  await s.poll([ONE])
  const [before, own, since] = [await s.shown(), (await s.place())?.own, await s.connectedAt()]
  const beat = await s.building()
  s.close(true)
  for (const report of [[], [PLAN], [OTHER]]) {
    await s.poll(report)
    assert.deepEqual([await s.shown(), (await s.place())?.own, await s.connectedAt()], [before, own, since], JSON.stringify(report))
    assert.equal(await beat(), 'goes on', JSON.stringify(report))
  }
  await s.poll([], { id: 'claude', name: 'Claude Code', version: '99.0.0' })
  assert.deepEqual((await s.shown()).filter(one => one.agent === 'grok'), before)
  assert.deepEqual(await s.ended(), [])
  s.close(false)
  await s.poll([ONE])
  assert.deepEqual([(await s.place())?.own, (await s.signIn())?.refusal, await beat()], [own, null, 'goes on'])
  await s.poll([OTHER])
  assert.deepEqual(await s.ended(), ['grok changed'])
})

test('no sign-in of Grok Build is written down for a computer while Grok Build is closed to its owner', async t => {
  const s = await connected(t)
  s.close(true)
  await s.poll([ONE])
  assert.equal(await s.signIn(), undefined)
  s.close(false)
  await s.poll([ONE])
  assert.equal((await s.signIn())?.refusal, null)
})

test('work with Codex goes on when its sign-in no longer says which account it is', async t => {
  const s = await connected(t)
  const program = { id: 'codex', name: 'Codex', version: '99.0.0' }
  await s.poll([CODEX], program)
  await s.poll([{ ...CODEX, fingerprint: null }], program)
  assert.deepEqual(await s.ended(), [])
  assert.equal((await s.signIn('codex'))?.refusal, null)
})

test('a sign-in that says later which account it is connects once and asks nobody, also when it was known before', async t => {
  const s = await connected(t)
  await s.poll([PLAN])
  await s.poll([ONE])
  const [own, since] = [(await s.place())?.own, await s.connectedAt()]
  assert.ok(own && since)
  for (const [report, state] of [[ONE, 'ready'], [PLAN, 'unknown'], [PLAN, 'unknown'], [ONE, 'ready']] as const) {
    await s.poll([report])
    assert.deepEqual((await s.shown()).map(one => one.state), [state])
    assert.deepEqual([(await s.place())?.own, await s.connectedAt()], [own, since])
  }
  assert.equal((await s.signIn())?.refusal, null)
})

for (const [when, reports] of [['from the start', [KEY]], ['after a grok.com account', [ONE, KEY]]] as const) {
  test(`with an API key ${when}, the person reads that Legan needs a grok.com account`, async t => {
    t.mock.property(AGENTS.grok.can, 'builds', true)
    const s = await connected(t)
    for (const report of reports) await s.poll([report])
    assert.equal((await s.connect(KEY)).text, KEY_TEXT)
    assert.equal((await s.place())?.unnamed, 'key')
    const issued = await s.issue()
    assert.ok('reason' in issued)
    assert.deepEqual([issued.reason, issued.error], ['account_unnamed', KEY_TEXT])
    const [computer] = await s.computers.list(s.accountId)
    const [shown] = await s.shown()
    assert.ok(computer && shown)
    const account = { ...shown, id: 'account-1', machine: computer.id, connectedAt: null, checkedAt: null, expiresAt: null }
    const { block } = workAvailability({ computer: { ...computer, repos: [] }, repository: null, account, accountComputer: computer })
    assert.deepEqual([block?.reason, block?.text], ['account_unnamed', KEY_TEXT])
  })
}
