import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sinceOpening, startOf } from './shortList.ts'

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

const nine = upTo(9).map(String)

test('a tenth link keeps its place in the middle and stays visible after moving down', () => {
  const opened = sinceOpening(null, 'a', nine, false)
  const middle = [...nine.slice(0, 5), '10', ...nine.slice(5)]
  const linked = sinceOpening(opened, 'a', middle, false)
  assert.deepEqual([...linked.added], ['10'])
  assert.deepEqual(startOf(middle, 8, id => linked.added.has(id)), middle.slice(0, 8))
  const end = [...nine, '10']
  const moved = sinceOpening(linked, 'a', end, false)
  assert.deepEqual(startOf(end, 8, id => moved.added.has(id)), end)
})

test('links arriving in two steps during the first load belong to the opening list', () => {
  const partial = sinceOpening(null, 'a', nine.slice(0, 3), true)
  const loaded = sinceOpening(partial, 'a', nine, false)
  assert.equal(loaded.added.size, 0)
  assert.deepEqual([...sinceOpening(loaded, 'a', [...nine, '10'], false).added], ['10'])
})

test('opening another work order and coming back starts a new list each time', () => {
  const opened = sinceOpening(null, 'a', [], false)
  const linked = sinceOpening(opened, 'a', nine, false)
  const other = sinceOpening(linked, 'b', nine, false)
  assert.equal(other.added.size, 0)
  assert.equal(sinceOpening(other, 'a', [...nine, '10'], false).added.size, 0)
})

test('a link removed and added again stays visible after showing fewer rows', () => {
  const ids = [...nine, '10', '11', '12']
  const opened = sinceOpening(null, 'a', ids, false)
  const removed = sinceOpening(opened, 'a', ids.slice(0, 11), false)
  const restored = sinceOpening(removed, 'a', ids, false)
  const next = sinceOpening(restored, 'a', ids, true)
  assert.deepEqual([...restored.added], ['12'])
  assert.deepEqual([...next.added], ['12'])
  assert.deepEqual(startOf(ids, 8, id => next.added.has(id)), [...nine.slice(0, 8), '12'])
})

test('a different order of the same links adds nothing', () => {
  const opened = sinceOpening(null, 'a', nine, false)
  assert.equal(sinceOpening(opened, 'a', nine.toReversed(), false).added.size, 0)
})
