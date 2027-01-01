import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rememberFolder } from './restoreFolder.ts'

const first = { id: 'a', name: 'Projects', items: ['projects'] }
const removed = { id: 'b', name: 'Kế hoạch', items: ['issues', 'views', 'reviews'] }
const last = { id: 'c', name: 'Inbox', items: ['inbox'] }
const before = [first, removed, last]

test('Undo restores the folder and its contents beside a renamed folder', () => {
  const changed = { ...first, name: 'Plans' }
  assert.deepEqual(rememberFolder('list', before, removed).restore([changed, last]), [changed, removed, last])
})

test('Undo appends the folder when both neighbours are gone and keeps hidden items but leaves moved items in place', () => {
  const added = { id: 'd', name: 'Work', items: ['views'] }
  assert.deepEqual(rememberFolder('list', before, removed).restore([added]), [added, { ...removed, items: ['issues', 'reviews'] }])
})

test('Undo leaves an already restored folder alone', () => {
  const current = [{ ...removed, name: 'Review', items: ['reviews'] }]
  assert.equal(rememberFolder('list', before, removed).restore(current), current)
})
