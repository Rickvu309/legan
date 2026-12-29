import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderedIndexes } from './renderedIndexes.ts'

test('a list that got shorter draws no row past its new end', () => {
  assert.deepEqual(renderedIndexes(300, [488, 500], []), [])
  assert.deepEqual(renderedIndexes(300, [296, 500], []), [296, 297, 298, 299])
})

test('pinned rows are drawn once and in order, and only while the list still has them', () => {
  assert.deepEqual(renderedIndexes(300, [488, 500], [299, 0, -1, 300, 499]), [0, 299])
  assert.deepEqual(renderedIndexes(500, [488, 491], [489, 2]), [2, 488, 489, 490])
})
