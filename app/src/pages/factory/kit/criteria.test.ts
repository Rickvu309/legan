import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linesOf, moved, pasted, rowBelow, withLastEmpty, written } from './criteria.ts'

const ids = () => { let n = 0; return () => `n${++n}` }
const rows = (...texts: string[]) => texts.map((text, i) => ({ id: `c${i + 1}`, text }))

test('a pasted list becomes one criterion per line without its bullets, numbers and boxes', () => {
  assert.deepEqual(linesOf('- One\n* Two\r\n\n3. Three\n- [ ] Four\n[x] Năm\n2 hours pass\n-5 °C is refused'), ['One', 'Two', 'Three', 'Four', 'Năm', '2 hours pass', '-5 °C is refused'])
})

test('pasting into an empty row replaces it, and into a written row goes below it', () => {
  assert.deepEqual(pasted(rows('A', ''), 'c2', ['B', 'C'], ids()).rows.map(r => r.text), ['A', 'B', 'C'])
  assert.deepEqual(pasted(rows('A', 'D'), 'c1', ['B', 'C'], ids()).rows.map(r => r.text), ['A', 'B', 'C', 'D'])
})

test('there is always one empty row at the end, and it is never saved', () => {
  const shown = withLastEmpty(rows('A'), ids())
  assert.deepEqual(shown.map(r => r.text), ['A', ''])
  assert.equal(withLastEmpty(shown, ids()).length, 2)
  assert.deepEqual(written(shown), rows('A'))
})

test('enter goes to the empty row below, or makes one', () => {
  assert.equal(rowBelow(rows('A', ''), 'c1', ids()).focus, 'c2')
  assert.deepEqual(rowBelow(rows('A', 'B'), 'c1', ids()).rows.map(r => r.text), ['A', '', 'B'])
})

test('a moved criterion keeps its id and stops at both ends', () => {
  assert.deepEqual(moved(rows('A', 'B', ''), 'c1', 1)?.map(r => r.id), ['c2', 'c1'])
  assert.equal(moved(rows('A', 'B', ''), 'c2', 1), null)
  assert.equal(moved(rows('A', 'B'), 'c1', -1), null)
})
