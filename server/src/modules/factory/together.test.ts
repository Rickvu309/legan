import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupPresses } from './testing/presses.ts'

const ROUNDS = 12

test('a press of three builds is saved whole, and the computer’s request for work is answered', async () => {
  const s = await setupPresses()
  assert.equal((await s.call(s.person, 'PUT', `/machines/${s.desk.machineId}/at-once`, { atOnce: 4 })).status, 200)
  const orders = [await s.add(), await s.add(), await s.add()]
  assert.equal((await s.pressAll(orders)).body.press.started.length, 3)
  for (let round = 1; round <= ROUNDS; round++) {
    const specs = await s.desk.claim()
    assert.equal(specs.length, 3, `round ${round}`)
    for (const spec of specs) assert.equal(await s.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-session-1' }]), 200)
    await s.lose()
    await s.desk.claim()
    for (const id of orders) assert.equal(await s.stage(id), 'failed')
    const press = { open: true }
    const [pressed, asked] = await Promise.all([
      s.pressAll(round % 2 ? orders : orders.toReversed()).finally(() => { press.open = false }),
      s.desk.claim(),
      ...specs.map(async spec => {
        while (press.open) await s.platform.db.tx(tx => s.runs.explain(tx, s.person.accountId, spec.id, `round-${round}`, async () => ({ text: 'What went wrong.', attach: [] })))
      }),
    ])
    assert.deepEqual([pressed.status, pressed.body.press.started.length], [200, 3], `round ${round}: ${JSON.stringify(pressed.body)}`)
    assert.ok(Array.isArray(asked))
    for (const id of orders) assert.equal((await s.attemptOf(id, round + 1))?.order, id)
    s.platform.clock.advance(20_000)
  }
})
