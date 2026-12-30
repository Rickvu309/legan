import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { fixedClock } from '../../platform/testing/index.ts'
import { createLimits } from './limits.ts'

test('a person has 600 calls in five minutes over all connections, and one busy connection takes only its own 300 of them', () => {
  const clock = fixedClock()
  const limit = createLimits({ clock })
  const [person, other] = [newId('acct'), newId('acct')]
  const [one, two, three] = [newId('grant'), newId('grant'), newId('grant')]
  const calls = (id: typeof one, who: typeof person, count: number) => Array.from({ length: count }, () => limit({ id, person: who })).filter(wait => wait === 0).length
  assert.equal(calls(one, person, 1000), 300)
  assert.equal(calls(two, person, 299), 299)
  clock.advance(100_500)
  assert.deepEqual([limit({ id: three, person }), limit({ id: three, person })], [0, 200])
  assert.equal(calls(newId('grant'), other, 300), 300)
  clock.advance(199_500)
  assert.equal(limit({ id: three, person }), 0)
})
