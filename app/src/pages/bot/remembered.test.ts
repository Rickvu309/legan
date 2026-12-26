import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remembered, withEdits } from './remembered.ts'

const fact = (id: string, day: number) => ({ id, text: id, savedAt: `2026-12-${day}T10:00:00.000Z` })
const closed = (id: string, day: number, replacedBy: string | null) => ({ ...fact(id, day), closedAt: '2026-12-20T10:00:00.000Z', replacedBy })

test('a corrected fact keeps its place and its key, with every older version under it, newest first', () => {
  const before = remembered({ facts: [fact('a', 10), fact('b', 11), fact('c', 12)], closed: [] })
  assert.deepEqual(before.map(one => one.key), ['c', 'b', 'a'])
  const after = remembered({ facts: [fact('a', 10), fact('c', 12), fact('b3', 18)], closed: [closed('b2', 15, 'b3'), closed('b', 11, 'b2')] })
  assert.deepEqual(after.map(one => [one.key, one.now?.id, one.older.map(({ id }) => id)]), [['c', 'c', []], ['b', 'b3', ['b2', 'b']], ['a', 'a', []]])
})

test('an older version stays in the list when the newer one was deleted', () => {
  assert.deepEqual(remembered({ facts: [], closed: [closed('b2', 15, null), closed('b', 11, 'b2')] }).map(one => [one.key, one.now, one.older.map(({ id }) => id)]), [['b', null, ['b2', 'b']]])
})

test('a fact that is being corrected stays in its place until the correction ends', () => {
  const listOf = (...days: number[]) => remembered({ facts: days.map(day => fact(`f${day}`, day)), closed: [] })
  const keys = (rows: ReturnType<typeof listOf>) => rows.map(row => [row.key, row.now?.id])
  const before = listOf(10, 11, 12)
  const edit = { one: before[1]!, at: 1 }
  assert.deepEqual(keys(withEdits(before, before, [edit])), keys(before))
  assert.deepEqual(keys(withEdits(listOf(10, 12), listOf(10, 12), [edit])), [['f12', 'f12'], ['f11', 'f11'], ['f10', 'f10']])
  assert.deepEqual(keys(withEdits([], [], [edit])), [['f11', 'f11']])
  const longer = listOf(10, 11, 12, 13, 14)
  assert.deepEqual(keys(withEdits(longer.slice(0, 2), longer, [edit])), [['f14', 'f14'], ['f11', 'f11'], ['f13', 'f13']])
  assert.deepEqual(keys(withEdits(longer.slice(0, 1), longer, [edit, { one: before[2]!, at: 2 }])), [['f14', 'f14'], ['f11', 'f11'], ['f10', 'f10']])
  const changed = remembered({ facts: [fact('new', 15)], closed: [closed('f11', 11, 'new')] })
  assert.deepEqual(keys(withEdits(changed, changed, [edit])), [['f11', 'new']])
  const gone = remembered({ facts: [], closed: [closed('f11', 11, null)] })
  assert.deepEqual(keys(withEdits(gone, gone, [edit])), [['f11', 'f11']])
})
