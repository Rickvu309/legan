import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pullState } from './pullState.ts'

test('a pull request says its state, and one in a state this page does not know says so', () => {
  assert.deepEqual((['open', 'merged', 'closed'] as const).map(state => pullState(state).words), ['Open', 'Merged', 'Closed'])
  assert.deepEqual(pullState('queued_there'), { words: 'Unknown state', tone: 'neutral' })
})
