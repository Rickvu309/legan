import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startOf } from './shortList.ts'

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

test('a long list starts with its first rows', () => {
  assert.deepEqual(startOf(upTo(200), 3), [1, 2, 3])
})

test('a kept row stays in its own place and is there once', () => {
  assert.deepEqual(startOf(upTo(200), 3, n => n === 150 || n === 2 || n === 90), [1, 2, 3, 90, 150])
})

test('the rows a press adds are the rest of the whole list', () => {
  const rows = upTo(200)
  const start = startOf(rows, 3, n => n === 150)
  assert.equal(start.length + rows.filter(n => !start.includes(n)).length, 200)
})

test('a list with one row more than its start is whole', () => {
  assert.deepEqual(startOf(upTo(4), 3), [1, 2, 3, 4])
  assert.deepEqual(startOf(upTo(5), 3, n => n === 5), [1, 2, 3, 4, 5])
  assert.deepEqual(startOf(upTo(5), 3), [1, 2, 3])
})
