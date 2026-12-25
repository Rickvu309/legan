import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { inThisOrder } from '../../platform/testing/index.ts'
import { bench } from './testing/router.ts'

async function waiting() {
  const base = await bench()
  const s = { ...base, accountId: base.person.accountId }
  const desk = await s.computer('Desk')
  const asked = await s.start({ sessionId: 'talk', kind: 'message', issueId: 'iss-1' })
  const [spec] = await s.claim(desk)
  assert.ok(spec)
  await s.finish(desk, asked.id, spec.leaseToken, { type: 'question', text: 'Which floor?' })
  return { ...s, desk, asked }
}

test('answers at the same moment: one sent twice gets its own run both times, a later one is told that a newer run has started, and one behind a stop is not taken', async () => {
  const s = await waiting()
  const answer = (requestId: string) => () => s.runs.answer(s.accountId, s.asked.id, { text: 'The third', requestId }).then(({ id }) => id, (error: { code: string }) => error.code)
  const held = (tx: Tx) => s.runs.stopTogether(tx, s.accountId, [s.asked.id], () => false)
  const [first, again, late] = await inThisOrder(s.platform, held, [answer('one'), answer('one'), answer('two')])
  assert.deepEqual([again, late], [first, 'run_superseded'])
  assert.deepEqual((await s.claim(s.desk)).map(spec => spec.id), [first])

  const other = await waiting()
  const [, behind] = await inThisOrder(other.platform, tx => other.runs.stopTogether(tx, other.accountId, [other.asked.id], () => false), [
    () => other.platform.db.tx(tx => other.runs.stopTogether(tx, other.accountId, [other.asked.id], () => true)),
    () => other.runs.answer(other.accountId, other.asked.id, { text: 'The third' }).catch((error: { code: string }) => error.code),
  ])
  assert.equal(behind, 'not_waiting')
  assert.deepEqual(await other.claim(other.desk), [])
})
