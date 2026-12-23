import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { latestState } from './latestState.ts'

const attempt = (id: string, order: string, state: WorkAttempt['state']) => ({ id, order, state }) as WorkAttempt

test('the latest attempt is the one the order names, also with two attempts, a missing one or none', () => {
  const attempts = [attempt('a1', 'wor-1', 'failed'), attempt('a2', 'wor-1', 'running'), attempt('b1', 'wor-2', 'done')]
  const searched = (latestAttempt: string | null) => attempts.find(one => one.id === latestAttempt)?.state
  for (const latestAttempt of ['a1', 'a2', 'b1', 'gone', null]) assert.equal(latestState({ latestAttempt }, attempts), searched(latestAttempt), String(latestAttempt))
  assert.equal(latestState({ latestAttempt: 'a2' }, attempts), 'running')
  assert.equal(latestState({ latestAttempt: 'gone' }, attempts), undefined)
})
