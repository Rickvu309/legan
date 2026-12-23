import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dropAt } from './moves.ts'
import { placeRows, rowsIn } from './rows.ts'

const row = (id: string) => ({ id })
const groups = [
  { id: 'a', label: 'A', rows: [row('1'), row('2'), row('3')] },
  { id: 'b', label: 'B', rows: [row('4')], open: false },
  { id: 'c', label: 'C', rows: [], keepEmpty: true },
  { id: 'd', label: 'D', rows: [row('5')] },
]
const placed = placeRows(groups, each => each.id, 40)
const drop = (id: string, y: number, sorted = false) => dropAt(placed.sections, id, y, sorted, 40)

test('a row goes before the row whose upper half is under the pointer', () => {
  assert.deepEqual(drop('5', 38 + 45), { move: { id: '5', group: 'a', before: '2' }, line: 38 + 40, into: null })
  assert.deepEqual(drop('5', 38 + 118)?.move, { id: '5', group: 'a', before: null })
})

test('its own place is not a move', () => {
  assert.equal(drop('2', 38 + 42), null)
  assert.equal(drop('2', 38 + 78), null)
})

test('a closed and an empty group are lit up and take the row last', () => {
  for (const id of ['b', 'c']) {
    const y = placed.sections.find(section => section.group.id === id)!.top + 5
    assert.deepEqual(drop('1', y), { move: { id: '1', group: id, before: null }, line: null, into: id })
  }
})

test('while sorted only another group takes the row', () => {
  assert.equal(drop('1', 38 + 90, true), null)
  assert.deepEqual(drop('5', 38 + 90, true), { move: { id: '5', group: 'a', before: null }, line: null, into: 'a' })
})

test('a held row stays drawn outside the window, once and in order', () => {
  const rows = Array.from({ length: 100 }, (_, index) => row(String(index)))
  const { sections, list } = placeRows([{ id: 'all', rows }], each => each.id, 40)
  const drawn = rowsIn(sections[0]!, [400, 480], [list[90]!, list[2]!, list[90]!], 40).map(each => each.key)
  assert.deepEqual(drawn, ['2', '10', '11', '90'])
})
