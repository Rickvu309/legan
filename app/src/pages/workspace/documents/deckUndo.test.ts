import test from 'node:test'
import assert from 'node:assert/strict'
import type { Slide, SlideLayout } from '../../../../../shared/index.ts'
import { changeLayout, layoutDrops, slideFrom } from './deckSlides.ts'
import { withLayoutBack, withRowsBack, withSlideBack } from './deckUndo.ts'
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

const chart = slideFrom({ layout: 'chart', title: 'Costs', body: 'March is the peak', source: 'Till', chart: { label: 'Costs', unit: '$', series: [{ label: 'March', value: 9500 }, { label: 'April', value: 6200 }] } }, 'chart')
const columns = slideFrom({ layout: 'twoColumn', title: 'Options', columns: [{ heading: 'Rent', text: 'Cheap\nFar' }, { heading: 'Buy', text: 'Near' }] }, 'columns')
const LAYOUTS: SlideLayout[] = ['title', 'section', 'action', 'chart', 'twoColumn', 'table']

test('Undo of a layout brings back exactly what was there', () => {
  for (const before of [chart, columns, plan]) {
    for (const layout of LAYOUTS) {
      const after = changeLayout(before, layout)
      assert.deepEqual(withLayoutBack(after, before, after), before, `${before.layout} to ${layout}`)
    }
  }
})

test('Undo of a layout keeps what was typed since', () => {
  const after = changeLayout(chart, 'action')
  const typed = { ...after, title: 'Costs fall', notes: 'Pause here', source: 'Bank', body: after.body.replace('March is the peak', 'March is the top') + '\nA new point' }
  assert.deepEqual(withLayoutBack(typed, chart, after), { ...chart, title: 'Costs fall', notes: 'Pause here', source: 'Bank', body: 'March is the top\nA new point' })
  const two = changeLayout(chart, 'twoColumn')
  const added = { ...two, columns: two.columns!.map((c, i) => i ? { ...c, text: c.text + '\nA new point' } : c) }
  assert.deepEqual(withLayoutBack(added, chart, two), { ...chart, body: 'March is the peak\nA new point' })
  const listed = changeLayout(plan, 'action')
  const cover = slideFrom({ layout: 'title', title: 'Plan', body: 'For the board' }, 'cover')
  const plain = changeLayout(cover, 'action')
  assert.deepEqual(withLayoutBack({ ...plain, source: 'Bank' }, cover, plain), { ...cover, body: 'For the board\nBank' })
  assert.deepEqual(withLayoutBack({ ...listed, body: listed.body + '\nA new point' }, plan, listed), { ...plan, notes: 'Say it\nA new point' })
})

test('Undo of a layout leaves a slide alone that got another layout since', () => {
  const after = changeLayout(chart, 'action')
  const again = changeLayout(after, 'table')
  assert.equal(withLayoutBack(again, chart, after), again)
})

test('only a change that drops or rewrites a chart, columns or a table is told', () => {
  assert.equal(layoutDrops(chart, 'action'), true)
  assert.equal(layoutDrops(columns, 'table'), true)
  assert.equal(layoutDrops(plan, 'action'), true)
  assert.equal(layoutDrops(chart, 'chart'), false)
  assert.equal(layoutDrops(point('a'), 'twoColumn'), false)
  assert.equal(layoutDrops(slideFrom({ layout: 'chart', title: 'New' }, 'n'), 'action'), false)
  assert.equal(layoutDrops(slideFrom({ layout: 'table', title: 'New' }, 'n'), 'action'), false)
})
