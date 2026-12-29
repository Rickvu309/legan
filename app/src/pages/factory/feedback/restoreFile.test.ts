import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restoreFile } from './restoreFile.ts'

const file = (fileId: string) => ({ fileId, name: 'Ghi chú.txt', size: 14, text: 'plain', lineCount: 1, truncated: false })
const first = file('first')
const removed = file('removed')
const last = file('last')
const uploaded = file('uploaded')
const before = [first, removed, last]

test('Undo restores a feedback file in place and keeps a new upload with the same name', () => {
  assert.deepEqual(restoreFile(before, removed, [first, last, uploaded]), [first, removed, last, uploaded])
})

test('Undo appends the feedback file when both neighbours are gone', () => {
  assert.deepEqual(restoreFile(before, removed, [uploaded]), [uploaded, removed])
})

test('Undo leaves an already restored feedback file alone', () => {
  const current = [uploaded, { ...removed, name: 'Review.txt' }]
  assert.equal(restoreFile(before, removed, current), current)
})
