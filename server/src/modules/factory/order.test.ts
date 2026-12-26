import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LOCK_ORDER } from '../runs/testing/locks.ts'
import { setupPresses } from './testing/presses.ts'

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
  assert.deepEqual(press.kinds, ['computers', 'conversations', 'runs', 'workspace', 'session'])
  assert.deepEqual(press.locks, press.sorted)
})

test('a press of one build takes its one conversation before the workspace', async () => {
  const all = await pressed(1)
  const press = all.find(one => one.locks.some(lock => lock.kind === 'conversations'))
  assert.ok(press, JSON.stringify(all))
  assert.deepEqual(press.kinds, ['computers', 'conversations', 'runs', 'workspace', 'session'])
  assert.deepEqual(press.locks, press.sorted)
})
