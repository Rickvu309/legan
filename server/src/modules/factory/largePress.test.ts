import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkReview } from '../../../../shared/index.ts'
import { HttpError, newId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { pairedAgainReads } from '../machines/testing/locks.ts'
import { readOnce } from './pressReads.ts'
import { createStore } from './store.ts'
import { setupPresses } from './testing/presses.ts'

type Bench = Awaited<ReturnType<typeof setupPresses>>
type Answer = { press: { started: string[]; waiting: string[]; refused: { order: string; reason: string }[] } }

const FIRST_BUILD = 64
const BUILT_AGAIN = 68
const ONCE = 70

const several = async (n: number, make: (i: number) => Promise<string>): Promise<string[]> => {
  const made: string[] = []
  for (let i = 0; i < n; i++) made.push(await make(i))
  return made
}

const pressed = async (s: Bench, orders: string[]) => {
  let answer: Answer | undefined
  const queries = await s.countQueries(async () => {
    const { status, body } = await s.call<Answer>(s.person, 'POST', '/factory/presses', { requestId: newId('ask'), project: 'portal', orders, pick: s.pick, anyway: true })
    assert.equal(status, 200)
    answer = body
  })
  await s.platform.outbox.drain()
  assert.ok(answer)
  return { queries, press: answer.press }
}

const reasons = async (press: (s: Bench, orders: string[]) => Promise<unknown>) => {
  const s = await setupPresses()
  const orders = await several(8, () => s.add())
  await press(s, orders)
  return Promise.all(orders.map(async id => (await s.runs.get(s.person.accountId, (await s.attemptOf(id))!.run as RunSpec['id']))?.queuedReason))
}

async function beforeQuery<T>(s: Bench, seen: (sql: string) => Promise<void>, work: () => Promise<T>): Promise<T> {
  const { tx } = s.platform.db
  s.platform.db.tx = run => tx.call(s.platform.db, inner => run({
    ...inner,
    async query(sql, params) {
      await seen(sql)
      return inner.query(sql, params)
    },
  })) as ReturnType<typeof run>
  try {
    return await work()
  } finally {
    s.platform.db.tx = tx
  }
}

const byId = (all: { id: string }[]) => all.toSorted((a, b) => a.id.localeCompare(b.id))

const within = (queries: number, orders: number, each = FIRST_BUILD) => assert.ok(queries <= each * orders + ONCE, `${orders} orders took ${queries} queries, more than ${each} for each and ${ONCE} once`)

test('a press asks the database at most so much for each order, for one order and for fifty', async () => {
  const s = await setupPresses()
  for (const n of [1, 10, 50]) {
    const orders = await several(n, () => s.add())
    const { queries, press } = await pressed(s, orders)
    assert.deepEqual(press.started, orders)
    within(queries, n)
  }
})

test('a press reads the approved texts as often for eight orders as for two', async () => {
  const s = await setupPresses()
  const reads: number[] = []
  for (const n of [2, 8]) {
    const orders = await several(n, () => s.add())
    let asked = 0
    const { press } = await beforeQuery(s, async sql => { if (sql.includes('from factory_revisions')) asked++ }, () => pressed(s, orders))
    assert.deepEqual(press.started, orders)
    reads.push(asked)
  }
  const [forTwo = 0, forEight] = reads
  assert.ok(forTwo > 0)
  assert.equal(forEight, forTwo)
})

test('orders from different blueprints, and orders built again after a review, stay within their number', async () => {
  const s = await setupPresses()
  const orders = await several(10, async i => {
    const requirement = await s.makeRequirement(s.person, { requestId: `own-r${i}`, title: `Reminder ${i}` })
    const blueprint = await s.makeBlueprint(s.person, [requirement.id], { requestId: `own-b${i}`, title: `Job ${i}` })
    assert.equal((await s.approve(s.person, blueprint.id, `own-a${i}`)).status, 200)
    return s.add([], { blueprint: blueprint.id })
  })
  const first = await pressed(s, orders)
  assert.deepEqual(first.press.started, orders)
  within(first.queries, 10)

  for (let left = orders.length; left > 0;) {
    const specs = await s.desk.claim()
    assert.ok(specs.length)
    for (const spec of specs) assert.equal(await s.done(spec), 200)
    left -= specs.length
  }
  for (const id of orders) assert.equal((await s.decide(id)).status, 200)
  const second = await pressed(s, orders)
  assert.deepEqual(second.press.started, orders)
  within(second.queries, 10, BUILT_AGAIN)
  for (const id of orders) {
    const attempt = await s.attemptOf(id, 2)
    assert.deepEqual([attempt?.builtOn?.attempt, attempt?.feedback.map(item => item.note)], [1, ['Send one only.']])
  }
})

test('an order that waits sees what the same press did to the order before it', async () => {
  const s = await setupPresses()
  const free = await s.add()
  const waits = await s.add([s.id])
  await s.see(await s.open(), 'closed')
  const { press } = await pressed(s, [free, s.id, waits])
  assert.deepEqual([press.started, press.waiting], [[free, s.id], [waits]])
  assert.deepEqual(await s.why(waits), { kind: 'merge', orders: [s.id] })
})

test('an order refused in the middle changes nothing for the ones after it', async () => {
  const s = await setupPresses()
  const free = await s.add()
  const waits = await s.add([s.id])
  const last = await s.add()
  await s.see(await s.open(), 'closed')
  await s.sync(s.person, { mutationId: 'archive', collection: 'workOrders', id: s.id, op: 'patch', data: { archivedAt: s.platform.clock.now().toISOString() } })
  const { press } = await pressed(s, [free, s.id, waits, last])
  assert.deepEqual([press.started, press.waiting, press.refused.map(one => [one.order, one.reason])], [[free, last], [waits], [[s.id, 'work_order_archived']]])
  assert.deepEqual(await s.why(waits), { kind: 'not_merged', order: s.id })
})

test('an edit saved before a press holds its builds is seen by every order, also when the first order is refused', async () => {
  const s = await setupPresses()
  const draft = (await s.post<{ workOrder: { id: string } }>('/factory/work-orders', { project: 'portal', title: 'Not ready' })).body.workOrder.id
  for (const refused of [[], [draft]]) {
    const [first, edited, last] = await several(3, () => s.add())
    assert.ok(first && edited && last)
    let looks = 0
    const press = await beforeQuery(s, async sql => {
      if (sql !== 'savepoint runs_builds' || looks++) return
      const saved = await s.sync(s.person, { mutationId: `edit-${edited}`, collection: 'workOrders', id: edited, op: 'patch', data: { body: [{ id: 'b1', type: 'p', text: 'Written before the hold.' }] } })
      assert.equal(saved?.status, 'applied')
    }, async () => (await pressed(s, [...refused, first, edited, last])).press)
    assert.equal(looks, 1)
    assert.deepEqual(press.started, [first, last])
    assert.deepEqual(press.refused.map(one => [one.order, one.reason]), [...refused.map(id => [id, 'work_order_draft']), [edited, 'work_order_changed']])
    assert.equal((await s.orderOf(edited)).data.attempts, 0)
  }
})

test('an order is not built when another attempt was reviewed after its texts were read, and the next press builds on that one', async () => {
  const s = await setupPresses()
  const { accountId } = s.person
  const [id] = await s.review(1)
  assert.ok(id)
  assert.equal((await s.decide(id)).status, 200)
  const first = await s.attemptOf(id)
  assert.ok(first?.review)
  const review = (await s.record(s.person, 'workReviews', first.review))?.data as WorkReview | undefined
  assert.ok(review)
  const { markdown } = s.documents
  s.documents.markdown = async (account, bodies) => {
    s.documents.markdown = markdown
    const attempt = { ...first, id: `${id}:2`, n: 2, review: null }
    await s.inTx(tx => s.orders.record(tx, accountId, { attempt }))
    await s.inTx(tx => s.orders.record(tx, accountId, { review: { ...review, id: 'review-two', attempt: attempt.id, n: 2 } }))
    return markdown(account, bodies)
  }
  const { press } = await pressed(s, [id])
  assert.deepEqual([press.started, press.refused.map(one => [one.order, one.reason])], [[], [[id, 'work_order_changed']]])
  assert.equal((await s.orderOf(id)).data.attempts, 2)
  assert.deepEqual((await pressed(s, [id])).press.started, [id])
  assert.equal((await s.attemptOf(id, 3))?.builtOn?.attempt, 2)
})

test('an edit sent while a press holds its builds waits for the press, is saved whole, and the builds keep the text from before', async () => {
  const s = await setupPresses()
  const orders = await several(3, () => s.add())
  const [, edited] = orders
  assert.ok(edited)
  const before = (await s.orderOf(edited)).data.body
  const body = [{ id: 'b1', type: 'p', text: 'Written while the press runs.' }]
  let isSaved = false
  let edit: ReturnType<Bench['sync']> | undefined
  const savedAtTheEnd: boolean[] = []
  const { press } = await beforeQuery(s, async sql => {
    if (sql === 'savepoint factory_press') edit ??= s.sync(s.person, { mutationId: `edit-${edited}`, collection: 'workOrders', id: edited, op: 'patch', data: { body } }).finally(() => { isSaved = true })
    if (sql.startsWith('insert into factory_requests')) savedAtTheEnd.push(isSaved)
  }, () => pressed(s, orders))
  assert.deepEqual(press.started, orders)
  assert.deepEqual(savedAtTheEnd, [false])
  assert.equal((await edit)?.status, 'applied')
  assert.deepEqual((await s.orderOf(edited)).data.body, body)
  const { rows: [kept] } = await s.platform.db.query<{ body: unknown }>('select body from factory_attempts where account_id = $1 and id = $2', [s.person.accountId, `${edited}:1`])
  assert.deepEqual(kept?.body, before)
})

test('what a rolled back order wrote is not read again, and what a finished one wrote is', async () => {
  const s = await setupPresses()
  const id = await s.add()
  const { accountId } = s.person
  await s.inTx(async tx => {
    const once = readOnce(s.records, tx, accountId)
    const store = createStore(s.platform, once.records)
    const title = async () => (await store.require(accountId, 'workOrders', id, tx)).data.title
    const stored = async () => (await s.records.get(accountId, 'workOrders', id, { tx }))?.data?.title
    assert.equal(await title(), 'Another job')

    await tx.query('savepoint one')
    await store.patch(tx, accountId, 'workOrders', id, { title: 'Undone' })
    assert.equal(await title(), 'Undone')
    await tx.query('rollback to savepoint one')
    once.drop()
    assert.deepEqual([await title(), await stored()], ['Another job', 'Another job'])

    await store.patch(tx, accountId, 'workOrders', id, { title: 'Kept' })
    once.keep()
    once.drop()
    assert.deepEqual([await title(), await stored()], ['Kept', 'Kept'])
    assert.deepEqual(await once.records.get(accountId, 'workOrders', id, { tx }), await s.records.get(accountId, 'workOrders', id, { tx }))

    const listed = (from: Bench['records']) => from.list(accountId, 'workAttempts', { tx })
    const [attempt] = await listed(once.records)
    assert.ok(attempt?.data)
    await store.put(tx, accountId, 'workAttempts', `${id}:1`, { ...attempt.data, id: `${id}:1`, order: id })
    once.keep()
    assert.deepEqual(byId(await listed(once.records)), byId(await listed(s.records)))
    assert.equal((await listed(once.records)).length, 2)

    await store.remove(tx, accountId, 'workOrders', id)
    await assert.rejects(title, HttpError)
  })
})

test('builds of one press say the same about their place in the line as builds pressed one by one', async () => {
  const together = await reasons(pressed)
  assert.deepEqual(together, await reasons(async (s, orders) => { for (const id of orders) await pressed(s, [id]) }))
  assert.ok(together.some(Boolean))
})

test('a press looks at the orders in line of earlier presses, but not once for each order', async t => {
  const s = await setupPresses()
  const waits = await s.add([s.id])
  assert.deepEqual((await s.pressAll([waits])).body.press.waiting, [waits])
  const orders = await several(6, () => s.add())
  const add = t.mock.method(s.platform.outbox, 'add')
  assert.equal((await s.call(s.person, 'POST', '/factory/presses', { requestId: 'looks', project: 'portal', orders, pick: s.pick })).status, 200)
  assert.equal(add.mock.calls.filter(({ arguments: [, topic] }) => topic === 'factory.line').length, 2)
  await s.platform.outbox.drain()
  assert.deepEqual(await s.why(waits), { kind: 'merge', orders: [s.id] })
})

test('a press is saved whole beside a computer that checks in, and a paused computer gets none of its builds', async () => {
  const s = await setupPresses()
  const orders = await several(10, () => s.add())
  const [press, ...claims] = await Promise.all([s.pressAll(orders), s.desk.claim(), s.desk.claim(), s.desk.claim()])
  assert.deepEqual(press.body.press.started, orders)
  assert.ok(claims.every(Array.isArray))
  const later = await several(3, () => s.add())
  assert.deepEqual((await pressed(s, later)).press.started, later)
  assert.ok(await s.machines.setPaused(s.person.accountId, s.desk.machineId, true))
  assert.deepEqual(await s.desk.claim(claims.flat().map(spec => spec.id)), [])
})

test('a press of fifty builds reads the present entry of a computer paired again once', async () => {
  const s = await setupPresses()
  const orders = await several(50, () => s.add())
  const desk = await s.computer(s.person, 'Desk', s.desk.token)
  const pick = { ...s.pick, source: `${desk.account}/1` }
  let reads = 0
  const { status, body } = await beforeQuery(s, async sql => {
    if (pairedAgainReads.test(sql)) reads++
  }, () => s.pressAll(orders, { pick, anyway: true }))
  assert.equal(status, 200)
  assert.deepEqual(body.press.started, orders)
  assert.equal(reads, 1)
})
