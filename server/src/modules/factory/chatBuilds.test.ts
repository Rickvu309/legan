import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ToolRefused, type RunId } from '../../platform/index.ts'
import { setupConnection } from './testing/connection.ts'

test('a stop of a chat takes only the named orders or the named turns, at work and in line', async t => {
  const s = await setupConnection(t)
  const run = await s.chat('chat')
  const { id: next } = await s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'chat', requestId: 'next', message: 'And the rest', agent: 'claude', machineId: s.desk.machineId })
  await s.stop(next)
  const press = async (askedBy: RunId, order: string) => (await s.builds.startMany({ ...s.page, askedBy }, { requestId: `press-${order}`, project: 'portal', orders: [order], pick: s.pick })).press
  const [a, b, c] = [await s.add(), await s.add(), await s.add()]
  const [waits, stays] = [await s.add([s.id]), await s.add([s.id])]
  for (const [by, order] of [[run, a], [run, b], [next, c], [run, waits], [next, stays]] as const) await press(by, order)
  const stop = (requestId: string, only: { runs?: RunId[]; orders?: string[] }) => s.builds.stopChat(s.page, 'chat', { requestId, ...only })
  assert.deepEqual(await stop('orders', { orders: [a, waits] }), { stopped: [`${a}:1`], removed: [waits], isNew: true })
  assert.deepEqual(await stop('none', { orders: [] }), { stopped: [], removed: [], isNew: true })
  assert.deepEqual(await stop('other', { runs: [run], orders: [c] }), { stopped: [], removed: [], isNew: true })
  assert.deepEqual(await stop('runs', { runs: [next] }), { stopped: [`${c}:1`], removed: [stays], isNew: true })
  assert.deepEqual(await Promise.all([a, b, c].map(async id => (await s.runOf(id))?.stopRequested)), [true, false, true])
})

test('the builds of a chat tell their press, their run and why they wait, and an order that left the line stays told', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const seen: (string | undefined)[] = []
  const by = { ...s.page, askedBy, mayBuild: async (_tx: unknown, { press }: { press?: string }) => void seen.push(press) }
  const [works, waits] = [await s.add(), await s.add([s.id])]
  const presses = []
  for (const order of [works, waits]) presses.push((await s.builds.startMany(by, { requestId: `press-${order}`, project: 'portal', orders: [order], pick: s.pick })).press.id)
  assert.deepEqual([...new Set(seen.filter(Boolean))], presses)
  const read = () => s.inTx(tx => s.builds.ofChat(tx, s.page, 'chat'))
  const first = await read()
  assert.deepEqual(first.builds.map(({ order, press, run, key, title }) => [order, press, run, !!key, title]), [[works, presses[0], (await s.attemptOf(works))!.run, true, 'Another job']])
  assert.deepEqual(first.waiting.map(({ order, press, why }) => [order, press, why?.kind]), [[waits, presses[1], 'merge']])
  assert.deepEqual(first.left, [])
  await s.builds.leaveLine(s.page, waits, { requestId: 'leave' })
  const { waiting, left } = await read()
  assert.deepEqual([waiting, left.map(({ order, press, leftBy }) => [order, press, leftBy])], [[], [[waits, presses[1], s.accountId]]])
})

test('the line keeps which person took an order out, also with a stop of everything, and keeps no person for an agent', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const [alone, byAgent, together] = [await s.add([s.id]), await s.add([s.id]), await s.add([s.id])]
  await s.builds.startMany({ ...s.page, askedBy }, { requestId: 'press', project: 'portal', orders: [alone, byAgent, together], pick: s.pick })
  assert.equal((await s.builds.leaveLine(s.page, alone, { requestId: 'leave' })).left, true)
  assert.equal((await s.builds.leaveLine(s.page, alone, { requestId: 'again' })).left, false)
  assert.equal((await s.builds.leaveLine(s.agent, byAgent, { requestId: 'agent' })).left, true)
  assert.deepEqual((await s.builds.stopAll(s.page, 'portal', { requestId: 'all' })).removed, [together])
  const { left } = await s.inTx(tx => s.builds.ofChat(tx, s.page, 'chat'))
  assert.deepEqual(new Map(left.map(({ order, leftBy }) => [order, leftBy])), new Map([[alone, s.accountId], [byAgent, null], [together, s.accountId]]))
})

test('a no to the press takes everything of that start back', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const order = await s.add()
  const { press } = await s.builds.startMany({ ...s.page, askedBy, mayBuild: async (_tx, { press: id }) => {
    if (id) throw new ToolRefused('Not now.')
  } }, { requestId: 'press', project: 'portal', orders: [order], pick: s.pick })
  assert.deepEqual([press.started, press.waiting, press.refused.map(({ text }) => text)], [[], [], ['Not now.']])
  assert.equal(await s.attemptOf(order), undefined)
  assert.deepEqual((await s.inTx(tx => s.builds.ofChat(tx, s.page, 'chat'))).builds, [])
})

test('a repeated request to leave the line does not take out an order that is in line again', async t => {
  const s = await setupConnection(t)
  const order = await s.add([s.id])
  const press = (requestId: string) => s.builds.startMany(s.page, { requestId, project: 'portal', orders: [order], pick: s.pick })
  const leave = () => s.builds.leaveLine(s.page, order, { requestId: 'leave' })
  await press('first')
  assert.deepEqual([(await leave()).left, (await s.orderOf(order)).data.line], [true, null])
  const { press: { id } } = await press('second')
  const { left, isNew } = await leave()
  assert.deepEqual([left, isNew, (await s.orderOf(order)).data.line?.press], [true, false, id])
})

test('a press of a chat that ended as a whole keeps its reason when the order goes in line again on the page', async t => {
  const s = await setupConnection(t)
  const askedBy = await s.chat('chat')
  const order = await s.add([s.id])
  const press = (by: object, requestId: string) => s.builds.startMany({ ...s.page, ...by }, { requestId, project: 'portal', orders: [order], pick: s.pick })
  await press({ askedBy }, 'chat')
  await s.turn(s.person, false)
  await s.look()
  await s.turn(s.person, true)
  const why = async () => (await s.inTx(tx => s.builds.ofChat(tx, s.page, 'chat'))).left.map(one => [one.order, one.why?.kind === 'refused' && one.why.reason])
  assert.deepEqual(await why(), [[order, 'factory_off']])
  await press({}, 'page')
  assert.equal((await s.orderOf(order)).data.line?.why.kind, 'merge')
  assert.deepEqual(await why(), [[order, 'factory_off']])
})
