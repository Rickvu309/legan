import test from 'node:test'
import assert from 'node:assert/strict'
import type { Slide } from '../../../../../shared/index.ts'
import { changeLayout, slideFrom } from './deckSlides.ts'
import { withRowsBack, withSlideBack } from './deckUndo.ts'
import { splitTableSlide } from './tableEdits.ts'

const point = (id: string, title = id) => slideFrom({ layout: 'action', title, body: 'One\nTwo' }, id)
const ids = (slides: readonly Slide[] | null) => slides?.map(s => s.id)

test('Undo puts a deleted slide back behind the slide that stood before it', () => {
  const [a, b, c] = [point('a'), point('b'), point('c')]
  const typed = { ...c, title: 'c, by Friday' }
  assert.deepEqual(withSlideBack([a, typed], b, { after: 'a', at: 1 }), [a, b, typed])
  assert.deepEqual(ids(withSlideBack([c, a], b, { after: 'a', at: 1 })), ['c', 'a', 'b'])
  assert.deepEqual(ids(withSlideBack([b, c], a, { after: undefined, at: 0 })), ['a', 'b', 'c'])
  assert.deepEqual(ids(withSlideBack([c], b, { after: 'a', at: 1 })), ['c', 'b'])
  assert.deepEqual(ids(withSlideBack([a, b], b, { after: 'a', at: 1 })), ['a', 'b'])
})

const plan = slideFrom({ layout: 'table', title: 'Plan', notes: 'Say it', table: { columns: ['Item', 'Cost'], rows: [['a', '1'], ['b', '2'], ['c', '3']] } }, 'plan')
const moved = () => {
  const [kept, rest] = splitTableSlide(plan, 2, 'en')
  return { kept, next: { ...rest, id: 'next' } }
}

test('Undo joins the moved rows with the table as both are now', () => {
  const { kept, next } = moved()
  assert.deepEqual(withRowsBack([point('x'), kept, next], 'plan', next), [point('x'), plan])
  const here = { ...kept, table: { ...kept.table, rows: [['a', '10'], ['b', '2'], ['b2', '5']] } }
  const there = { ...next, notes: 'And this', table: { ...next.table, rows: [['c', '30'], ['d', '4']] } }
  const [joined, ...others] = withRowsBack([here, there], 'plan', next)!
  assert.deepEqual(others, [])
  assert.deepEqual(joined!.table!.rows, [['a', '10'], ['b', '2'], ['b2', '5'], ['c', '30'], ['d', '4']])
  assert.equal(joined!.notes, 'Say it\nAnd this')
})

test('Undo of moved rows keeps new headings, columns and a new title', () => {
  const { kept, next } = moved()
  const wider = { ...next, table: { columns: ['Item', 'Dollars', 'When'], rows: [['c', '3', 'May']] } }
  assert.deepEqual(withRowsBack([kept, wider], 'plan', next)![0]!.table, { columns: ['Item', 'Dollars', 'When'], rows: [['a', '1', ''], ['b', '2', ''], ['c', '3', 'May']] })
  const named = { ...next, title: 'What comes later', notes: 'Mine' }
  assert.deepEqual(withRowsBack([kept, named], 'plan', next), [plan, { ...named, table: { columns: ['Item', 'Cost'], rows: [['', '']] } }])
  assert.equal(withRowsBack([kept], 'plan', next), null)
  assert.equal(withRowsBack([kept, changeLayout(next, 'action')], 'plan', next), null)
})
