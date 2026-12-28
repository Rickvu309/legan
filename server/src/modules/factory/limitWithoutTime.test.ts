import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { setupPresses } from './testing/presses.ts'

const HOUR = 60 * 60_000

async function stoppedAtLimit(resetsInMs: number | null) {
  const limitHold = new Set([newId('acct')])
  const s = await setupPresses({ limitHold })
  limitHold.add(s.person.accountId)
  assert.equal((await s.call(s.person, 'PUT', `/machines/${s.desk.machineId}/at-once`, { atOnce: 1 })).status, 200)
  const orders = [await s.add(), await s.add()]
  assert.deepEqual((await s.pressAll(orders, { anyway: true })).body.press.started, orders)
  const [spec] = await s.desk.claim()
  assert.ok(spec)
  const resetsAt = resetsInMs === null ? null : new Date(s.platform.clock.now().getTime() + resetsInMs).toISOString()
  assert.equal(await s.desk.report(spec, [{ seq: 1, type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit', limit: resetsAt ? { resetsAt } : {} }]), 200)
  for (let i = 0; i < 5; i++) await s.runs.sweep()
  const attempt = await s.attemptOf(orders[1]!)
  const run = await s.runs.get(s.person.accountId, attempt!.run as typeof spec.id)
  return { hold: attempt?.hold, said: run?.queuedReason ?? '', cause: run?.queuedCause, resetsAt }
}

test('work that waits at a limit without a time has no time and says that Legan doesn’t know when the limit ends', async () => {
  const { hold, said, cause } = await stoppedAtLimit(null)
  assert.deepEqual([cause, hold?.waits, hold?.resetsAt], ['plan_limit', 'go_on', null])
  assert.match(said, /Go on/)
  assert.match(said, /doesn’t (?:say|know) when/)
})

test('work that waits at a limit with a time never says that the time isn’t known', async () => {
  for (const inMs of [HOUR, 8 * HOUR]) {
    const { hold, said, resetsAt } = await stoppedAtLimit(inMs)
    assert.equal(hold?.resetsAt, resetsAt)
    assert.doesNotMatch(said, /doesn’t (?:say|know) when/)
  }
})
