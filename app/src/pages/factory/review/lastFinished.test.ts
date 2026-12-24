import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { builtAgainSince, lastFinished } from './lastFinished.ts'

const at = (n: number, state: WorkAttempt['state']) => ({ n, state })
const first = at(1, 'done')

test('the last finished attempt can be decided when everything after it ended without a result', () => {
  for (const state of ['failed', 'stopped', 'lost'] as const) assert.equal(lastFinished(first, [first, at(2, state)]).newer, null, state)
  for (const state of ['queued', 'running', 'waiting_input', 'stopping', 'done'] as const) assert.equal(lastFinished(first, [first, at(2, state), at(3, 'failed')]).newer?.n, 2, state)
})

test('only an attempt whose computer lost contact may still come back', () => {
  const { mayReturn } = lastFinished(first, [first, at(2, 'lost'), at(3, 'failed')])
  assert.deepEqual(mayReturn.map(one => one.n), [2])
  assert.deepEqual(lastFinished(first, [first]), { newer: null, mayReturn: [] })
})

test('a decision was overtaken by a later build, until this attempt is the accepted one again', () => {
  const one = { ...first, id: 'a1' }
  const both = [one, { ...at(2, 'failed'), id: 'a2' }]
  assert.equal(builtAgainSince({ acceptedAttempt: null }, one, both), true)
  assert.equal(builtAgainSince({ acceptedAttempt: 'a1' }, one, both), false)
  assert.equal(builtAgainSince({ acceptedAttempt: null }, one, [one]), false)
})
