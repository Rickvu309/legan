import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RUN_NOTICE, RUN_STATES } from './states.ts'

test('every run state names the Inbox notice it writes, or says it writes none', () => {
  assert.deepEqual(Object.keys(RUN_NOTICE).toSorted(), RUN_STATES.toSorted())
  for (const state of RUN_STATES) assert.ok(RUN_NOTICE[state] === null || typeof RUN_NOTICE[state] === 'string', state)
})
