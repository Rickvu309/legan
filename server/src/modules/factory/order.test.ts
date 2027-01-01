import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isHeld } from '../machines/testing/locks.ts'
import { LOCK_ORDER } from '../runs/testing/locks.ts'
import { pullRequest } from './testing/deliveries.ts'
import { setupPresses } from './testing/presses.ts'
import { MARKS, PLAN, setupReading } from './testing/reading.ts'

const pressed = async (count: number) => {
  const s = await setupPresses()
  const orders = []
  for (let i = 0; i < count; i++) orders.push(await s.add())
  assert.equal((await s.call(s.person, 'PUT', `/machines/${s.desk.machineId}/at-once`, { atOnce: 4 })).status, 200)
  assert.equal((await s.pressAll(orders)).body.press.started.length, count)
  const specs = await s.desk.claim()
  assert.equal(specs.length, count)
  for (const spec of specs) assert.equal(await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }]), 200)
  await s.lose()
  await s.desk.claim()
  const stop = s.platform.recordLocks(LOCK_ORDER)
  const { status, body } = await s.pressAll(orders.toReversed())
  const all = stop()
  assert.equal(status, 200)
  assert.deepEqual(body.press.started.toSorted(), orders.toSorted())
  return all
}

test('a press of several builds takes the computers and every conversation, in one order, before the workspace', async () => {
  const all = await pressed(3)
  const press = all.find(one => one.locks.filter(lock => lock.kind === 'conversations').length === 3)
  assert.ok(press, JSON.stringify(all))
  assert.deepEqual(press.kinds, ['factory', 'computers', 'conversations', 'runs', 'workspace', 'session'])
  assert.deepEqual(press.locks, press.sorted)
})

test('a press of one build takes its one conversation before the workspace', async () => {
  const all = await pressed(1)
  const press = all.find(one => one.locks.some(lock => lock.kind === 'conversations'))
  assert.ok(press, JSON.stringify(all))
  assert.deepEqual(press.kinds, ['factory', 'computers', 'conversations', 'runs', 'workspace', 'session'])
  assert.deepEqual(press.locks, press.sorted)
})

test('a tool of a chat takes the factory before its job, the end of the chat takes no factory, and the marks of its files take only the factory', async () => {
  const t = await setupReading()
  const spec = await t.ask()
  const kindsOf = async (work: () => Promise<unknown>) => {
    const stop = t.platform.recordLocks(LOCK_ORDER)
    await work()
    const all = stop()
    for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
    return all.flatMap(({ kinds }) => (kinds.length ? [kinds.join(' ')] : []))
  }
  assert.deepEqual(await kindsOf(() => t.use(spec, 'suggest_record', { kind: 'blueprint', title: 'Quiet hours', text: PLAN, why: 'x' })), ['factory runs workspace'])
  assert.deepEqual(await kindsOf(() => t.tellEnd(spec, MARKS)), ['runs workspace session'])
  assert.deepEqual((await kindsOf(() => t.platform.outbox.drain())).filter(kinds => kinds.includes('factory')), ['factory workspace'])
  assert.deepEqual((await t.suggestions())[0]?.read?.files, MARKS)
})

type Bench = Awaited<ReturnType<typeof setupPresses>>

const MINUTE = 60_000

const comparison = async () => {
  const s = await setupPresses()
  const [moved = ''] = await s.review(1)
  await s.review(1)
  assert.equal((await s.decide(moved, { decision: 'accepted', acceptUnproved: true, note: '' })).status, 200)
  await s.post(`/factory/attempts/${moved}:1/deliver`)
  const [run] = await s.desk.claim()
  assert.ok(run?.work?.action === 'deliver')
  await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest({ branch: run.work.branch, head: 'f'.repeat(40), seenAt: s.platform.clock.now().toISOString() }) }])
  await s.see(await s.open(), 'merged')
  await s.desk.claim()
  return { s, begin: s.askGitHub, action: 'compare', wrote: async () => assert.equal((await s.orderOf(moved)).data.fits?.old?.why, 'branch_moved') }
}

const closedMeanwhile = async () => {
  const s = await setupPresses()
  const seenAt = s.platform.clock.now().toISOString()
  const { id } = await s.deliverAs('d1', { seenAt })
  const { id: _id, ...stored } = { ...(await s.delivery())!, pullRequest: pullRequest({ state: 'closed', seenAt }) }
  await s.records.mutate(s.person.accountId, 'server:factory', [{ mutationId: 'factory:closed', collection: 'workDeliveries', id, op: 'put', data: { ...stored, id } }])
  assert.equal((await s.order()).stage, 'delivered')
  return { s, id, wrote: async () => assert.equal((await s.order()).stage, 'closed') }
}

const pressedCheck = async () => {
  const { s, id, wrote } = await closedMeanwhile()
  return { s, wrote, action: 'deliver', begin: async () => assert.equal((await s.post(`/factory/deliveries/${id}/refresh`)).status, 200) }
}

const timedCheck = async () => {
  const { s, wrote } = await closedMeanwhile()
  s.platform.clock.advance(31 * MINUTE)
  await s.desk.claim()
  return { s, wrote, action: 'deliver', begin: s.askGitHub }
}

const startsOf = async (s: Bench, begin: () => Promise<unknown>) => {
  const stop = s.platform.recordLocks(LOCK_ORDER)
  await begin()
  return stop().filter(one => one.locks.some(lock => lock.kind === 'computers') && one.locks.some(lock => lock.kind === 'workspace'))
}

for (const [name, setup] of [
  ['a comparison takes its computer before it says which results are left out', comparison],
  ['a check of a pull request takes its computer before it writes the delivery', pressedCheck],
  ['a check by the timer takes its computer before it writes the delivery', timedCheck],
] as const) {
  test(name, async () => {
    const { s, begin, action, wrote } = await setup()
    const all = await startsOf(s, begin)
    await wrote()
    assert.ok((await s.desk.claim()).some(one => one.work?.action === action))
    assert.equal(all.length, 1, JSON.stringify(all))
    assert.deepEqual(all[0]?.locks, all[0]?.sorted)
  })
}

test('a press of several builds holds the computer they use while each of them starts, and leaves another one free', async () => {
  const s = await setupPresses()
  const other = await s.computer(s.person, 'Other')
  const orders = [await s.add(), await s.add()]
  const { db } = s.platform
  const { tx } = db
  const held: boolean[][] = []
  db.tx = run => tx.call(db, inner => run({
    ...inner,
    query: async (sql, params) => {
      if (sql === 'savepoint factory_press') held.push([await isHeld(db, 'computer', s.desk.machineId), await isHeld(db, 'computer', other.machineId)])
      return inner.query(sql, params)
    },
  })) as ReturnType<typeof run>
  try {
    assert.deepEqual((await s.pressAll(orders)).body.press.started, orders)
  } finally {
    db.tx = tx
  }
  assert.deepEqual(held, [[true, false], [true, false]])
})
