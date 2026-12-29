import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rememberMilestone } from './milestones.ts'

const removed = { id: 'b', name: 'Bàn giao', date: 'Jan 19', done: true, count: 3, total: 3 }
const first = { ...removed, id: 'a' }
const last = { ...removed, id: 'c' }
const added = { ...removed, id: 'd' }
const before = [first, removed, last]

test('Undo restores a completed milestone between its edited neighbours', () => {
  const changed = { ...first, date: 'Jan 12', done: false }
  assert.deepEqual(rememberMilestone('list', before, removed).restore([changed, last, added]), [changed, removed, last, added])
  assert.deepEqual(rememberMilestone('list', before, removed).restore([last, added]), [removed, last, added])
  assert.deepEqual(rememberMilestone('list', before, removed).restore([first, added]), [first, removed, added])
})

test('Undo appends the milestone when both neighbours are gone', () => {
  assert.deepEqual(rememberMilestone('list', before, removed).restore([added]), [added, removed])
})

test('Undo leaves an already restored milestone alone', () => {
  const current = [{ ...removed, name: 'Review' }, last]
  assert.equal(rememberMilestone('list', before, removed).restore(current), current)
})

test('Two adjacent milestones return in order at the start, middle and end in either Undo order', () => {
  const original = [first, removed, last, added]
  for (const left of [0, 1, 2]) {
    for (const [a, b] of [[left, left + 1], [left + 1, left]] as const) {
      const one = original[a]!
      const two = original[b]!
      const afterOne = original.filter(item => item !== one)
      const afterTwo = afterOne.filter(item => item !== two)
      const undoOne = rememberMilestone('project', original, one)
      const closeOne = undoOne.onShow()
      const undoTwo = rememberMilestone('project', afterOne, two)
      const closeTwo = undoTwo.onShow()
      closeOne()
      closeTwo()
      assert.deepEqual(undoOne.restore(undoTwo.restore(afterTwo)), original)
      assert.deepEqual(undoTwo.restore(undoOne.restore(afterTwo)), original)
    }
  }
})
