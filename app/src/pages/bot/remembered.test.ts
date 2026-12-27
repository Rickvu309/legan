import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remembered } from './remembered.ts'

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
