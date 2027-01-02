import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentStep, Block, FactorySuggestion, PullRequest, Requirement, SpecProposal, WorkCheck, WorkDelivery, WorkReview } from '../../../../shared/index.ts'
import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import { inThisOrder, untilWaiting } from '../../platform/testing/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { RunSpec } from '../machines/index.ts'
import type { Builder } from './actor.ts'
import type { FactoryHandle } from './index.ts'
import { markOf } from './revisions.ts'
import { afterTheCommit } from './testing/afterTheCommit.ts'
import { setupAgent } from './testing/agent.ts'
import { CRITERIA } from './testing/bench.ts'
import { branchOf, evidence, HEAD } from './testing/builds.ts'
import { connect, ENDED, LOCKS, NOT_ALLOWED } from './testing/caller.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'
import { withHandle } from './testing/handle.ts'
import { setupPresses } from './testing/presses.ts'
import { factoryMember, giveDeskTo, jobsOf, removeDesk, somebodyElse } from './testing/twoPeople.ts'

const MISSING = { status: 404, code: 'not_found', message: 'Nothing is here.' }
const LATER = '2025-12-11T08:00:00.000Z'
const VERDICTS: WorkReview['criteria'] = [{ id: 'c1', verdict: 'met' }]
const stepBy = (by: string, id = 'one'): AgentStep => ({ by, agent: { id, name: 'Claude Code' } })

type Options = Parameters<typeof setupDeliveries>[0]

async function reviewing(t: TestContext, options?: Options, opensOwn?: () => Promise<boolean>) {
  const s = await withHandle(t, () => setupDeliveries(options), opensOwn)
  const home = s.person.accountId
  const link = await connect(s.platform, home)
  let asked = 0
  const next = () => `ask-${++asked}`
  const { reviews } = s.handle
  const accept = (actor: Builder, after: string | null, requestId = next(), attempt = s.attemptId) => s.settle(reviews.accept(actor, attempt, { requestId, after, note: 'One more thing', changesShown: true, acceptUnproved: true, criteria: VERDICTS }))
  const change = (actor: Builder, after: string | null, requestId = next(), attempt = s.attemptId) => s.settle(reviews.requestChanges(actor, attempt, { requestId, after, changesShown: true, note: 'One more thing' }))
  const send = (actor: Builder, requestId = next()) => s.settle(reviews.deliver(actor, s.attemptId, { requestId }))
  const look = (actor: Builder, delivery: string, requestId = next()) => s.settle(reviews.checkPullRequest(actor, delivery, { requestId }))
  const all = async <T>(collection: string) => (await s.records.snapshot(home)).records.filter(one => one.collection === collection && !one.deleted).map(one => one.data as unknown as T)
  const runOf = async (id: string) => s.runs.get(home, id as RunId)
  const report = async (more: Partial<PullRequest> = {}) => s.desk.report(await s.claimed(), [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest(more) }])
  return { ...s, ...link, home, agent: link.agentOf(), next, reviews, accept, change, send, look, all, runOf, report }
}

type Bench = Awaited<ReturnType<typeof reviewing>>

test('an agent asks for changes, accepts and delivers by calls from code, and each step keeps the agent and the person', async t => {
  const s = await reviewing(t, { decision: 'changes_requested' })
  const asked = await s.change(s.agent, 'review-1')
  assert.deepEqual([asked.decision, asked.by, asked.agent, asked.n], ['changes_requested', s.home, stepBy(s.home).agent, 2])
  const accepted = await s.accept(s.agent, asked.id)
  assert.deepEqual(await s.saved('workReviews', accepted.id), { ...accepted })
  assert.deepEqual([accepted.decision, accepted.by, accepted.agent], ['accepted', s.home, stepBy(s.home).agent])

  const first = await s.send(s.agent)
  assert.deepEqual([first.state, first.startedBy, (await s.order()).stage], ['queued', stepBy(s.home), 'delivering'])
  assert.equal(await s.desk.report(await s.claimed(), [{ seq: 1, type: 'failed', error: 'gh is signed out of GitHub on this computer.', reason: 'gh_signed_out' }]), 200)
  assert.deepEqual([(await s.delivery())?.reason, (await s.delivery())?.startedBy, (await s.order()).stage], ['gh_signed_out', stepBy(s.home), 'delivery_failed'])

  const second = await s.send(s.agent)
  assert.deepEqual([second.n, second.head, second.branch], [2, HEAD, branchOf(1)])
  const [, job] = await jobsOf(s, 'deliver')
  assert.equal(job?.person, s.home)
  const run = await s.claimed()
  for (const word of ['Claude Code', s.home, 'One more thing']) assert.ok(!JSON.stringify(run.work).includes(word), word)
  assert.equal(await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest() }]), 200)
  assert.deepEqual([(await s.delivery())?.state, (await s.order()).stage], ['delivered', 'delivered'])

  const { run: looking } = await s.look(s.agent, second.id)
  const look = await s.claimed()
  assert.deepEqual([look.id, look.work?.action === 'deliver' && look.work.pullRequest], [looking, 7])
  assert.equal(await s.desk.report(look, [{ seq: 1, type: 'done', text: '', pullRequest: pullRequest({ state: 'merged', seenAt: LATER }) }]), 200)
  assert.deepEqual([(await s.delivery())?.pullRequest?.state, (await s.delivery())?.startedBy], ['merged', stepBy(s.home)])
})

test('a review and a delivery on the page have the fields they had before', async t => {
  const s = await reviewing(t)
  const { review } = (await s.call<{ review: WorkReview }>(s.person, 'POST', `/factory/attempts/${s.attemptId}/review`, { requestId: 'page', after: 'review-1', decision: 'accepted', changesShown: true, acceptUnproved: true, agent: { id: 'forged', name: 'Forged' } })).body
  assert.deepEqual([review.by, 'agent' in review], [s.home, false])
  const { delivery } = (await s.call<{ delivery: WorkDelivery }>(s.person, 'POST', `/factory/attempts/${s.attemptId}/deliver`, { requestId: 'page', startedBy: stepBy('forged') })).body
  assert.deepEqual(['startedBy' in delivery, 'startedBy' in (await s.delivery() ?? {})], [false, false])
})

test('accepting, asking for changes and delivering are actions of their own, and none of them merges', async t => {
  const s = await reviewing(t)
  assert.deepEqual(Object.keys(s.reviews), ['accept', 'requestChanges', 'acceptProposal', 'dismissProposal', 'keepLesson', 'dismissLesson', 'deliver', 'checkPullRequest'] satisfies (keyof FactoryHandle['reviews'])[])
  assert.deepEqual(Object.keys(s.handle.suggest), ['accept', 'reject', 'undo', 'one', 'text', 'record', 'takeBack'] satisfies (keyof FactoryHandle['suggest'])[])
  const input = { requestId: 'one', after: 'review-1', changesShown: true, acceptUnproved: true, note: 'Again', decision: 'accepted' }
  assert.equal((await s.reviews.requestChanges(s.agent, s.attemptId, input)).decision, 'changes_requested')
  assert.equal((await s.order()).acceptedAttempt, null)
})

type Refused = [name: string, code: string, options: Options, ready: (s: Bench) => Promise<unknown>, path: (s: Bench) => string, body: object, act: (s: Bench, actor: Builder, requestId: string) => Promise<unknown>]

const reviewPath = (s: Bench) => `/factory/attempts/${s.attemptId}/review`
const deliverPath = (s: Bench) => `/factory/attempts/${s.attemptId}/deliver`
const nothing = async () => {}
const accepting = (more: object = {}): Pick<{ body: object; act: Refused[6] }, 'body' | 'act'> => {
  const input = { after: 'review-1', changesShown: true, acceptUnproved: true, ...more }
  return { body: { ...input, decision: 'accepted' }, act: (s, actor, requestId) => s.reviews.accept(actor, s.attemptId, { requestId, ...input }) }
}
const asking = (more: object = {}): ReturnType<typeof accepting> => {
  const input = { after: 'review-1', changesShown: true, note: 'Again', ...more }
  return { body: { ...input, decision: 'changes_requested' }, act: (s, actor, requestId) => s.reviews.requestChanges(actor, s.attemptId, { requestId, ...input }) }
}
const review = (name: string, code: string, { body, act }: ReturnType<typeof accepting>, ready: Refused[3] = nothing, options: Options = {}): Refused => [name, code, options, ready, reviewPath, body, act]
const delivering = (name: string, code: string, ready: Refused[3] = nothing, options: Options = {}): Refused => [name, code, options, ready, deliverPath, {}, (s, actor, requestId) => s.reviews.deliver(actor, s.attemptId, { requestId })]
const looking = (name: string, code: string, ready: Refused[3], id: (s: Bench) => Promise<string> | string): Refused => {
  let found = ''
  return [name, code, {}, async s => {
    await ready(s)
    found = await id(s)
  }, () => `/factory/deliveries/${found}/refresh`, {}, (s, actor, requestId) => s.reviews.checkPullRequest(actor, found, { requestId })]
}

const delivered = async (s: Bench) => {
  await s.send(s.page)
  await s.report()
}
const closed = async (s: Bench) => {
  await delivered(s)
  await s.look(s.page, (await s.order()).latestDelivery ?? '')
  await s.report({ state: 'closed', seenAt: LATER })
}
const cancel = (s: Bench) => s.handle.plan.moveWorkOrder(s.page, s.id, 'cancel', { requestId: 'cancel' })
const off = (s: Bench) => s.turn(s.person, false)
const other = async (s: Bench) => giveDeskTo(s, somebodyElse())
const latest = async (s: Bench) => (await s.order()).latestDelivery ?? ''
const ELSEWHERE = { kind: 'requirement' as const, of: 'req-other', title: 'Another', body: [], criteria: [], why: 'Because.' }

const REFUSED: Refused[] = [
  review('a review of a page that is behind', 'review_changed', accepting({ after: null })),
  review('checks that ran again', 'checks_changed', accepting({ checkedAt: LATER })),
  review('a criterion of something else', 'criterion_not_found', accepting({ criteria: [{ id: 'c9', verdict: 'met' }] })),
  review('nothing asked for', 'change_required', asking({ note: '' })),
  review('a proposal for something the attempt did not use', 'spec_not_used', asking({ change: ELSEWHERE })),
  review('a review while the delivery runs', 'work_order_delivering', asking(), s => s.send(s.page)),
  review('accepting again after the delivery', 'work_order_delivered', accepting(), delivered),
  review('a review of canceled work', 'work_order_canceled', accepting(), cancel),
  review('a review with the Factory off', 'factory_off', accepting(), off),
  review('a review of an attempt with a newer one', 'attempt_superseded', accepting(), async s => assert.equal((await s.press('again')).status, 200), { decision: 'changes_requested' }),
  delivering('a delivery of work nobody accepted', 'not_accepted', nothing, { decision: 'changes_requested' }),
  delivering('a delivery of nothing', 'no_changes', nothing, { built: { head: 'a'.repeat(40) } }),
  delivering('a delivery of what looks like a key', 'not_accepted_redacted', nothing, { built: { redacted: true } }),
  delivering('a delivery after the pull request was closed', 'pull_request_closed', closed),
  delivering('a delivery of canceled work', 'not_deliverable', cancel),
  delivering('a delivery with the computer removed', 'machine_revoked', removeDesk),
  delivering('a delivery on somebody else’s computer', 'machine_revoked', other),
  delivering('a delivery with the Factory off', 'factory_off', off),
  looking('a look at a delivery that is not there', 'not_found', nothing, () => 'dlv_none'),
  looking('a look before there is a pull request', 'not_delivered', s => s.send(s.page), latest),
  looking('a look with the computer removed', 'machine_revoked', async s => {
    await delivered(s)
    await removeDesk(s)
  }, latest),
  looking('a look with the Factory off', 'factory_off', async s => {
    await delivered(s)
    await off(s)
  }, latest),
]

for (const [name, code, options, ready, path, body, act] of REFUSED) {
  test(`${name} is refused to an agent with the reason and the sentence of the page, and nothing is written`, async t => {
    const s = await reviewing(t, options)
    await ready(s)
    const before = await s.records.snapshot(s.home)
    const { status, body: answer } = await s.call<{ error?: { code: string; message: string } }>(s.person, 'POST', path(s), { requestId: 'page', ...body })
    assert.equal(answer.error?.code, code)
    assert.ok(answer.error?.message)
    await assert.rejects(act(s, s.agent, 'agent'), { status, code, message: answer.error.message })
    assert.deepEqual(await s.records.snapshot(s.home), before)
    assert.deepEqual(s.told, [])
  })
}

test('an agent delivers only from a computer of its own person, and the job is that person’s', async t => {
  const s = await reviewing(t)
  const colleague = await factoryMember(s)
  const theirs = s.agentOf('one', colleague)
  await assert.rejects(s.send(theirs), { status: 409, code: 'machine_revoked' })
  assert.deepEqual([(await s.order()).stage, (await jobsOf(s, 'deliver')).length], ['accepted', 0])
  await giveDeskTo(s, colleague)
  await assert.rejects(s.send(s.agent), { status: 409, code: 'machine_revoked' })
  assert.deepEqual((await s.send(theirs)).startedBy, stepBy(colleague))
  assert.deepEqual((await jobsOf(s, 'deliver')).map(job => job.person), [colleague])
})

type Act = (s: Bench, actor: Builder, requestId: string) => Promise<unknown>

const ACTS: Record<string, [options: Options, act: Act]> = {
  accept: [{}, (s, actor, requestId) => s.accept(actor, 'review-1', requestId)],
  requestChanges: [{}, (s, actor, requestId) => s.change(actor, 'review-1', requestId)],
  deliver: [{}, (s, actor, requestId) => s.send(actor, requestId)],
  checkPullRequest: [{}, async (s, actor, requestId) => s.look(actor, (await s.all<WorkDelivery>('workDeliveries'))[0]?.id ?? '', requestId)],
}
const readyFor = async (s: Bench, name: string) => {
  if (name === 'checkPullRequest') await delivered(s)
}

for (const [name, [options, act]] of Object.entries(ACTS)) {
  test(`${name} takes the connection, then the Factory, then the workspace`, async t => {
    for (const [first, ...rest] of [['connection', 'factory', 'workspace'], ['factory', 'workspace']] as const) {
      const s = await reviewing(t, options)
      await readyFor(s, name)
      let acting: Promise<unknown> | undefined
      const holding = s.platform.db.tx(async tx => {
        await LOCKS[first](tx, s.home)
        acting = act(s, s.agent, `${first}-first`)
        acting.catch(() => {})
        await untilWaiting(s.platform, 1)
        for (const lock of rest) await LOCKS[lock](tx, s.home)
      })
      const [held] = await Promise.allSettled([holding])
      const [acted] = await Promise.allSettled([acting])
      assert.deepEqual([held?.status, acted?.status], ['fulfilled', 'fulfilled'], `${first} first: ${JSON.stringify([held, acted])}`)
      t.mock.restoreAll()
    }
  })

  test(`${name} hears that the connection ended, also for an answer that was kept, and a stranger hears that nothing is here`, async t => {
    const s = await reviewing(t, options)
    await readyFor(s, name)
    await act(s, s.agent, 'kept')
    const members = membersFor(s.platform.db, s.home)
    assert.equal((await s.request('/api/auth/workspace', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ name: 'Kestrel', slug: 'kestrel' }) })).status, 201)
    const before = await s.records.snapshot(s.home)
    await members.setRole(s.home, 'Guest')
    for (const requestId of ['kept', 'new']) await assert.rejects(act(s, s.agent, requestId), MISSING, requestId)
    await s.end()
    for (const requestId of ['kept', 'new']) await assert.rejects(act(s, s.agent, requestId), ENDED, requestId)
    assert.deepEqual((await s.records.snapshot(s.home)).records.filter(one => one.collection.startsWith('work')), before.records.filter(one => one.collection.startsWith('work')))
  })

  test(`${name} tells its caller which work order it changed, and the same again for the same request`, async t => {
    const s = await reviewing(t, options)
    await readyFor(s, name)
    const rev = async () => (await s.record(s.person, 'workOrders', s.id))?.rev
    const before = await rev()
    const [first, again] = [await act(s, s.agent, 'same'), await act(s, s.agent, 'same')]
    assert.deepEqual(again, first)
    const after = await rev()
    assert.equal(after === before, name === 'accept' || name === 'checkPullRequest')
    const changed = [{ kind: 'work_order', id: s.id, before, after }]
    assert.deepEqual(s.told, [changed, changed])
  })

  test(`${name} names its records to the connection, and says nothing about an order that the connection may not build`, async t => {
    const s = await reviewing(t, options)
    await readyFor(s, name)
    s.barred.add(s.id)
    const before = await s.records.snapshot(s.home)
    await assert.rejects(act(s, s.agent, 'barred'), NOT_ALLOWED)
    assert.deepEqual(await s.records.snapshot(s.home), before)
    const about = { workAttempts: [s.attemptId], workOrders: [s.id] }
    assert.deepEqual(s.abouts, [name === 'checkPullRequest' ? { workDeliveries: [await latest(s)], ...about } : about])
    if (name !== 'checkPullRequest') {
      await cancel(s)
      await assert.rejects(act(s, s.agent, 'canceled'), NOT_ALLOWED)
    }
  })
}

test('a refusal of what was read before a delivery comes after the connection was asked about the order', async t => {
  const s = await reviewing(t, { decision: 'changes_requested' })
  s.barred.add(s.id)
  await assert.rejects(s.send(s.agent), NOT_ALLOWED)
  assert.deepEqual(s.abouts, [{ workAttempts: [s.attemptId], workOrders: [s.id] }])
})

test('a connection that ended learns nothing from what was read before the delivery', async t => {
  const s = await reviewing(t, { decision: 'changes_requested' })
  await assert.rejects(s.send(s.agent), { code: 'not_accepted' })
  await s.end()
  await assert.rejects(s.send(s.agent), ENDED)
})

const between = async (s: Bench, lock: keyof typeof LOCKS, change: (tx: Tx) => Promise<unknown>, act: () => Promise<unknown>) => {
  let acting: Promise<unknown> | undefined
  await s.platform.db.tx(async tx => {
    await LOCKS[lock](tx, s.home)
    acting = act()
    acting.catch(() => {})
    await untilWaiting(s.platform, 1)
    await change(tx)
  })
  return acting
}

test('a disconnect after the reading and before the writing leaves no delivery', async t => {
  const s = await reviewing(t)
  await assert.rejects(between(s, 'connection', tx => s.end(tx), () => s.send(s.agent)), ENDED)
  assert.deepEqual([(await s.order()).stage, await s.all('workDeliveries'), await jobsOf(s, 'deliver')], ['accepted', [], []])
})

for (const who of ['page', 'agent'] as const) {
  test(`a review that came between the reading and the writing of a delivery refuses it, for the ${who}`, async t => {
    const s = await reviewing(t)
    const actor = who === 'page' ? s.page : s.agent
    const later: WorkReview = { ...(await s.saved('workReviews', 'review-1')) as unknown as WorkReview, id: 'review-2', n: 2 }
    await assert.rejects(between(s, 'factory', tx => s.orders.record(tx, s.home, { review: later }), () => s.send(actor)), { status: 409, code: 'not_accepted' })
    assert.deepEqual([(await s.order()).acceptedAttempt, await jobsOf(s, 'deliver')], [s.attemptId, []])
  })

  test(`a pull request that GitHub closed or merged between the reading and the writing decides, for the ${who}`, async t => {
    for (const state of ['closed', 'merged'] as const) {
      const s = await reviewing(t)
      const actor = who === 'page' ? s.page : s.agent
      await delivered(s)
      const known = await s.delivery()
      assert.ok(known)
      const now = { ...known, pullRequest: pullRequest({ state, seenAt: LATER }) }
      const answer = between(s, 'factory', tx => s.orders.record(tx, s.home, { delivery: now }), () => s.send(actor))
      if (state === 'closed') await assert.rejects(answer, { status: 409, code: 'pull_request_closed' })
      else assert.deepEqual(((await answer) as WorkDelivery).pullRequest, now.pullRequest)
      assert.equal((await jobsOf(s, 'deliver')).length, 1)
      t.mock.restoreAll()
    }
  })
}

const holdFactory = (s: Bench) => (tx: Tx) => LOCKS.factory(tx, s.home)
const outcome = (work: Promise<unknown>) => work.then(() => 'done', (error: { code?: string }) => error.code)

test('two reviews at once, one on the page and one by an agent: the first counts and the second is told', async t => {
  for (const order of [['page', 'agent'], ['agent', 'page'], ['agent', 'second']] as const) {
    const s = await reviewing(t)
    const actors = { page: s.page, agent: s.agent, second: s.agentOf('two') }
    const [first, second] = order
    const ended = await inThisOrder(s.platform, holdFactory(s), [() => outcome(s.accept(actors[first], 'review-1', 'same')), () => outcome(s.change(actors[second], 'review-1', 'same'))])
    assert.deepEqual(ended, ['done', 'review_changed'], order.join())
    const reviews = await s.all<WorkReview>('workReviews')
    assert.deepEqual(reviews.map(one => one.n).toSorted(), [1, 2])
    assert.equal(reviews.find(one => one.n === 2)?.agent?.id, first === 'page' ? undefined : 'one')
    assert.equal((await s.order()).acceptedAttempt, s.attemptId)
    t.mock.restoreAll()
  }
})

test('the same request of an agent sent twice at once is one review, one delivery and one look', async t => {
  const s = await reviewing(t)
  const twice = (act: () => Promise<unknown>) => inThisOrder(s.platform, holdFactory(s), [act, act])
  const [one, two] = await twice(() => s.accept(s.agent, 'review-1', 'same'))
  assert.deepEqual([two, (await s.all('workReviews')).length], [one, 2])
  const [sent, again] = await twice(() => s.send(s.agent, 'same'))
  assert.deepEqual([again, (await s.all('workDeliveries')).length, (await jobsOf(s, 'deliver')).length], [sent, 1, 1])
  await s.report()
  const [looked, repeated] = await twice(() => s.look(s.agent, (sent as WorkDelivery).id, 'same'))
  assert.deepEqual([repeated, (await jobsOf(s, 'deliver')).length], [looked, 2])
})

test('the page and two agents deliver at once under one request id: one delivery and one job', async t => {
  const s = await reviewing(t)
  const sent = await inThisOrder(s.platform, holdFactory(s), [s.agent, s.page, s.agentOf('two')].map(actor => () => s.send(actor, 'same')))
  assert.equal(new Set(sent.map(one => (one as WorkDelivery).id)).size, 1)
  assert.deepEqual([(await s.all<WorkDelivery>('workDeliveries')).map(one => one.startedBy), (await jobsOf(s, 'deliver')).length], [[stepBy(s.home)], 1])
})

test('a look at the pull request by the page and by an agent under one request id are two looks', async t => {
  const s = await reviewing(t)
  await delivered(s)
  const id = await latest(s)
  const looks = []
  for (const actor of [s.page, s.agent, s.agentOf('two')]) {
    looks.push((await s.look(actor, id, 'same')).run)
    await s.report()
  }
  assert.equal(new Set(looks).size, 3)
  assert.equal((await s.look(s.agent, id, 'same')).run, looks[1])
})

test('a delivery that an agent asks for again gets its first answer, and is refused as on the page once a review came since', async t => {
  const s = await reviewing(t)
  const first = await s.send(s.agent, 'same')
  await s.desk.report(await s.claimed(), [{ seq: 1, type: 'failed', error: 'offline', reason: 'github_unreachable' }])
  assert.deepEqual(await s.send(s.agent, 'same'), first)
  await s.change(s.page, 'review-1')
  for (const requestId of ['same', 'new']) await assert.rejects(s.send(s.agent, requestId), { status: 409, code: 'not_accepted' }, requestId)
  assert.equal((await jobsOf(s, 'deliver')).length, 1)
})

const changing = { after: 'review-1', changesShown: true, note: 'One more thing' }
const taking = { after: 'review-1', changesShown: true, criteria: VERDICTS, acceptUnproved: true }

async function decideOnce(s: Bench, who: 'page' | 'agent', decide: (actor: Builder) => Promise<unknown>) {
  if (who === 'page') return void await decide(s.page)
  await afterTheCommit(s, () => decide(s.agent))
  assert.equal(s.looks.count, 1)
  await s.end()
  await s.platform.outbox.drain()
}

async function outOfReach(s: Bench): Promise<RunSpec> {
  const run = await s.claimed()
  await s.desk.report(run, [{ seq: 1, type: 'started' }])
  await s.lose()
  assert.equal((await s.runOf(run.id))?.lostWhile, 'running')
  return run
}

async function comesBack(s: Bench, run: RunSpec) {
  assert.equal((await s.runOf(run.id))?.lostWhile, 'stopping')
  const heard = await s.request(`/api/runner/runs/${run.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify({ leaseToken: run.leaseToken, events: [] }) })
  assert.deepEqual([heard.status, await heard.json()], [200, { stop: true }])
  await s.desk.report(run, [{ seq: 2, type: 'stopped' }])
  assert.equal((await s.runOf(run.id))?.state, 'stopped')
}

const WAITS: WorkCheck = { name: 'Tests', command: 'npm test', status: 'not_run', exitCode: null, durationMs: null, log: null, reason: 'It needs the internet.', online: true, waits: true }

for (const who of ['page', 'agent'] as const) {
  const how = who === 'page' ? 'before the page has its answer' : 'though the connection ends and every later write of the call fails'

  test(`a delivery nobody wants after a review by the ${who} ends as stopped, ${how}`, async t => {
    const s = await reviewing(t)
    await s.send(s.page)
    const run = await outOfReach(s)
    await decideOnce(s, who, actor => s.reviews.requestChanges(actor, s.attemptId, { requestId: 'decide', ...changing }))
    await comesBack(s, run)
    assert.equal((await s.order()).stage, 'changes_requested')
  })

  test(`a later build ends as stopped once the ${who} accepts the earlier attempt, ${how}`, async t => {
    const s = await reviewing(t, { decision: 'changes_requested' })
    assert.equal((await s.press('two')).status, 200)
    const run = await outOfReach(s)
    await decideOnce(s, who, actor => s.reviews.accept(actor, s.attemptId, { requestId: 'decide', ...taking }))
    await comesBack(s, run)
    assert.deepEqual([(await s.order()).stage, (await s.order()).acceptedAttempt], ['accepted', s.attemptId])
  })

  for (const decision of ['accept', 'requestChanges'] as const) for (const state of ['queued', 'running'] as const) {
    test(`checks that are ${state} end as stopped after the ${who} decides (${decision}), ${how}`, async t => {
      const s = await reviewing(t, { decision: 'changes_requested' })
      assert.equal((await s.press('two')).status, 200)
      const build = await s.claimed()
      assert.ok(build.work?.action === 'build')
      await s.desk.report(build, [{ seq: 1, type: 'done', text: 'Built.', evidence: evidence({ branch: build.work.branch ?? '', checks: [WAITS] }) }])
      const { attempt } = await s.settle(s.handle.builds.runChecks(s.page, `${s.id}:2`, { requestId: 'checks' }))
      const id = attempt.press?.run ?? ''
      const checks = state === 'running' ? await s.claimed() : null
      if (checks) await s.desk.report(checks, [{ seq: 1, type: 'started' }])
      assert.equal((await s.runOf(id))?.state, state)
      if (who === 'agent' && decision === 'accept') {
        await assert.rejects(s.reviews.accept(s.agent, `${s.id}:2`, { requestId: 'decide', ...taking, after: null, acceptUnproved: true }), { code: 'unproved' })
        assert.equal((await s.runOf(id))?.state, state)
        return
      }
      await decideOnce(s, who, actor => s.reviews[decision](actor, `${s.id}:2`, { requestId: 'decide', ...taking, after: null, note: 'Again' }))
      if (checks) {
        assert.equal((await s.runOf(id))?.stopRequested, true)
        await s.desk.report(checks, [{ seq: 2, type: 'stopped' }])
      }
      assert.equal((await s.runOf(id))?.state, 'stopped')
    })
  }
}

test('every action of an agent about a review, a delivery and a suggestion writes in one transaction', async t => {
  const s = await reviewing(t, { decision: 'changes_requested' })
  const inOne = async <T>(act: () => Promise<T>): Promise<T> => {
    const answers: T[] = []
    await afterTheCommit(s, async () => void answers.push(await act()))
    await s.platform.outbox.drain()
    return answers[0]!
  }
  const ask = (after: string, title: string) => inOne(() => s.reviews.requestChanges(s.agent, s.attemptId, { requestId: title, after, changesShown: true, lesson: title, change: { kind: 'requirement', of: s.requirement.id, title, body: NEW, criteria: CRITERIA, why: 'Nobody reads mail.' } }))
  const first = await ask('review-1', 'One')
  const second = await ask(first.id, 'Two')
  await inOne(() => s.reviews.dismissProposal(s.agent, first.proposal ?? '', { requestId: 'one' }))
  const mark = markOf(await s.saved('requirements', s.requirement.id) ?? {})
  await inOne(() => s.reviews.acceptProposal(s.agent, second.proposal ?? '', { requestId: 'one', mark }))
  await inOne(() => s.reviews.keepLesson(s.agent, first.guidance ?? '', { requestId: 'one' }))
  await inOne(() => s.reviews.dismissLesson(s.agent, second.guidance ?? '', { requestId: 'one' }))
  await inOne(() => s.reviews.accept(s.agent, s.attemptId, { requestId: 'one', ...taking, after: second.id }))
  const { id } = await inOne(() => s.reviews.deliver(s.agent, s.attemptId, { requestId: 'one' }))
  await s.report()
  const { run } = await inOne(() => s.reviews.checkPullRequest(s.agent, id, { requestId: 'one' }))
  assert.equal((await s.claimed()).id, run)
})

test('work an agent reviewed makes room in the line as on the page, and work it built counts until then', async t => {
  for (const decision of ['accept', 'requestChanges'] as const) {
    const s = await withHandle(t, () => setupPresses())
    const { agentOf } = await connect(s.platform, s.person.accountId)
    const [built, waiting] = [await s.add([s.id]), await s.add([s.id])]
    await s.limit(1)
    await s.pressAll([built, waiting])
    await s.see(await s.open(), 'merged')
    const [build] = await s.desk.claim()
    assert.ok(build)
    assert.ok(build.work?.action === 'build')
    const patch = await s.desk.upload(build, 'change.patch', '+one\n')
    await s.desk.report(build, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ patch, branch: build.work.branch ?? '' }) }])
    assert.deepEqual([await s.stage(built), await s.why(waiting)], ['review', { kind: 'reviews', count: 1 }])
    await s.settle(s.handle.reviews[decision](agentOf(), `${built}:1`, { requestId: 'decide', after: null, changesShown: true, criteria: VERDICTS, note: 'Again' }))
    assert.equal(await s.stage(waiting), 'queued', decision)
    t.mock.restoreAll()
  }
})

const NEW: Block[] = [{ id: 'n1', type: 'p', text: 'Call the customer on Monday.' }]

test('a text proposed in a review names the agent that wrote it, and the revision names who accepted it', async t => {
  const cases = [['agent', 'page'], ['agent', 'agent'], ['page', 'agent'], ['page', 'page']] as const
  for (const [writer, decider] of cases) {
    const s = await reviewing(t, { decision: 'changes_requested' })
    const actors = { page: s.page, agent: s.agent }
    const written = await s.reviews.requestChanges(actors[writer], s.attemptId, { requestId: 'write', after: 'review-1', changesShown: true, change: { kind: 'requirement', of: s.requirement.id, title: 'Call customers', body: NEW, criteria: CRITERIA, why: 'Nobody reads mail.' } })
    const mark = markOf(await s.saved('requirements', s.requirement.id) ?? {})
    const proposal = await s.reviews.acceptProposal(actors[decider], written.proposal ?? '', { requestId: 'accept', mark })
    assert.deepEqual([proposal.state, proposal.revision], ['accepted', 2])
    const text = await s.saved('requirements', s.requirement.id) as unknown as Requirement
    assert.deepEqual([text.title, text.textBy], ['Call customers', writer === 'agent' ? stepBy(s.home) : undefined], `${writer} then ${decider}`)
    const revision = await s.saved('factoryRevisions', `${s.requirement.id}:2`)
    assert.deepEqual([revision?.['by'], revision?.['agent']], [s.home, decider === 'agent' ? stepBy(s.home).agent : undefined])
    t.mock.restoreAll()
  }
})

test('an agent decides about a proposal and a lesson once, with the refusals of the page', async t => {
  const s = await reviewing(t, { decision: 'changes_requested' })
  const propose = async (after: string, title: string) => s.reviews.requestChanges(s.agent, s.attemptId, { requestId: s.next(), after, changesShown: true, lesson: 'Ask first.', change: { kind: 'requirement', of: s.requirement.id, title, body: NEW, criteria: CRITERIA, why: 'Nobody reads mail.' } })
  const first = await propose('review-1', 'One')
  const second = await propose(first.id, 'Two')
  const proposalOf = async (id: string | null) => await s.saved('specProposals', id ?? '') as unknown as SpecProposal
  await assert.rejects(s.reviews.acceptProposal(s.agent, first.proposal ?? '', { requestId: 'old', mark: 'old' }), { status: 409, code: 'spec_changed' })
  assert.equal((await s.reviews.dismissProposal(s.agent, first.proposal ?? '', { requestId: 'no' })).state, 'dismissed')
  await assert.rejects(s.reviews.acceptProposal(s.agent, first.proposal ?? '', { requestId: 'late', mark: 'any' }), { status: 409, code: 'already_decided' })
  assert.deepEqual([(await proposalOf(first.proposal)).state, (await proposalOf(second.proposal)).state], ['dismissed', 'proposed'])
  const lesson = second.guidance ?? ''
  const place = { workOrders: [s.id] }
  assert.deepEqual(s.abouts.slice(2), [
    { specProposals: [first.proposal], ...place, requirements: [s.requirement.id] }, { specProposals: [first.proposal], ...place }, { specProposals: [first.proposal], ...place, requirements: [s.requirement.id] },
  ])
  assert.equal((await s.reviews.keepLesson(s.agent, lesson, { requestId: 'keep' })).state, 'kept')
  assert.equal((await s.reviews.dismissLesson(s.agent, lesson, { requestId: 'keep' })).state, 'dismissed')
  assert.equal((await s.reviews.keepLesson(s.agent, lesson, { requestId: 'keep' })).state, 'kept')
  assert.equal((await s.saved('guidanceNotes', lesson))?.['state'], 'dismissed')
  assert.deepEqual(s.abouts.at(-1), { guidanceNotes: [lesson], ...place })
  await s.end()
  await assert.rejects(s.reviews.keepLesson(s.agent, lesson, { requestId: 'keep' }), ENDED)
})

test('an id that cannot be a record is refused by each action itself', async t => {
  const s = await reviewing(t)
  for (const id of ['a\0b', '', ' x', 'x'.repeat(129)]) {
    const asks = [
      s.reviews.accept(s.agent, id, { requestId: 'a', after: null, changesShown: true }), s.reviews.requestChanges(s.agent, id, { requestId: 'a', after: null, changesShown: true }), s.reviews.deliver(s.agent, id, { requestId: 'a' }), s.reviews.checkPullRequest(s.agent, id, { requestId: 'a' }),
      s.reviews.acceptProposal(s.agent, id, { requestId: 'a', mark: 'm' }), s.reviews.dismissProposal(s.agent, id, { requestId: 'a' }), s.reviews.keepLesson(s.agent, id, { requestId: 'a' }), s.reviews.dismissLesson(s.agent, id, { requestId: 'a' }),
    ]
    for (const ask of await Promise.allSettled(asks)) assert.deepEqual([ask.status, ask.status === 'rejected' && (ask.reason as { code?: string }).code], ['rejected', 'not_found'])
  }
})

async function suggesting(t: TestContext) {
  const s = await withHandle(t, setupAgent)
  const home: AccountId = s.person.accountId
  const link = await connect(s.platform, home)
  const at = s.platform.clock.now().toISOString()
  const suggest = async (id: string, before: string, after: string, writer = 'writer') => {
    const data: FactorySuggestion = {
      id, project: 'portal', session: null, run: null, from: stepBy(home, writer), kind: 'requirement', of: s.requirementId, why: 'It was unclear.', state: 'open', record: null, made: null, at, updatedAt: at, decidedAt: null,
      changes: [{ id: `${id}-title`, state: 'open', decidedAt: null, part: 'title', before, after }],
    }
    const [kept] = await s.records.mutate<string>(home, 'server:factory', [{ mutationId: `factory:${id}`, collection: 'factorySuggestions', id, op: 'put', data: { ...data } }])
    assert.equal(kept?.status, 'applied')
  }
  const stateOf = async (id: string) => (await s.suggestions()).find(one => one.id === id)?.state
  return { ...s, ...link, home, suggest, stateOf, actions: s.handle.suggest }
}

test('two connections and the page decide about suggestions under one request id, and each decision can be undone', async t => {
  const s = await suggesting(t)
  const { title } = await s.readRequirement()
  await s.suggest('one', title, 'Second title')
  await s.suggest('two', 'Second title', 'Third title')
  await s.suggest('three', 'Third title', 'Fourth title', 'other')
  await afterTheCommit(s, () => s.actions.accept(s.agentOf(), { requestId: 'same', items: [{ suggestion: 'one' }] }))
  const accepted = await s.actions.accept(s.agentOf(), { requestId: 'same', items: [{ suggestion: 'one' }] })
  assert.deepEqual(await s.actions.accept(s.agentOf(), { requestId: 'same', items: [{ suggestion: 'one' }] }), accepted)
  const rejected = await s.actions.reject(s.agentOf('two'), { requestId: 'same', items: [{ suggestion: 'three' }] })
  const page = await s.actions.accept(s.page, { requestId: 'same', items: [{ suggestion: 'two' }] })
  assert.deepEqual([accepted, rejected, page].map(([one]) => one?.outcome), ['accepted', 'rejected', 'accepted'])
  assert.deepEqual([page[0]?.decision, new Set([accepted, rejected, page].map(([one]) => one?.decision)).size], ['same', 3])
  assert.deepEqual([(await s.readRequirement()).title, await s.stateOf('one'), await s.stateOf('two'), await s.stateOf('three')], ['Third title', 'accepted', 'accepted', 'rejected'])
  assert.deepEqual(s.abouts.at(-1), { factorySuggestions: ['three'], requirements: [s.requirementId], projects: ['portal'] })
  await s.actions.undo(s.agentOf('two'), { requestId: 'undo', decision: rejected[0]?.decision ?? '' })
  assert.deepEqual(s.abouts.at(-1), { factorySuggestions: ['three'], requirements: [s.requirementId], projects: ['portal'] })
  await afterTheCommit(s, () => s.actions.undo(s.agentOf(), { requestId: 'undo', decision: 'same' }))
  assert.deepEqual([(await s.readRequirement()).title, await s.stateOf('two'), await s.stateOf('three')], ['Second title', 'open', 'open'])
  const { versions } = (await s.call<{ versions: { reason: string; by: string; agent?: object; acceptedBy?: string }[] }>(s.person, 'GET', `/factory/versions/${s.requirementId}`)).body
  assert.deepEqual([versions[0]?.reason, versions[0]?.by, versions[0]?.agent], ['undo', s.home, stepBy(s.home).agent])
  assert.deepEqual(versions.filter(one => one.reason === 'suggestion').map(one => [one.agent, one.acceptedBy]), [[{ id: 'writer', name: 'Claude Code' }, s.home], [{ id: 'writer', name: 'Claude Code' }, s.home]])
})

test('a decision about a suggestion is refused after a disconnect, with the Factory off and with the words of the page', async t => {
  const s = await suggesting(t)
  await s.suggest('one', 'Another title', 'Second title')
  const ask = { requestId: 'agent', items: [{ suggestion: 'one' }, { suggestion: 'gone' }] }
  const page = (await s.decide('accept', ask.items, 'page')).body.results.map(({ outcome: said, message }) => [said, message])
  assert.deepEqual(page.map(([said]) => said), ['stale', 'blocked'])
  assert.deepEqual((await s.actions.accept(s.agentOf(), ask)).map(({ outcome: said, message }) => [said, message]), page)
  await assert.rejects(s.actions.undo(s.agentOf(), { requestId: 'undo', decision: 'none' }), MISSING)
  assert.deepEqual(s.abouts, [{ factorySuggestions: ['one', 'gone'], requirements: [s.requirementId], projects: ['portal'] }, { factorySuggestions: ['none'], projects: [] }])
  await s.turn(s.person, false)
  await assert.rejects(s.actions.reject(s.agentOf(), { ...ask, requestId: 'off' }), { status: 403, code: 'factory_off' })
  await s.end()
  await assert.rejects(s.actions.accept(s.agentOf(), ask), ENDED)
  assert.equal(await s.stateOf('one'), 'open')
})

test('only the person may accept an unproved change and publish a change flagged as a possible key', async t => {
  const s = await reviewing(t, { built: { redacted: true } })
  await assert.rejects(s.accept(s.agent, 'review-1'), { code: 'unproved' })
  const accepted = await s.accept(s.page, 'review-1')
  assert.ok(accepted.unproved.some(gap => gap.kind === 'redacted'))
  await assert.rejects(s.send(s.agent), { code: 'redacted' })
  assert.deepEqual(await jobsOf(s, 'deliver'), [])
  assert.equal((await s.send(s.page)).state, 'queued')
})

for (const who of ['member','agent'] as const) test('proposal records the source for ' + who, async t => {
  const s = await reviewing(t, { decision: 'changes_requested' })
  const written = await s.reviews.requestChanges(who === 'agent' ? s.agent : s.page, s.attemptId, { requestId: 'write', after: 'review-1', changesShown: true, change: { kind: 'requirement', of: s.requirement.id, title: 'Call customers', body: NEW, criteria: CRITERIA, why: 'Nobody reads mail.' } })
  const person = who === 'member' ? await factoryMember(s) : s.home
  const mark = markOf(await s.saved('requirements', s.requirement.id) ?? {})
  const proposal = await s.reviews.acceptProposal({ workspace: s.home, person }, written.proposal!, { requestId: 'accept', mark })
  assert.equal(proposal.state, 'accepted')
  const revision = await s.saved('factoryRevisions', s.requirement.id + ':2')
  if (who === 'member') assert.equal(revision?.['by'] === person, true)
  else assert.deepEqual([(await s.saved('requirements', s.requirement.id))?.['outside'], revision?.['outside']], [true,true])
})
