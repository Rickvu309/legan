import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LIST_GIVES_WAY, fitColumns } from './projectColumns.ts'

const columns = [
  { key: 'name' }, { key: 'health', width: 56 }, { key: 'priority', width: 68 }, { key: 'lead', width: 60 },
  { key: 'target', width: 93 }, { key: 'issues', width: 63 }, { key: 'status', width: 56 },
]
const keys = (width: number) => fitColumns(columns, width, LIST_GIVES_WAY).map(c => c.key)

test('keeps every column while the name has its room', () => {
  assert.deepEqual(keys(1440), ['name', 'health', 'priority', 'lead', 'target', 'issues', 'status'])
  assert.deepEqual(keys(0), ['name', 'health', 'priority', 'lead', 'target', 'issues', 'status'])
})

test('drops the least useful column first as the width shrinks, and the name never', () => {
  assert.deepEqual(keys(560), ['name', 'health', 'priority', 'lead', 'target', 'status'])
  assert.deepEqual(keys(470), ['name', 'health', 'priority', 'lead', 'status'])
  assert.deepEqual(keys(390), ['name', 'health', 'priority', 'status'])
  assert.deepEqual(keys(320), ['name', 'health', 'status'])
  assert.deepEqual(keys(200), ['name'])
})

test('a column the order does not name stays', () => {
  assert.deepEqual(fitColumns([{ key: 'name' }, { key: 'x', width: 500 }], 320, ['y']).map(c => c.key), ['name', 'x'])
})
