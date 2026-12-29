import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restoreMilestone } from './milestones.ts'

const removed = { id: 'b', name: 'Bàn giao', date: 'Jan 19', done: true, count: 3, total: 3 }
const first = { ...removed, id: 'a' }
const last = { ...removed, id: 'c' }
const added = { ...removed, id: 'd' }
const before = [first, removed, last]

test('Undo restores a completed milestone between its edited neighbours', () => {
  const changed = { ...first, date: 'Jan 12', done: false }
  assert.deepEqual(restoreMilestone(before, removed, [changed, last, added]), [changed, removed, last, added])
  assert.deepEqual(restoreMilestone(before, removed, [last, added]), [removed, last, added])
  assert.deepEqual(restoreMilestone(before, removed, [first, added]), [first, removed, added])
})

test('Undo appends the milestone when both neighbours are gone', () => {
  assert.deepEqual(restoreMilestone(before, removed, [added]), [added, removed])
})

test('Undo leaves an already restored milestone alone', () => {
  const current = [{ ...removed, name: 'Review' }, last]
  assert.equal(restoreMilestone(before, removed, current), current)
})
