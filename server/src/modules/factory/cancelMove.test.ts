import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupBuilds } from './testing/builds.ts'

test('Cancel applies to the move of a build that the page shows', async () => {
  const s = await setupBuilds()
  const [laptop, third] = [await s.computer(s.person, 'Laptop'), await s.computer(s.person, 'Third')]
  await s.press('one')
  const [spec] = await s.desk.claim([], { proxy: { address: '100.64.0.9:47810', name: null } })
  await s.desk.report(spec!, [{ seq: 1, type: 'started', sessionId: 'agent-1' }])
  const shown = async () => {
    await s.platform.outbox.drain()
    return (await s.attempt(1)).moving
  }
  const move = async (requestId: string, { machineId: machine, account }: typeof laptop) => {
    s.platform.clock.advance(1000)
    const moved = await s.call(s.person, 'POST', `/factory/attempts/${s.id}:1/move`, { requestId, machine, account, model: 'haiku' })
    assert.equal(moved.status, 200, JSON.stringify(moved.body))
    return shown()
  }
  const cancel = async (moveId?: string) => {
    assert.equal((await s.call(s.person, 'POST', `/runs/${spec!.id}/move/cancel`, { moveId })).status, 200)
    return shown()
  }
  const first = await move('first', laptop)
  assert.ok(first?.id)
  assert.equal((await cancel(first.id))?.state, 'canceled')
  const second = await move('second', third)
  assert.ok(second?.id && second.id !== first.id)
  assert.deepEqual(await cancel(first.id), second)
  assert.equal((await cancel(second.id))?.state, 'canceled')
  const again = await move('third', laptop)
  assert.equal(again?.state, 'stopping')
  assert.equal((await cancel())?.state, 'canceled')
})
