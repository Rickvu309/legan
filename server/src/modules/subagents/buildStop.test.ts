import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { building } from './testing/builds.ts'

async function started(count = 1) {
  const s = await building()
  const orders = []
  for (let i = 0; i < count; i++) orders.push(await s.add())
  const main = await s.chat()
  for (const { key } of orders) await s.says(main, 'start_build', { order: key })
  const stateOf = async (order: { id: string }) => (await s.records.get(s.me, 'workAttempts', `${order.id}:1`))?.data?.state
  return { ...s, orders, main, stateOf }
}

test('a build that the chat stopped itself is not told, and one that the person stopped is', async () => {
  const s = await started(2)
  const [own, theirs] = s.orders
  assert.match(await s.says(s.main, 'stop_build', { order: own!.key }), /is stopped/)
  await s.done(s.main)
  await s.drain()
  assert.deepEqual(await s.wakes(s.main), [])
  await s.runs.stop(s.me, (await s.runOf(theirs!)) as RunId)
  await s.drain()
  const [wake] = await s.wakes(s.main)
  assert.match(wake!.prompt, new RegExp(`${theirs!.key}.*was stopped by the person`))
  assert.doesNotMatch(wake!.prompt.split('About the builds')[1]!, new RegExp(`${own!.key}\\b`))
  assert.deepEqual((await s.rows()).map(row => row.stopped_by), ['main_agent', null])
})

test('stopping the turn of the chat stops its builds, and wakes nobody', async () => {
  const s = await started(2)
  await s.runs.stop(s.me, s.main.id)
  await s.drain()
  for (const order of s.orders) assert.match((await s.stateOf(order))!, /stopp/)
  assert.deepEqual((await s.rows()).map(row => row.stopped_by), ['with_main', 'with_main'])
  await s.drain()
  assert.deepEqual(await s.wakes(s.main), [])
})

test('a build that the person started on the page is not the chat’s, and goes on when the chat stops', async () => {
  const s = await started()
  const own = await s.add()
  await s.post(`/factory/work-orders/${own.id}/attempts`, { requestId: 'press' })
  assert.match(await s.refuses(s.main, 'stop_build', { order: own.key }), /nothing was stopped/)
  await s.runs.stop(s.me, s.main.id)
  await s.drain()
  assert.doesNotMatch((await s.stateOf(own))!, /stopp/)
})

test('deleting the chat stops its builds and forgets them', async () => {
  const s = await started()
  await s.done(s.main)
  await s.write('agentSessions', await s.sessionOf(s.main), null)
  await s.drain()
  assert.match((await s.stateOf(s.orders[0]!))!, /stopp/)
  assert.deepEqual(await s.rows(), [])
})

test('a start and a stop of the turn at the same moment leave no build at work', async () => {
  for (const isStopFirst of [true, false]) {
    const s = await started(0)
    const order = await s.add()
    const start = () => s.use(s.main, 'start_build', { order: order.key }).catch(() => null)
    const stop = () => s.runs.stop(s.me, s.main.id)
    await Promise.all(isStopFirst ? [stop(), start()] : [start(), stop()])
    await s.drain()
    await s.drain()
    const state = await s.stateOf(order)
    assert.ok(state === undefined || /stopp/.test(state), `${isStopFirst} ${state}`)
  }
})

test('stopping all sub-agents of a chat leaves its builds alone, and the Stop of the chat reaches both', async () => {
  const s = await building()
  const [works, waits] = [await s.add(), await s.add()]
  await s.post(`/factory/work-orders/${waits.id}/links`, { requestId: 'wait', blockedBy: [works.id] })
  const plain = await s.main()
  await s.report(plain, [])
  await s.started(plain.id)
  await s.done(plain)
  const turn = await s.chat({ sessionId: await s.sessionOf(plain), requestId: 'builds' })
  for (const { key } of [works, waits]) await s.says(turn, 'start_build', { order: key })
  await s.done(turn)
  const res = await s.app.request(`/api/subagents/chats/${await s.sessionOf(plain)}/stop-all`, { method: 'POST', headers: s.person.headers })
  assert.deepEqual([res.status, await res.json()], [200, { stopped: 1 }])
  await s.drain()
  const { state, stopRequested } = await s.run((await s.runOf(works))!)
  assert.deepEqual([state, !!stopRequested, !!(await s.orderOf(waits.id)).line, (await s.rows()).map(row => row.stopped_by)], ['queued', false, true, [null, null]])
  const next = await s.chat({ sessionId: await s.sessionOf(plain), requestId: 'more', message: 'And now?' })
  await s.runs.stop(s.me, next.id)
  await s.drain()
  assert.deepEqual([!!(await s.orderOf(waits.id)).line, (await s.rows()).map(row => row.stopped_by)], [false, ['with_main', 'with_main']])
})
