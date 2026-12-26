import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownerNotice } from './ownerNotice.ts'

test('the notice about a document that has another owner by now names both people on one line', () => {
  const people = [{ id: 'ln', first: 'Linh' }, { id: 'bo', first: 'Bo' }]
  assert.equal(ownerNotice('ln', 'bo', people), 'Owner is Bo, not Linh')
  assert.equal(ownerNotice('ln', 'left', people), 'Owner is someone else, not Linh')
})
