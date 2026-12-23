import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockerWords, waitingWords } from './waiting.ts'

const blocker = { id: 'w', key: 'WO-4', name: 'Write the email' }

test('a delivered blocker says which pull request it waits for, and one that was closed says so', () => {
  assert.equal(waitingWords({ pull: null }), null)
  assert.equal(waitingWords({ pull: { number: 57, state: 'open' } }), 'Waiting for #57 to be merged')
  assert.equal(waitingWords({ pull: { number: 57, state: 'closed' } }), '#57 was closed without being merged')
  assert.equal(blockerWords({ ...blocker, pull: null }), 'Write the email WO-4')
  assert.equal(blockerWords({ ...blocker, pull: { number: 57, state: 'open' } }), 'Write the email WO-4. Waiting for #57 to be merged')
})
