import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { isDeepStrictEqual as same } from 'node:util'
import type { AgentId } from '../../../../shared/index.ts'
import { buildWith, CLICKED, grokAccount, grokBench, WITH_GROK } from './testing/grok.ts'
import { account, bench, MARK, OTHER } from './testing/router.ts'

const agents = ['claude', 'codex', 'grok'] as const

async function setup(agent: AgentId, { unpicked = false, lent = false, marked = agent === 'claude' } = {}) {
  const s = await grokBench({ router: true })
  const waiting = unpicked ? await s.start() : null
  const desk = await s.pair(s.person.accountId, 'Desk')
  const original = agent === 'grok' ? grokAccount() : account(agent, marked ? MARK : null)
  const extra = lent ? { proxy: { address: '100.64.0.9:47810', name: null } } : {}
  const poll = async (signIn: object, more = {}) => (await s.poll(desk, [signIn], [], WITH_GROK, { ...extra, ...more })).flatMap(command => command.type === 'run' ? [command.run] : [])
  const initial = await poll(original)
  const { source, id: accountId } = await s.keyOf(desk, agent)
  const replace = async (more = {}) => {
    const replacement = { ...original, fingerprint: 'f'.repeat(64), mark: original.mark ? OTHER : null }
    assert.deepEqual((await poll(replacement, more)).map(run => run.id), [])
    const records = await s.records.snapshot(s.person.accountId)
    const row = records.records.find(r => r.collection === 'agentAccounts' && r.data?.['machine'] === desk.machineId && r.data?.['agent'] === agent)
    assert.ok(row?.data)
    assert.equal(row.data['state'] === 'changed', true)
    const { method, label, person } = row.data
    const connected = await s.post(`/api/machines/${desk.machineId}/accounts`, { agent, method, label, person })
    assert.equal(connected.status, 200)
    assert.equal((await s.keyOf(desk, agent)).source === source, false)
    s.platform.clock.advance(20_000)
    return replacement
  }
  return { s, desk, original, poll, source, accountId, replace, waiting, initial }
}

async function firstOffer(agent: AgentId, options: { unpicked?: boolean; marked?: boolean } = {}) {
  const context = await setup(agent, options)
  const { s, desk, original, poll, source, waiting } = context
  const { id } = waiting ?? await s.start({ pick: { source, machine: desk.machineId, ...CLICKED } })
  const [first] = waiting ? context.initial : await poll(original)
  assert.equal(first?.id, id)
  assert.equal(first.signIn?.fingerprint === original.fingerprint, true)
  return { ...context, first, id }
}

for (const agent of agents) {
  test(`An offer that was lost goes only to the same account, also when another one connects first (${agent})`, async () => {
    const { s, poll, id, replace } = await firstOffer(agent)
    const replacement = await replace()
    const offered = await poll(replacement)
    assert.equal(offered.length, 0)
    const ended = await s.run(id)
    assert.equal(ended.state, 'failed')
    assert.equal(ended.reason === 'account_changed', true)
    assert.equal(ended.error?.startsWith('Another account signed in to '), true)
    const messages = await s.outbox()
    const after = await s.run(id)
    assert.equal(same([after.state, after.reason, after.error], ['failed', 'account_changed', ended.error]), true)
    assert.equal(same(messages.filter(message => message.key === id).map(message => message.topic).toSorted(), ['runs.settled.channels', 'runs.settled.documents']), true)
    const notices = (await s.changes(s.person.accountId)).filter(change => change.collection === 'inbox' && change.data?.['run'] === id && change.data['outcome'] === 'failed')
    assert.equal(notices.length, 1)
  })
}

test('A renewed sign-in of the same account takes the first offer again and finishes the work', async () => {
  for (const agent of agents) {
    const { s, desk, original, poll, first, id, source } = await firstOffer(agent)
    const renewed = { ...original, expiresAt: new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString() }
    assert.equal((await poll(renewed)).length, 0)
    assert.equal((await s.keyOf(desk, agent)).source === source, true)
    s.platform.clock.advance(20_000)
    const [again] = await poll(renewed)
    assert.equal(again?.id, id)
    assert.equal(again.leaseToken === first.leaseToken, false)
    assert.equal(same(again.signIn, first.signIn), true)
    await s.finish(desk, id, again.leaseToken)
    assert.equal((await s.run(id)).state, 'done')
  }
})

async function build(agent: AgentId, when: 'queued' | 'offered' | 'lent') {
  const lent = when === 'lent'
  const { s, desk, source, accountId, replace } = await setup(agent, { lent })
  const builder = lent ? await s.computer('Laptop', []) : desk
  const { machineId } = builder
  const { id } = await s.start({ ...buildWith(accountId), machineId, pick: { source, machine: machineId, model: null } })
  if (when === 'offered') {
    const [first] = await s.claim(builder)
    assert.equal(first?.id, id)
    assert.equal(first.agent === agent, true)
  }
  await replace(when === 'queued' ? { repos: undefined, commands: undefined } : {})
  assert.equal((await s.run(id)).state, when === 'offered' ? 'running' : 'queued')
  assert.deepEqual((await s.claim(builder)).map(run => run.id), [])
  const ended = await s.run(id)
  assert.equal(ended.state, 'failed')
  assert.equal(ended.reason === 'account_changed', true)
}

for (const agent of ['claude', 'codex'] as const) {
  test(`A queued build starts only with the account it was given to (${agent})`, () => build(agent, 'queued'))
  test(`A build offer that was lost goes only to the account it was given to (${agent})`, () => build(agent, 'offered'))
}

test('A build that borrows an account on another computer stays with that account', () => build('claude', 'lent'))

test('With no pick, the second offer still belongs to the account used for the first', async () => {
  const { s, poll, id, source, replace } = await firstOffer('claude', { unpicked: true })
  const result = await s.platform.db.query("select source, bound is not null as routed, bound->>'source' as picked from runs_runs where id = $1", [id])
  assert.equal(same(result.rows.map(row => ({ ...row })), [{ source, routed: true, picked: null }]), true)
  const replacement = await replace()
  assert.deepEqual((await poll(replacement)).map(run => run.id), [])
  const ended = await s.run(id)
  assert.equal(ended.state, 'failed')
  assert.equal(ended.reason === 'account_changed', true)
})

for (const drained of [false, true]) {
  test(drained ? 'After the move notice the same account takes its chat' : 'While the move notice waits the chat stays queued', async () => {
    const s = await bench({ router: true })
    const original = account('claude', null)
    const old = await s.computer('Desk', [original])
    s.platform.clock.advance(3_600_000)
    const now = await s.computer('Desk', [original])
    const { source } = await s.keyOf(now, 'claude')
    const { id } = await s.start({ pick: { source, machine: now.machineId } })
    const joined = await s.request('POST', `/api/machines/${now.machineId}/same`, { headers: s.person.headers, body: { earlier: old.machineId, same: true } })
    assert.equal(joined.status, 204)
    assert.equal((await s.keyOf(now, 'claude')).source === source, false)
    if (drained) await s.outbox()
    const offers = await s.claim(now)
    assert.equal(same(offers.map(run => [run.id, run.signIn?.fingerprint]), drained ? [[id, original.fingerprint]] : []), true)
    assert.equal((await s.run(id)).state, drained ? 'running' : 'queued')
  })
}

test('Gaining a mark keeps the same account for the second offer', async () => {
  const { s, desk, original, poll, first, id } = await firstOffer('claude', { marked: false })
  s.platform.clock.advance(20_000)
  const [again] = await poll({ ...original, mark: MARK })
  assert.equal(again?.id, id)
  assert.equal(again.leaseToken === first.leaseToken, false)
  assert.equal(same([again.signIn?.fingerprint, again.signIn?.mark], [original.fingerprint, MARK]), true)
  await s.finish(desk, id, again.leaseToken)
  assert.equal((await s.run(id)).state, 'done')
})

async function permission({ lent = false, marked = true } = {}) {
  const context = await setup('claude', { lent, marked })
  const { s, desk, source, accountId } = context
  const builder = lent ? await s.computer('Laptop', []) : desk
  const { machineId } = builder
  const { id } = await s.start({ ...buildWith(accountId), machineId, pick: { source, machine: machineId, model: null } })
  const [offer] = await s.claim(builder)
  assert.equal(offer?.id, id)
  const given = offer.work?.action === 'build' && offer.work.proxy?.grant
  assert.ok(given)
  const address = lent ? '100.64.0.7' : null
  const session = randomUUID()
  const open = () => s.request('POST', '/api/runner/grants/open', { token: builder.token, body: { grant: given, address } })
  const redeem = (signIn: object) => s.request('POST', '/api/runner/grants/redeem', {
    token: desk.token, body: { grant: given, address, session, signedIn: [signIn] },
  })
  const beat = () => s.request('POST', '/api/runner/grants/beat', { token: desk.token, body: { session } })
  return { ...context, offer, open, redeem, beat }
}

const refused = [403, 'account_changed']

async function answer(response: Response) {
  const body = await response.json() as { error?: { code: string } }
  return [response.status, body.error?.code]
}

async function usePermission(step: 'open' | 'redeem', lent = false) {
  const { open, redeem, replace } = await permission({ lent })
  if (step === 'redeem') assert.equal((await open()).status, 200)
  const replacement = await replace()
  return answer(step === 'open' ? await open() : await redeem(replacement))
}

test('A build permission opens and is redeemed only with the account it was issued for', async () => {
  assert.equal(same(await usePermission('open'), refused), true)
  assert.equal(same(await usePermission('redeem'), refused), true)
})

test('A build permission still redeems after the same account renews its sign-in', async () => {
  const { s, desk, source, original, poll, open, redeem } = await permission()
  assert.equal((await open()).status, 200)
  const renewed = { ...original, expiresAt: new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString() }
  assert.deepEqual((await poll(renewed)).map(run => run.id), [])
  assert.equal((await s.keyOf(desk, 'claude')).source === source, true)
  assert.equal((await redeem(renewed)).status, 200)
})

test('A build permission still redeems after the same account gains a mark', async () => {
  const { s, desk, source, original, poll, open, redeem } = await permission({ marked: false })
  assert.equal((await open()).status, 200)
  const marked = { ...original, mark: MARK }
  assert.deepEqual((await poll(marked)).map(run => run.id), [])
  assert.equal((await s.keyOf(desk, 'claude')).source === source, false)
  assert.equal((await redeem(marked)).status, 200)
})

test('A running build goes on only with the account it began with', async () => {
  const { s, desk, original, offer, open, redeem, beat, replace } = await permission()
  assert.equal((await open()).status, 200)
  assert.equal((await redeem(original)).status, 200)
  assert.equal((await s.report(desk.token, offer.id, offer.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
  assert.equal((await beat()).status, 200)
  await replace({ running: [offer.id] })
  assert.equal(same(await answer(await beat()), refused), true)
})

test('A build permission opens, starts and goes on only while its run is there, with or without a stored source', async () => {
  const steps = ['open', 'redeem', 'beat'] as const
  const passes = async (at: (typeof steps)[number], change: string) => {
    const { s, original, offer, open, redeem, beat } = await permission()
    const ask = { open, redeem: () => redeem(original), beat }
    for (const step of steps.slice(0, steps.indexOf(at))) assert.equal((await ask[step]()).status, 200)
    assert.equal((await s.platform.db.query(change, [offer.id])).rowCount, 1)
    return answer(await ask[at]())
  }
  for (const step of steps) assert.equal(same(await passes(step, 'update runs_runs set source = null where id = $1'), [200, undefined]), true)
  const gone = []
  for (const step of steps) gone.push(same(await passes(step, 'delete from runs_runs where id = $1'), [403, 'grant_refused']))
  assert.deepEqual(gone, steps.map(() => true))
})

test('A lent build permission is redeemed only with the account it was issued for', async () => {
  assert.equal(same(await usePermission('redeem', true), refused), true)
})

test('A chat without a pick can use another account after its first offer goes back to the queue', async () => {
  const { s, id, replace, poll } = await firstOffer('claude', { unpicked: true })
  await s.runs.sweep()
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.run(id)).state, 'queued')
  const replacement = await replace()
  await s.outbox()
  assert.equal((await s.run(id)).state, 'queued')
  const [again] = await poll(replacement)
  assert.equal(same([again?.id, again?.signIn?.fingerprint], [id, replacement.fingerprint]), true)
})

for (const mark of [false, true]) {
  test(`A running build continues after its account ${mark ? 'gains a mark' : 'renews its sign-in'}`, async () => {
    const { s, original, open, redeem, offer, poll, beat } = await permission({ marked: !mark })
    assert.equal((await open()).status, 200)
    assert.equal((await redeem(original)).status, 200)
    await poll(mark ? { ...original, mark: MARK } : { ...original, expiresAt: new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString() }, { running: [offer.id] })
    assert.equal((await beat()).status, 200)
  })
}

test('A missing local sign-in leaves the offer queued with a way to sign in', async () => {
  const { s, original, poll, id } = await firstOffer('claude')
  s.machines.signIns = async () => []
  s.platform.clock.advance(20_000)
  assert.deepEqual((await poll(original)).map(run => run.id), [])
  const queued = await s.run(id)
  assert.equal(queued.state, 'queued')
  assert.equal(/signed out.*account login claude/.test(queued.queuedReason ?? ''), true)
  await s.settled()
  assert.equal(/Sign in|signed out/.test((await s.run(id)).queuedReason ?? ''), true)
})
