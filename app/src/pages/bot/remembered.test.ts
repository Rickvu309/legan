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

const listOf = (...days: number[]) => remembered({ facts: days.map(day => fact(`f${day}`, day)), closed: [] })
const rows = (list: ReturnType<typeof remembered>) => list.map(row => [row.key, row.now?.id])
const [f12, f11, f10] = listOf(10, 11, 12) as [ReturnType<typeof remembered>[number], ReturnType<typeof remembered>[number], ReturnType<typeof remembered>[number]]

test('a list with nothing being corrected stays as it is', () => {
  assert.deepEqual(withEdits(listOf(10, 11, 12), listOf(10, 11, 12), []), listOf(10, 11, 12))
})

test('a fact that is being corrected keeps its place', () => {
  assert.deepEqual(rows(withEdits(listOf(10, 12), listOf(10, 12), [{ one: f11, at: 1 }])), [['f12', 'f12'], ['f11', 'f11'], ['f10', 'f10']])
  assert.deepEqual(rows(withEdits([], [], [{ one: f11, at: 1 }])), [['f11', 'f11']])
})

test('a fact that is being corrected stays in the short list', () => {
  const longer = listOf(10, 11, 12, 13, 14)
  assert.deepEqual(rows(withEdits(longer.slice(0, 2), longer, [{ one: f11, at: 1 }])), [['f14', 'f14'], ['f11', 'f11'], ['f13', 'f13']])
  assert.deepEqual(rows(withEdits(longer.slice(0, 1), longer, [{ one: f11, at: 1 }, { one: f10, at: 2 }])), [['f14', 'f14'], ['f11', 'f11'], ['f10', 'f10']])
  assert.deepEqual(rows(withEdits(longer, longer, [{ one: f12, at: 0 }])), rows(longer))
})

test('a fact that is being corrected shows its newest version, or the one it had', () => {
  const changed = remembered({ facts: [fact('new', 15)], closed: [closed('f11', 11, 'new')] })
  assert.deepEqual(withEdits(changed, changed, [{ one: f11, at: 1 }]), changed)
  const ended = remembered({ facts: [], closed: [closed('f11', 11, null)] })
  assert.deepEqual(rows(withEdits(ended, ended, [{ one: f11, at: 1 }])), [['f11', 'f11']])
})

test('a fact that is being corrected shows once, under the same key', () => {
  const [one] = remembered({ facts: [fact('b2', 15)], closed: [closed('b', 11, 'b2')] })
  const left = remembered({ facts: [fact('a', 10), fact('b2', 15)], closed: [] })
  assert.deepEqual(rows(withEdits(left, left, [{ one: one!, at: 0 }])), [['b', 'b2'], ['a', 'a']])
})
