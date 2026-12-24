import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { builtAgainSince, lastFinished, laterWords, stopWords } from './lastFinished.ts'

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

test('the review says how the later attempt ended, and what accepting would stop', () => {
  const target = { machineName: 'Studio Mac' } as WorkAttempt['target']
  assert.equal(laterWords(first, { ...at(2, 'failed'), target }), 'Attempt 2 failed. You can still accept attempt 1.')
  assert.equal(laterWords(first, { ...at(2, 'stopped'), target }), 'Attempt 2 was stopped. You can still accept attempt 1.')
  assert.equal(laterWords(first, { ...at(2, 'lost'), target }), 'Legan lost contact with Studio Mac during attempt 2. You can still accept attempt 1.')
  assert.equal(stopWords(first, []), null)
  assert.equal(stopWords(first, [at(2, 'lost')]), 'Accepting attempt 1 stops attempt 2, even if the computer reconnects.')
  assert.equal(stopWords(first, [at(2, 'lost'), at(3, 'lost')]), 'Accepting attempt 1 stops attempts 2 and 3, even if their computers reconnect.')
})
