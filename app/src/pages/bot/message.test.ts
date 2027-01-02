import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getState, update } from '../../lib/store.ts'
import { typeMessage } from './message.ts'

test('an edit of a message takes the mark of Legan’s words away, and another draft keeps its own', () => {
  const other = { work: 'Plan', 'work:extras:unsent': '{"filled":"Plan"}' }
  update({ composerDrafts: { ...other, bot: 'Book the room', 'bot:extras:unsent': '{"sources":[],"quote":null,"filled":"Book the room"}' } })
  typeMessage('Book the big room')
  assert.deepEqual(getState().composerDrafts, { ...other, bot: 'Book the big room' })
})
