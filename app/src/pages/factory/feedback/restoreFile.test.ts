import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rememberFile } from './restoreFile.ts'

const file = (fileId: string) => ({ fileId, name: 'Ghi chú.txt', size: 14, text: 'plain', lineCount: 1, truncated: false })
const first = file('first')
const removed = file('removed')
const last = file('last')
const uploaded = file('uploaded')
const before = [first, removed, last]

test('Undo restores a feedback file in place and keeps a new upload with the same name', () => {
  assert.deepEqual(rememberFile('list', before, removed).restore([first, last, uploaded]), [first, removed, last, uploaded])
})

test('Undo appends the feedback file when both neighbours are gone', () => {
  assert.deepEqual(rememberFile('list', before, removed).restore([uploaded]), [uploaded, removed])
})

test('Undo leaves an already restored feedback file alone', () => {
  const current = [uploaded, { ...removed, name: 'Review.txt' }]
  assert.equal(rememberFile('list', before, removed).restore(current), current)
})

test('An open removal affects only its own feedback item and ends with its notice', () => {
  const close = rememberFile('one', before, removed).onShow()
  const after = [first, last]
  const current = [removed, first, uploaded]
  const other = rememberFile('two', after, last)
  assert.deepEqual(other.restore(current), [removed, first, last, uploaded])
  close()
  assert.deepEqual(rememberFile('one', after, last).restore(current), [removed, first, last, uploaded])
})
