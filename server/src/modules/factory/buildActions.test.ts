import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, ToolRefused, type RunId, type Tx } from '../../platform/index.ts'
import { inThisOrder, untilWaiting } from '../../platform/testing/index.ts'
import type { BuildPlace } from './actor.ts'
import { afterTheCommit } from './testing/afterTheCommit.ts'
import { setupConnection } from './testing/connection.ts'
import { REPO } from './testing/builds.ts'
import { orderIn } from './testing/presses.ts'

type Bench = Awaited<ReturnType<typeof setupConnection>>

const LOCKS = {
  connection: (tx: Tx) => tx.query('select open from connection for update'),
  factory: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [id]),
  workspace: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [id]),
}

const STEP = { agent: { id: 'one', name: 'Claude Code' } }
const pageStart = (s: Bench, id: string, requestId: string) => s.call<{ attempt: { id: string } }>(s.person, 'POST', `/factory/work-orders/${id}/attempts`, { requestId, pick: s.pick })
const kept = async (s: Bench) => Number((await s.platform.db.query<{ n: string }>('select count(*) as n from factory_requests')).rows[0]?.n)

for (const first of ['page', 'code'] as const) {
  test(`the page and a call from code start the same order at the same moment, the ${first} first: one attempt`, async t => {
    const s = await setupConnection(t)
    const id = await s.add()
    const jobs = { page: () => pageStart(s, id, 'same'), code: () => s.builds.start(s.agent, id, { requestId: 'same', pick: s.pick }).then(() => 'started', (error: { status: number; code: string }) => [error.status, error.code]) }
    const order = first === 'page' ? ['page', 'code'] as const : ['code', 'page'] as const
    const answers = await inThisOrder(s.platform, tx => LOCKS.factory(tx, s.accountId), order.map(name => jobs[name]))
    const [page, code] = first === 'page' ? answers : answers.toReversed()
    const { status } = page as Awaited<ReturnType<typeof pageStart>>
    assert.deepEqual([status, code], first === 'page' ? [200, [409, 'work_order_building']] : [409, 'started'])
    assert.equal((await s.orderOf(id)).data.attempts, 1)
    assert.deepEqual((await s.desk.claim()).map(orderIn), [id])
    assert.deepEqual((await s.attemptOf(id))?.startedBy, first === 'code' ? { by: s.accountId, ...STEP } : undefined)
  })
}

test('the same request gives the same attempt and says that it is not new, one after the other and side by side', async t => {
  const s = await setupConnection(t)
  for (const by of [s.agent, s.page]) {
    const [one, two] = [await s.add(), await s.add()]
    const ask = (id: string, requestId: string) => s.builds.start(by, id, { requestId, pick: s.pick })
    const first = await ask(one, 'after')
    const again = await ask(one, 'after')
    assert.deepEqual([first.isNew, again.isNew, again.attempt], [true, false, JSON.parse(JSON.stringify(first.attempt))])
    const both = await Promise.all([ask(two, 'beside'), ask(two, 'beside')])
    assert.deepEqual(both.map(answer => answer.isNew).toSorted(), [false, true])
    assert.equal(both[0].attempt.id, both[1].attempt.id)
    assert.equal((await s.orderOf(two)).data.attempts, 1)
  }
})

test('an ended connection never joins the page that asks with the same request id', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  await s.disconnect()
  const asks: Promise<unknown>[] = []
  await s.platform.db.tx(async tx => {
    await LOCKS.factory(tx, s.accountId)
    asks.push(pageStart(s, id, 'same'))
    await untilWaiting(s.platform, 1)
    for (const by of [s.agent, { ...s.page, mayBuild: s.agent.mayBuild, still: s.agent.still, agent: s.agent.agent }]) asks.push(s.builds.start(by, id, { requestId: 'same', pick: s.pick }))
    for (const ask of asks) ask.catch(() => {})
  })
  await assert.rejects(asks[1]!, { code: 'connection_ended' })
  await assert.rejects(asks[2]!, { code: 'connection_ended' })
  assert.equal((await asks[0] as { status: number }).status, 200)
})

test('checks that a connection asks for with the request id of the page are its own, and name the agent', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  await pageStart(s, id, 'build')
  const [build] = await s.desk.claim()
  await s.doneWith(build!, { checks: [{ name: 'Tests', command: 'npm test', status: 'not_run', exitCode: null, durationMs: null, log: null, online: true, waits: true }] })
  const { body } = await s.call<{ attempt: { press: { run: string; startedBy?: object } } }>(s.person, 'POST', `/factory/attempts/${id}:1/checks`, { requestId: 'same' })
  assert.equal(body.attempt.press.startedBy, undefined)
  await s.stop(body.attempt.press.run)
  const own = await s.builds.runChecks(s.agent, `${id}:1`, { requestId: 'same' })
  assert.notEqual(own.attempt.press?.run, body.attempt.press.run)
  assert.deepEqual((await s.attemptOf(id))?.press?.startedBy, { by: s.accountId, ...STEP })
  await s.bar(REPO)
  await assert.rejects(s.builds.runChecks(s.agent, `${id}:1`, { requestId: 'other' }), { code: 'not_in_scope' })
})

test('code gets each refusal of the page as its reason and its sentence', async t => {
  const s = await setupConnection(t)
  const [free, waits, canceled] = [await s.add(), await s.add([s.id]), await s.add()]
  await s.post(`/factory/work-orders/${canceled}/cancel`)
  const same = async (id: string, reason: string) => {
    const { status, body } = await pageStart(s, id, newId('req'))
    const { code, message } = (body as { error?: { code: string; message?: string } }).error!
    assert.equal(code, reason)
    await assert.rejects(s.builds.start(s.agent, id, { requestId: newId('req'), pick: s.pick }), { status, code, message })
  }
  await same(waits, 'work_order_waits')
  await same(canceled, 'work_order_canceled')
  await s.machines.setPaused(s.accountId, s.desk.machineId, true)
  await same(free, 'machine_paused')
  await s.machines.setPaused(s.accountId, s.desk.machineId, false)
  await s.limit(1)
  await s.review(1)
  const many = { project: 'portal', orders: [free], pick: s.pick }
  const { status, body } = await s.pressAll([free])
  const { code, message } = (body as { error?: { code: string; message?: string } }).error!
  assert.equal(code, 'reviews_waiting')
  await assert.rejects(s.builds.startMany(s.agent, { requestId: 'many', ...many }), { status, code, message })
  await s.turn(s.person, false)
  await same(free, 'factory_off')
})

test('the caller is asked inside the Factory lock about the repository that is really built, and its no leaves nothing behind', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  await s.bar('github.com/kestrel/other')
  const before = await kept(s)
  let ask: Promise<unknown> | undefined
  await s.platform.db.tx(async tx => {
    await LOCKS.factory(tx, s.accountId)
    ask = s.builds.start(s.agent, id, { requestId: 'one', pick: s.pick })
    ask.catch(() => {})
    await untilWaiting(s.platform, 1)
    assert.equal((await s.sync(s.person, { mutationId: 'elsewhere', collection: 'workOrders', id, op: 'patch', data: { repository: 'github.com/kestrel/other' } }))?.status, 'applied')
  })
  await assert.rejects(ask!)
  assert.equal((await s.orderOf(id)).data.attempts, 0)
  await s.sync(s.person, { mutationId: 'back', collection: 'workOrders', id, op: 'patch', data: { repository: REPO } })
  await s.bar(REPO)
  await assert.rejects(s.builds.start(s.agent, id, { requestId: 'two', pick: s.pick }), { code: 'not_in_scope' })
  const asked: object[] = []
  const chat = { ...s.page, mayBuild: async (tx: Tx, place: object) => {
    asked.push(place)
    assert.equal((await tx.query<{ free: boolean }>(`select pg_try_advisory_lock(hashtextextended('factory:' || $1, 0)) as free`, [s.accountId])).rows[0]?.free, true)
    await s.agentOf('one').mayBuild(tx, { order: id, project: 'portal', repository: REPO })
  } }
  await assert.rejects(s.builds.start(chat, id, { requestId: 'three', pick: s.pick }), { code: 'not_in_scope' })
  assert.deepEqual(asked, [{ order: id, project: 'portal', repository: REPO }])
  assert.deepEqual([(await s.orderOf(id)).data.attempts, await s.desk.claim(), await kept(s)], [0, [], before])
})

test('an order of a press whose repository the connection may not use is refused alone', async t => {
  const s = await setupConnection(t)
  const [barred, free, waits] = [await s.add(), await s.add(), await s.add([s.id])]
  await s.bar(barred)
  const answer = await s.builds.startMany(s.agent, { requestId: 'many', project: 'portal', orders: [barred, free, waits], pick: s.pick })
  assert.deepEqual([answer.press.started, answer.press.waiting, answer.press.refused.map(({ order, reason }) => [order, reason])], [[free], [waits], [[barred, 'not_in_scope']]])
  assert.deepEqual((await s.attemptOf(free))?.startedBy, { by: s.accountId, ...STEP })
})

test('an order that goes into the line is asked about too, and a no in words refuses that order only', async t => {
  const s = await setupConnection(t)
  const [barred, no, free, noInLine, waits] = [await s.add([s.id]), await s.add(), await s.add(), await s.add([s.id]), await s.add([s.id])]
  await s.bar(barred)
  const by = { ...s.agent, mayBuild: async (tx: Tx, place: BuildPlace) => {
    if (place.order === no || place.order === noInLine) throw new ToolRefused('This connection may not build that.')
    await s.agent.mayBuild(tx, place)
  } }
  const { press } = await s.builds.startMany(by, { requestId: 'many', project: 'portal', orders: [barred, no, free, noInLine, waits], pick: s.pick })
  const said = { reason: 'connection_not_allowed', text: 'This connection may not build that.' }
  assert.deepEqual([press.started, press.waiting, press.refused], [[free], [waits], [{ order: barred, reason: 'not_in_scope', text: 'For the agent only.' }, { order: no, ...said }, { order: noInLine, ...said }]])
  assert.deepEqual((await s.desk.claim()).map(orderIn), [free])
})

test('a try of the checks asks whether the connection may use that repository, and its no starts nothing', async t => {
  const s = await setupConnection(t)
  const asked: object[] = []
  const by = { ...s.agent, mayBuild: async (tx: Tx, place: BuildPlace) => {
    asked.push(place)
    await s.agent.mayBuild(tx, place)
  } }
  const ask = (requestId: string) => s.builds.tryChecks(by, { requestId, machine: s.desk.machineId, repository: REPO })
  await s.bar(REPO)
  await assert.rejects(ask('no'), { code: 'not_in_scope' })
  assert.deepEqual([asked, await s.desk.claim()], [[{ order: null, project: null, repository: REPO }], []])
  await s.bar('github.com/kestrel/other')
  const first = await ask('yes')
  assert.deepEqual([first.isNew, first.tried.state, (await ask('yes')).isNew], [true, 'running', false])
  assert.deepEqual((await s.desk.claim()).map(run => run.id), [first.tried.run])
})

test('a build that another person started is not there for a stop, and goes on', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  await s.builds.start(s.page, id, { requestId: 'go', pick: s.pick })
  const other = await s.someone('binh@example.com')
  await assert.rejects(s.builds.stop({ ...s.page, person: other.accountId }, `${id}:1`, { requestId: 'stop' }), { status: 404, code: 'not_found' })
  assert.deepEqual((await s.desk.claim()).map(orderIn), [id])
})

test('Go on with the same request id is done once', async t => {
  const limitHold = new Set([newId('acct')])
  const s = await setupConnection(t, { limitHold })
  limitHold.add(s.accountId)
  await s.call(s.person, 'PUT', `/machines/${s.desk.machineId}/at-once`, { atOnce: 1 })
  const orders = [await s.add(), await s.add()]
  assert.deepEqual((await s.pressAll(orders)).body.press.started, orders)
  const [run] = await s.desk.claim()
  await s.desk.report(run!, [{ seq: 1, type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: { window: 'five_hour' } }])
  const hold = (await s.attemptOf(orders.find(id => id !== orderIn(run!))!))?.hold
  assert.ok(hold)
  const goOn = () => s.builds.goOn(s.agent, hold.id, { requestId: 'go' })
  assert.deepEqual(await goOn(), { hold: hold.id, isNew: true })
  const { db } = s.platform
  await db.query('update factory_holds set ended_at = null where id = $1', [hold.id])
  assert.deepEqual(await goOn(), { hold: hold.id, isNew: false })
  assert.equal((await db.query('select 1 from factory_holds where ended_at is null')).rowCount, 1)
  await assert.rejects(s.builds.goOn(s.agent, 'hld_none', { requestId: 'none' }), { status: 404, code: 'not_found', message: 'Nothing is here.' })
})

test('one build is stopped and no other, also while a computer takes it and when the connection ends right after', async t => {
  const s = await setupConnection(t)
  const [one, other] = [await s.add(), await s.add()]
  await s.builds.startMany(s.agent, { requestId: 'many', project: 'portal', orders: [one, other], pick: s.pick })
  let looks = 0
  const by = { ...s.agent, still: async (tx: Tx) => (++looks > 1 ? s.disconnect().then(() => s.agent.still(tx)) : s.agent.still(tx)) }
  const [claimed, stopped] = await Promise.all([s.desk.claim(), s.builds.stop(by, `${one}:1`, { requestId: 'stop' })])
  assert.deepEqual([stopped, looks], [{ stopped: true, isNew: true }, 1])
  const taken = claimed.find(run => orderIn(run) === one)
  assert.equal((await s.runOf(one))?.state, taken ? 'stopping' : 'stopped')
  assert.equal((await s.runOf(other))?.stopRequested, false)
  assert.deepEqual(await s.builds.stop(s.agent, `${one}:1`, { requestId: 'stop' }), { stopped: true, isNew: false })
  await assert.rejects(s.builds.stop(s.agent, `${one}:9`, { requestId: 'none' }), { status: 404, code: 'not_found', message: 'Nothing is here.' })
})

test('a stop that breaks off in the middle stops nothing, and one that is answered has stopped the build', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  await s.builds.start(s.agent, id, { requestId: 'go', pick: s.pick })
  const stop = () => s.builds.stop(s.agent, `${id}:1`, { requestId: 'stop' })
  await assert.rejects(s.crashAt('insert into factory_requests', stop), /crash/)
  assert.equal((await s.runOf(id))?.state, 'queued')
  await stop()
  assert.equal((await s.runOf(id))?.state, 'stopped')
})

const waitingChecks = async (s: Bench, id: string): Promise<RunId> => {
  await pageStart(s, id, 'build')
  const [build] = await s.desk.claim()
  await s.doneWith(build!, { checks: [{ name: 'Tests', command: 'npm test', status: 'not_run', exitCode: null, durationMs: null, log: null, online: true, waits: true }] })
  const { attempt } = await s.builds.runChecks(s.agent, `${id}:1`, { requestId: 'checks' })
  await s.platform.outbox.drain()
  return attempt.press!.run as RunId
}

const ENDS = {
  'a cancel': (s: Bench, id: string, requestId: string) => s.handle.plan.moveWorkOrder(s.agent, id, 'cancel', { requestId }),
  'a stop': (s: Bench, id: string, requestId: string) => s.builds.stop(s.agent, `${id}:1`, { requestId }),
  'a stop of everything': (s: Bench, _id: string, requestId: string) => s.builds.stopAll(s.agent, 'portal', { requestId }),
}

for (const [name, end] of Object.entries(ENDS)) {
  test(`${name} by an agent is one change: a build in the queue is never claimed, and one at work ends as stopped`, async t => {
    const s = await setupConnection(t)
    const [works, waits] = [await s.add(), await s.add()]
    const start = (id: string) => s.builds.start(s.agent, id, { requestId: id, pick: s.pick })
    await start(works)
    const [spec] = await s.desk.claim()
    assert.equal(orderIn(spec!), works)
    await start(waits)
    await s.platform.outbox.drain()
    const polls: ReturnType<typeof s.desk.claim>[] = []
    const poll = () => void polls.push(s.desk.claim([spec!.id]))
    await afterTheCommit(s, () => end(s, waits, 'waits'), poll)
    if (name !== 'a stop of everything') await afterTheCommit(s, () => end(s, works, 'works'))
    poll()
    assert.deepEqual((await Promise.all(polls)).flat(), [])
    assert.deepEqual([(await s.runOf(waits))?.state, (await s.runOf(works))?.state], ['stopped', 'stopping'])
    await s.disconnect()
    assert.equal(await s.desk.report(spec!, [{ seq: 1, type: 'stopped' }]), 200)
    assert.deepEqual([(await s.attemptOf(waits))?.state, (await s.attemptOf(works))?.state], ['stopped', 'stopped'])
    assert.deepEqual(await s.desk.claim(), [])
  })
}

test('a cancel by an agent stops the checks that wait as work of its own, also when the connection ends right after', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  const run = await waitingChecks(s, id)
  await afterTheCommit(s, () => s.handle.plan.moveWorkOrder(s.agent, id, 'cancel', { requestId: 'cancel' }))
  assert.deepEqual([await s.stage(id), (await s.runs.get(s.accountId, run))?.state], ['canceled', 'queued'])
  await s.disconnect()
  await s.platform.outbox.drain()
  assert.equal((await s.runs.get(s.accountId, run))?.state, 'stopped')
})

test('a chat whose waiting order was deleted can still stop its builds', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const [works, waits] = [await s.add(), await s.add([s.id])]
  await s.builds.startMany({ ...s.page, askedBy }, { requestId: 'press', project: 'portal', orders: [works, waits], pick: s.pick })
  assert.equal((await s.records.mutate(s.accountId, 'server:factory', [{ mutationId: 'factory:gone', collection: 'workOrders', id: waits, op: 'delete' }]))[0]?.status, 'applied')
  const { stopped, removed } = await s.builds.stopChat({ ...s.page, askedBy }, 'chat', { requestId: 'stop' })
  assert.deepEqual([stopped, removed], [[`${works}:1`], [waits]])
  assert.deepEqual((await s.inTx(tx => s.builds.ofChat(tx, s.page, 'chat'))).waiting, [])
})

const LOST_ENDS = {
  ...ENDS,
  'a cancel on the page': (s: Bench, id: string, requestId: string) => s.handle.plan.moveWorkOrder(s.page, id, 'cancel', { requestId }),
  'a stop of a chat': (s: Bench, _id: string, requestId: string) => s.builds.stopChat(s.agent, 'chat', { requestId }),
}

for (const [name, end] of Object.entries(LOST_ENDS)) {
  test(`${name} also asks a build whose computer went away to stop, for when it comes back`, async t => {
    const s = await setupConnection(t)
    const id = await s.add()
    await s.builds.start({ ...s.agent, askedBy: await s.chat('chat') }, id, { requestId: 'go', pick: s.pick })
    const [spec] = await s.desk.claim()
    await s.desk.report(spec!, [{ seq: 1, type: 'started' }])
    await s.lose()
    const now = async () => {
      const run = await s.runOf(id)
      return [run?.state, run?.stopRequested]
    }
    assert.deepEqual(await now(), ['lost', false])
    await end(s, id, 'end')
    assert.deepEqual(await now(), ['lost', true])
    await s.desk.report(spec!, [{ seq: 2, type: 'text', text: 'Back.' }])
    assert.deepEqual(await now(), ['stopping', true])
  })
}

for (const by of ['agent', 'page'] as const) {
  test(`an order that the ${by} cancels and reopens can be built again at once, unless its build still works on a computer`, async t => {
    const s = await setupConnection(t)
    const askedBy = await s.chat('chat')
    const [waits, works] = [await s.add(), await s.add()]
    const start = (id: string, requestId: string) => s.builds.start({ ...s[by], askedBy }, id, { requestId, pick: s.pick })
    const again = async (id: string) => {
      for (const move of ['cancel', 'reopen'] as const) await s.handle.plan.moveWorkOrder(s[by], id, move, { requestId: `${move}-${id}` })
      return start(id, `again-${id}`)
    }
    await start(works, 'works')
    const [spec] = await s.desk.claim()
    await start(waits, 'waits')
    assert.equal((await again(waits)).attempt.n, 2)
    await assert.rejects(again(works), { status: 409, code: 'work_order_building' })
    assert.deepEqual((await s.events()).map(one => [one.attempt, one.state]), [[`${waits}:1`, 'stopped']])
    assert.deepEqual([(await s.runOf(waits, 2))?.state, (await s.runOf(works))?.state], ['queued', 'stopping'])
    await s.desk.report(spec!, [{ seq: 1, type: 'stopped' }])
    assert.equal((await start(works, 'after')).attempt.n, 2)
  })
}

test('the answer to a cancel on the page comes when the build and its checks are stopped', async t => {
  const s = await setupConnection(t)
  const [checked, queued] = [await s.add(), await s.add()]
  const run = await waitingChecks(s, checked)
  await pageStart(s, queued, 'queued')
  await s.platform.outbox.drain()
  for (const id of [checked, queued]) assert.equal((await s.post(`/factory/work-orders/${id}/cancel`)).status, 200)
  assert.deepEqual([(await s.runs.get(s.accountId, run))?.state, (await s.runOf(queued))?.state], ['stopped', 'stopped'])
})

test('a review whose server stops right after the commit still stops the checks that nobody needs', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  const run = await waitingChecks(s, id)
  await afterTheCommit(s, async () => assert.equal((await s.call(s.person, 'POST', `/factory/attempts/${id}:1/review`, { requestId: 'review', after: null, decision: 'changes_requested', changesShown: true, note: 'Send one only.' })).status, 500))
  assert.deepEqual([await s.stage(id), (await s.runs.get(s.accountId, run))?.state], ['changes_requested', 'queued'])
  await s.platform.outbox.drain()
  assert.equal((await s.runs.get(s.accountId, run))?.state, 'stopped')
})

test('a chat lists the builds it asked for, counts those at work, and stops those and no others', async t => {
  const s = await setupConnection(t)
  const [mine, more, theirs, own, waits] = [await s.add(), await s.add(), await s.add(), await s.add(), await s.add([s.id])]
  const [run, next, other] = [await s.chat('chat'), await s.chat('chat-next'), await s.chat('other')]
  const start = (id: string, askedBy?: RunId) => s.builds.start({ ...s.page, ...(askedBy && { askedBy }) }, id, { requestId: `go-${id}`, pick: s.pick })
  for (const [id, by] of [[mine, run], [theirs, other], [own, undefined], [more, run]] as const) {
    await start(id, by)
    s.platform.clock.advance(1000)
  }
  await s.builds.startMany({ ...s.page, askedBy: run }, { requestId: 'wait', project: 'portal', orders: [waits], pick: s.pick })
  const { key } = (await s.orderOf(mine)).data
  await assert.rejects(s.builds.start({ ...s.page, askedBy: other }, mine, { requestId: 'again', pick: s.pick }), { status: 409, code: 'work_order_building', message: `${key} is already being built.` })
  const inChat = (chat: string) => s.inTx(tx => s.builds.ofChat(tx, s.page, chat))
  const { builds, atWork, waiting } = await inChat('chat')
  assert.deepEqual([builds.map(one => [one.attempt, one.askedBy, one.state]), atWork, waiting.map(one => [one.order, one.askedBy])], [[[`${mine}:1`, run, 'queued'], [`${more}:1`, run, 'queued']], 2, [[waits, run]]])
  assert.deepEqual([(await inChat('chat-next')).builds, next === run], [[], false])
  assert.doesNotMatch(JSON.stringify(await s.records.snapshot(s.accountId)), /askedBy|asked_run/)
  assert.ok(!('askedBy' in (await s.attempt(1))))
  assert.deepEqual(await s.builds.stopChat(s.page, 'chat', { requestId: 'stop' }), { stopped: [`${mine}:1`, `${more}:1`], removed: [waits], isNew: true })
  assert.deepEqual(await Promise.all([mine, more, theirs, own].map(async id => (await s.runOf(id))?.stopRequested)), [true, true, false, false])
  assert.deepEqual((await s.events()).toSorted((a, b) => String(a.attempt).localeCompare(String(b.attempt))), [
    ...[`${mine}:1`, `${more}:1`].toSorted().map(attempt => ({ workOrder: attempt.slice(0, -2), attempt, askedBy: run, state: 'stopped', reason: null })),
    { workOrder: waits, attempt: null, askedBy: run, state: 'stopped', reason: 'left_line' },
  ].toSorted((a, b) => String(a.attempt).localeCompare(String(b.attempt))))
  assert.deepEqual([(await inChat('chat')).atWork, (await inChat('chat')).waiting], [0, []])
  await s.builds.stopAll(s.page, 'portal', { requestId: 'rest' })
  await s.see(await s.open(), 'merged')
  assert.equal(await s.stage(waits), 'ready')
})

test('a run that is no chat of this person can’t ask for a build', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  const start = (askedBy: RunId) => s.builds.start({ ...s.page, askedBy }, id, { requestId: newId('req'), pick: s.pick })
  await assert.rejects(start(newId('run')), { status: 404, code: 'not_found', message: 'Nothing is here.' })
  assert.equal((await s.orderOf(id)).data.attempts, 0)
})

test('the end of a build a chat asked for is told once, with ids and no text', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const begin = async (by = { ...s.page, askedBy }) => {
    const id = await s.add()
    await s.builds.start(by, id, { requestId: `go-${id}`, pick: s.pick })
    const run = (await s.desk.claim()).find(one => orderIn(one) === id)
    assert.ok(run)
    return { id, run }
  }
  const done = await begin()
  await s.done(done.run)
  assert.deepEqual(await s.events(), [{ workOrder: done.id, attempt: `${done.id}:1`, askedBy, state: 'done', reason: null }])
  const fails = await begin()
  await s.desk.report(fails.run, [{ seq: 1, type: 'failed', error: 'A private sentence.', reason: 'model' }])
  assert.deepEqual(await s.events(), [{ workOrder: fails.id, attempt: `${fails.id}:1`, askedBy, state: 'failed', reason: 'model' }])
  const page = await begin(s.page as Parameters<typeof begin>[0])
  await s.done(page.run)
  assert.deepEqual(await s.events(), [])
  const lost = await begin()
  await s.desk.report(lost.run, [{ seq: 1, type: 'started' }])
  await s.lose()
  assert.deepEqual((await s.events()).map(({ workOrder, state }) => [workOrder, state]), [[lost.id, 'lost']])
})

test('the end of a build is not told when the change that ends it breaks off', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const id = await s.add()
  await s.builds.start({ ...s.page, askedBy }, id, { requestId: 'go', pick: s.pick })
  await s.events()
  await s.stop((await s.attemptOf(id))!.run)
  const attempt = (await s.attemptOf(id))!
  await assert.rejects(s.inTx(async tx => {
    await s.orders.record(tx, s.accountId, { attempt: { ...attempt, state: 'lost' } })
    throw new Error('breaks off')
  }), /breaks off/)
  assert.deepEqual((await s.events()).map(one => one.state), ['stopped'])
})

test('one read shows an attempt, its checks, files and open criteria, and the attempt before it, to nobody else', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  for (const [n, path] of [[1, 'one.ts'], [2, 'two.ts']] as const) {
    await s.builds.start(s.agent, id, { requestId: `go-${n}`, pick: s.pick })
    const [run] = await s.desk.claim()
    await s.doneWith(run!, { files: [{ path, change: 'added', added: 1, removed: 0 }] })
    if (n === 1) assert.equal((await s.decide(id)).status, 200)
  }
  const read = await s.inTx(tx => s.builds.read(tx, s.agent, `${id}:2`))
  const shape = ({ id: of, state, files, checks, open, agent, model, decision }: typeof read | NonNullable<typeof read.before>) => ({ of, state, files, checks, open: open.map(one => [one.id, one.verdict]), agent, model, decision })
  const same = { state: 'done', checks: [{ name: 'Tests', status: 'passed' }], open: [['c1', null]], agent: 'claude', model: 'haiku' }
  assert.deepEqual(shape(read), { of: `${id}:2`, files: ['two.ts'], decision: null, ...same })
  assert.deepEqual(read.before && shape(read.before), { of: `${id}:1`, files: ['one.ts'], decision: 'changes_requested', ...same })
  const other = await s.someone('binh@example.com', 'site')
  for (const reader of [{ workspace: s.accountId, person: other.accountId }, { workspace: other.accountId, person: other.accountId }]) {
    await assert.rejects(s.inTx(tx => s.builds.read(tx, reader, `${id}:2`)), { status: 404 })
    if (reader.workspace === s.accountId) await assert.rejects(s.inTx(tx => s.builds.ofChat(tx, reader, 'chat')), { status: 404 })
  }
})

test('each build action takes the connection, then the Factory, then the workspace, so another writer in that order never blocks it for good', async t => {
  const s = await setupConnection(t)
  const built = async () => {
    const id = await s.add()
    await s.builds.start(s.agent, id, { requestId: `go-${id}`, pick: s.pick })
    return id
  }
  const STEPS: Record<string, { make: () => Promise<string>; act: (id: string, requestId: string) => Promise<object> }> = {
    start: { make: s.add, act: (id, requestId) => s.builds.start(s.agent, id, { requestId, pick: s.pick }) },
    startMany: { make: s.add, act: async (id, requestId) => s.builds.startMany(s.agent, { requestId, project: 'portal', orders: [id, waits], pick: s.pick }) },
    stop: { make: built, act: (id, requestId) => s.builds.stop(s.agent, `${id}:1`, { requestId }) },
    stopAll: { make: built, act: (_id, requestId) => s.builds.stopAll(s.agent, 'portal', { requestId }) },
    leaveLine: { make: async () => waits, act: (id, requestId) => s.builds.leaveLine(s.agent, id, { requestId }) },
  }
  const waits = await s.add([s.id])
  const blocked: string[] = []
  for (const [name, { make, act }] of Object.entries(STEPS)) for (const [first, ...rest] of [['connection', 'factory', 'workspace'], ['factory', 'workspace']] as const) {
    const id = await make()
    let acting: Promise<unknown> | undefined
    const holding = s.platform.db.tx(async tx => {
      await LOCKS[first](tx, s.accountId)
      acting = act(id, `${first}-${name}`)
      acting.catch(() => {})
      await untilWaiting(s.platform, 1)
      for (const lock of rest) await LOCKS[lock](tx, s.accountId)
    })
    for (const one of [...await Promise.allSettled([holding]), ...await Promise.allSettled([acting])]) {
      if (one.status === 'rejected') blocked.push(`${name}, ${first} first: ${String(one.reason)}`)
    }
  }
  assert.deepEqual(blocked, [])
})

test('a build waiting its turn needs its project at start', async t => {
  const s = await setupConnection(t)
  const id = await s.add()
  let starting: Promise<unknown> | undefined
  await s.platform.db.tx(async tx => {
    await LOCKS.factory(tx, s.accountId)
    starting = s.builds.start(s.agent, id, { requestId: 'start', pick: s.pick }).catch((error: unknown) => error)
    await untilWaiting(s.platform, 1)
    const [result] = await s.records.mutate(s.accountId, 'browser', [{ mutationId: 'page', collection: 'projects', id: 'portal', op: 'delete' }], { tx })
    assert.equal(result?.status, 'applied')
  })
  assert.equal((await starting as { code?: string }).code, 'project_deleted')
  assert.deepEqual(await s.desk.claim(), [])
})
