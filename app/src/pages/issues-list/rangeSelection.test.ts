import test from 'node:test'
import assert from 'node:assert/strict'
import { extendRange, type RangeStep } from './rangeSelection.ts'

const ids = ['a', 'b', 'c', 'd', 'e']
const press = (steps: RangeStep[], current: string, selected: string[] = [], anchor: string | null = null) => {
  let now = { selected: new Set(selected), anchor, focus: current }
  for (const step of steps) now = extendRange({ ids, selected: now.selected, anchor: now.anchor, current: now.focus }, step)
  return [ids.filter(id => now.selected.has(id)).join(''), now.focus]
}

test('one step from an unselected row selects that row, the next step reaches the row beside it', () => {
  assert.deepEqual(press([1], 'b'), ['b', 'b'])
  assert.deepEqual(press([1, 1], 'b'), ['bc', 'c'])
  assert.deepEqual(press([-1, -1], 'b'), ['ab', 'a'])
})

test('first and last select from the highlighted row through the end of the list', () => {
  assert.deepEqual(press(['last'], 'b'), ['bcde', 'e'])
  assert.deepEqual(press(['first'], 'd'), ['abcd', 'a'])
})

test('the range turns around the row it started from', () => {
  assert.deepEqual(press(['last', -1], 'b'), ['bcd', 'd'])
  assert.deepEqual(press(['last', 'first'], 'b'), ['ab', 'a'])
  assert.deepEqual(press(['first', 'last'], 'b'), ['bcde', 'e'])
})

test('rows selected apart from the range stay selected', () => {
  assert.deepEqual(press(['last', -1, -1], 'c', ['a']), ['ac', 'c'])
})

test('a range whose first row left the list starts again at the highlighted row', () => {
  assert.deepEqual(press(['last'], 'd', ['d'], 'gone'), ['de', 'e'])
  assert.deepEqual(press(['first'], 'd', ['d'], 'gone'), ['abcd', 'a'])
})

test('a step past either end stays on the last row there', () => {
  assert.deepEqual(press([1], 'e', ['e'], 'e'), ['e', 'e'])
  assert.deepEqual(press([-1], 'a', ['a'], 'a'), ['a', 'a'])
})
