import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError, ToolRefused } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { setupConnection } from './testing/connection.ts'
import { orderIn } from './testing/presses.ts'

const ENDED = { kind: 'refused', reason: 'connection_ended', text: 'Claude Code is no longer connected, so this was not built. To build it, press Build again.' }
const NOT_ALLOWED = { kind: 'refused', reason: 'connection_not_allowed', text: 'Claude Code may no longer build this, so it was not built. To build it, press Build again.' }

async function waiting(t: TestContext, { registered = true } = {}) {
  const s = await setupConnection(t)
  if (registered) s.register()
  const askedBy = await s.chat('chat')
  const orders = [await s.add([s.id]), await s.add([s.id])] as const
  const press = await s.builds.startMany({ ...s.agent, askedBy }, { requestId: 'press', project: 'portal', orders: [...orders], pick: s.pick })
  assert.deepEqual(press.press.waiting, orders)
  const delivery = await s.open()
  const later = async (running: string[] = []) => {
    s.platform.clock.advance(60_000)
    await s.desk.claim(running)
    await s.look()
  }
  const builtOnce = async (id: string) => (await s.orderOf(id)).data.attempts === 1
  const ended = async () => (await s.pressRows()).map(row => !!row.ended_at).toSorted()
  const refused = (workOrder: string, reason: string) => ({ workOrder, attempt: null, askedBy, state: 'refused', reason, isFinal: true })
  return { ...s, orders, askedBy, delivery, merge: () => s.see(delivery, 'merged'), later, builtOnce, ended, refused }
}

test('a waiting order of a connection starts after the merge in the name of the agent, and the press ends', async t => {
  const s = await waiting(t)
  await s.merge()
  for (const id of s.orders) assert.deepEqual([await s.stage(id), (await s.attemptOf(id))?.startedBy], ['queued', { by: s.accountId, agent: { id: 'one', name: 'Claude Code' } }])
  assert.deepEqual([await s.ended(), await s.events()], [[true], []])
  assert.equal((await s.inTx(tx => s.builds.ofChat(tx, s.page, 'chat'))).atWork, 2)
})

test('after a disconnect the builds on a computer go on, and the orders in line leave it for good with a reason', async t => {
  const s = await waiting(t)
  const working = await s.add()
  await s.builds.start(s.agent, working, { requestId: 'go', pick: s.pick })
  const [run] = await s.desk.claim()
  await s.disconnect()
  await s.later([run!.id])
  for (const id of s.orders) assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', ENDED])
  assert.deepEqual([await s.ended(), await s.events()], [[true], s.orders.map(id => s.refused(id, 'connection_ended'))])
  assert.equal((await s.orderOf(s.orders[0])).data.line, null)
  assert.equal((await s.runOf(working))?.stopRequested, false)
  assert.equal(await s.done(run!), 200)
  assert.equal(await s.stage(working), 'review')
  await s.platform.db.query('update connection set open = true')
  await s.merge()
  await s.later()
  for (const id of s.orders) assert.deepEqual([await s.stage(id), await s.why(id)], ['ready', ENDED])
  assert.deepEqual(await s.builds.stopAll(s.page, 'portal', { requestId: 'all' }), { stopped: [], removed: [], isNew: true })
  assert.deepEqual((await s.pressAll([s.orders[0]])).body.press.started, [s.orders[0]])
  assert.deepEqual([(await s.orderOf(s.orders[0])).data.line, await s.events()], [null, []])
})

test('the line asks a connection about the order it takes, at each look, and one it may not have leaves the line', async t => {
  const s = await waiting(t, { registered: false })
  const asked: unknown[] = []
  s.register({
    still: async (_tx, about) => {
      asked.push(about)
      if (about?.['workOrders']?.includes(s.orders[0])) throw new HttpError(404, 'not_found', 'Nothing is here.')
    },
  })
  await s.merge()
  assert.deepEqual(asked, [s.orders[0], s.orders[1], s.orders[1], s.orders[1]].map(id => ({ workOrders: [id] })))
  assert.deepEqual([await s.stage(s.orders[0]), await s.why(s.orders[0]), await s.stage(s.orders[1])], ['ready', NOT_ALLOWED, 'queued'])
})

test('a disconnect at the moment a waiting order is about to start wins, and nothing is built', async t => {
  const s = await waiting(t)
  let merging: Promise<void> | undefined
  await s.platform.db.tx(async tx => {
    await s.disconnect('one', tx)
    merging = s.merge()
    merging.catch(() => {})
    await untilWaiting(s.platform, 1)
  })
  await merging
  for (const [id, why] of [[s.orders[0], NOT_ALLOWED], [s.orders[1], ENDED]] as const) assert.deepEqual([(await s.orderOf(id)).data.attempts, await s.why(id)], [0, why])
  assert.deepEqual([await s.desk.claim(), await s.ended()], [[], [true]])
})

test('a disconnect between the look at the line and the start wins, and one after the start changes nothing', async t => {
  const s = await waiting(t)
  const [first, second] = s.orders
  const { markdown } = s.documents
  let texts = 0
  s.documents.markdown = async (accountId, bodies) => {
    if (++texts === 2) await s.disconnect()
    return markdown(accountId, bodies)
  }
  await s.merge()
  s.documents.markdown = markdown
  assert.deepEqual([await s.stage(first), await s.stage(second), await s.why(second)], ['queued', 'ready', NOT_ALLOWED])
  assert.deepEqual([(await s.desk.claim()).map(orderIn), await s.ended()], [[first], [true]])
})

test('an order whose repository or project the connection lost leaves the line, and the rest of the press goes on', async t => {
  const s = await waiting(t)
  const [barred, free] = s.orders
  await s.bar(barred)
  await s.later()
  assert.deepEqual([await s.why(barred), (await s.why(free))?.kind, await s.ended()], [NOT_ALLOWED, 'merge', [false]])
  assert.deepEqual(await s.events(), [s.refused(barred, 'connection_not_allowed')])
  await s.platform.db.query(`update connection set barred = '{}'`)
  await s.merge()
  await s.later()
  assert.deepEqual([await s.stage(barred), await s.why(barred), await s.builtOnce(free), await s.ended()], ['ready', NOT_ALLOWED, true, [true]])
})

test('while nobody can say who a connection is, its orders wait, and the orders of the page start', async t => {
  const s = await waiting(t, { registered: false })
  const own = await s.add([s.id])
  await s.pressAll([own])
  await s.merge()
  await s.later()
  assert.deepEqual([await s.builtOnce(own), await s.ended()], [true, [false, true]])
  for (const id of s.orders) assert.deepEqual([await s.stage(id), (await s.why(id))?.kind], ['ready', 'merge'])
  s.register()
  await s.later()
  for (const id of s.orders) assert.equal(await s.builtOnce(id), true)
  assert.throws(() => s.register(), /registered already/)
})

test('an order of a connection leaves the line with a sentence of its own when connected agents are turned off', async t => {
  const s = await waiting(t, { registered: false })
  s.builds.connections((_who, _order, work) => work('switched_off'))
  await s.later()
  const why = { kind: 'refused', reason: 'connections_off', text: 'Connected agents are turned off for this workspace, so this was not built. To build it, press Build again.' }
  for (const id of s.orders) assert.deepEqual([(await s.orderOf(id)).data.attempts, await s.why(id), (await s.orderOf(id)).data.line], [0, why, null])
  assert.deepEqual([await s.ended(), await s.events()], [[true], s.orders.map(id => s.refused(id, 'connections_off'))])
})

test('a fault while the connection is looked up keeps the orders in line, and the next look starts them', async t => {
  const s = await waiting(t)
  await s.platform.db.query('alter table connection rename to away')
  await s.merge()
  for (const id of s.orders) assert.deepEqual([await s.stage(id), (await s.why(id))?.kind], ['ready', 'merge'])
  await s.platform.db.query('alter table away rename to connection')
  await s.later()
  for (const id of s.orders) assert.equal(await s.builtOnce(id), true)
})

test('a look-up that refuses takes the order out of the line like an ended connection, and one that fails keeps it', async t => {
  const s = await waiting(t, { registered: false })
  const [first, second] = s.orders
  let isDown = true
  s.builds.connections(async (_who, order) => {
    if (isDown) throw new HttpError(503, 'too_busy', 'Try again.')
    throw order === first ? new HttpError(403, 'connection_ended', 'For the agent only.') : new ToolRefused('For the agent only.')
  })
  await s.merge()
  await s.later()
  for (const id of s.orders) assert.deepEqual([await s.stage(id), (await s.why(id))?.kind], ['ready', 'merge'])
  isDown = false
  await s.later()
  for (const id of s.orders) assert.deepEqual([await s.stage(id), await s.why(id), (await s.orderOf(id)).data.line], ['ready', ENDED, null])
  assert.deepEqual([await s.ended(), await s.events()], [[true], [first, second].map(id => s.refused(id, 'connection_ended'))])
})

test('a no of the connection after the look at a waiting order takes that order out of the line', async t => {
  const s = await waiting(t, { registered: false })
  s.builds.connections(async (_who, _order, work) => {
    await work(s.agent)
    throw new ToolRefused('For the agent only.')
  })
  await s.later()
  for (const id of s.orders) assert.deepEqual([(await s.orderOf(id)).data.attempts, await s.why(id)], [0, NOT_ALLOWED])
  assert.deepEqual(await s.ended(), [true])
})

test('an order stays in line when nobody could look whether the connection may build it', async t => {
  const s = await waiting(t, { registered: false })
  let isDown = true
  s.register({ mayBuild: async () => {
    if (isDown) throw new HttpError(503, 'too_busy', 'Try again.')
  } })
  await s.merge()
  for (const id of s.orders) assert.deepEqual([(await s.why(id))?.kind, (await s.orderOf(id)).data.lineEnded ?? null], ['merge', null])
  isDown = false
  await s.later()
  for (const id of s.orders) assert.equal(await s.builtOnce(id), true)
})

test('a no after everything was written takes the start back and takes the order out of the line', async t => {
  const s = await waiting(t, { registered: false })
  s.register({ done: async () => {
    throw new HttpError(403, 'not_in_scope', 'For the agent only.')
  } })
  await s.merge()
  for (const id of s.orders) assert.deepEqual([(await s.orderOf(id)).data.attempts, await s.why(id)], [0, NOT_ALLOWED])
  assert.deepEqual(await s.desk.claim(), [])
})

test('an order that is refused for another reason stays in line, and its chat hears each reason once', async t => {
  const s = await waiting(t)
  const [slow] = s.orders
  await s.builds.leaveLine(s.agent, s.orders[1], { requestId: 'leave' })
  assert.deepEqual(await s.events(), [{ workOrder: s.orders[1], attempt: null, askedBy: s.askedBy, state: 'stopped', reason: 'left_line', isFinal: true }])
  const { markdown } = s.documents
  s.documents.markdown = async () => {
    throw new HttpError(503, 'document_open_timeout', 'Document timeout.')
  }
  await s.merge()
  await s.later()
  await s.later()
  assert.deepEqual(await s.events(), [{ ...s.refused(slow, 'document_open_timeout'), isFinal: false }])
  s.documents.markdown = markdown
  await s.later()
  assert.deepEqual([await s.builtOnce(slow), await s.events()], [true, []])
  const run = (await s.desk.claim()).find(one => orderIn(one) === slow)
  assert.ok(run)
  await s.done(run)
  assert.deepEqual((await s.events()).map(({ state, isFinal }) => [state, isFinal]), [['done', true]])
})

test('when building is closed the order stays in line but is not tried again, and its chat hears one final end', async t => {
  const s = await waiting(t)
  s.mayBuild(s.person, false)
  await s.merge()
  for (let i = 0; i < 2; i++) await s.later()
  const ends = await s.events()
  assert.ok(ends.length)
  assert.deepEqual(ends.map(({ workOrder, state, isFinal }) => [workOrder, state, isFinal]).toSorted(), s.orders.map(id => [id, 'refused', true]).toSorted())
  assert.deepEqual(await s.ended(), [true])
  s.mayBuild(s.person, true)
  await s.later()
  assert.deepEqual([await s.builtOnce(s.orders[0]), await s.events()], [false, []])
})

test('an order that was archived in line, or that somebody else built, is told to its chat as gone from the line', async t => {
  const s = await waiting(t)
  const [archived, built] = s.orders
  await s.sync(s.person, { mutationId: 'away', collection: 'workOrders', id: archived, op: 'patch', data: { archivedAt: '2026-01-01T00:00:00.000Z' } })
  assert.equal((await s.post(`/factory/work-orders/${built}/attempts`, { pick: s.pick, anyway: true })).status, 200)
  await s.later()
  assert.deepEqual((await s.events()).toSorted((a, b) => a.workOrder.localeCompare(b.workOrder)), [archived, built].toSorted().map(workOrder => ({ workOrder, attempt: null, askedBy: s.askedBy, state: 'stopped', reason: 'left_line', isFinal: true })))
  assert.deepEqual(await s.ended(), [true])
})
