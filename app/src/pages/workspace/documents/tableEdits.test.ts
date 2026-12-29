import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Slide } from '../../../../../shared/index.ts'
import * as edits from './tableEdits.ts'
import { slideFrom } from './deckSlides.ts'

const table = () => ({ columns: ['Item', 'Plan', 'Actual'], rows: [['Cups', '1000', '1240'], ['Margin', '18%', '22%']] })

test('a table gains and loses rows, every row as wide as the headings', () => {
  assert.deepEqual(edits.withTableRow(table(), 2).rows, [['Cups', '1000', '1240'], ['Margin', '18%', '22%'], ['', '', '']])
  assert.deepEqual(edits.withTableRow(table(), 0).rows[0], ['', '', ''])
  assert.deepEqual(edits.withoutTableRow(table(), 0).rows, [['Margin', '18%', '22%']])
  assert.deepEqual(edits.movedTableRow(table(), 1, 0).rows, [['Margin', '18%', '22%'], ['Cups', '1000', '1240']])
})

test('a table gains and loses columns, in the headings and in every row', () => {
  assert.deepEqual(edits.withTableColumn(table(), 1), { columns: ['Item', '', 'Plan', 'Actual'], rows: [['Cups', '', '1000', '1240'], ['Margin', '', '18%', '22%']] })
  assert.deepEqual(edits.withoutTableColumn(table(), 2), { columns: ['Item', 'Plan'], rows: [['Cups', '1000'], ['Margin', '18%']] })
  assert.deepEqual(edits.movedTableColumn(table(), 2, 1), { columns: ['Item', 'Actual', 'Plan'], rows: [['Cups', '1240', '1000'], ['Margin', '22%', '18%']] })
})

test('a table stays within the limits the server keeps', () => {
  assert.equal(edits.TABLE_ROWS, 5000)
  assert.equal(edits.TABLE_COLUMNS, 50)
  const wide = { columns: Array(50).fill('h'), rows: [Array(50).fill('')] }
  assert.equal(edits.canAddColumn(wide), false)
  assert.equal(edits.canAddColumn(table()), true)
  assert.equal(edits.canAddRow({ columns: ['a'], rows: Array(5000).fill(['']) }), false)
  assert.equal(edits.canRemoveRow({ columns: ['a'], rows: [['x']] }), false)
  assert.equal(edits.canRemoveColumn({ columns: ['a'], rows: [['x']] }), false)
})

test('a deleted row or column goes back with its cells into the table as it is now', () => {
  const typed = { columns: ['Item', 'Plan', 'Actual'], rows: [['Margin', '18%', '22% now']] }
  assert.deepEqual(edits.withTableRow(typed, 0, ['Cups', '1000', '1240']).rows, [['Cups', '1000', '1240'], ['Margin', '18%', '22% now']])
  assert.deepEqual(edits.withTableRow(typed, 5, ['Cups']).rows, [['Margin', '18%', '22% now'], ['Cups', '', '']])
  const narrow = { columns: ['Item', 'Actual'], rows: [['Cups sold', '1240'], ['Margin', '22%']] }
  assert.deepEqual(edits.withTableColumn(narrow, 1, 'Plan', ['1000', '18%']), { columns: ['Item', 'Plan', 'Actual'], rows: [['Cups sold', '1000', '1240'], ['Margin', '18%', '22%']] })
  assert.deepEqual(edits.withTableColumn(narrow, 9, 'Note', ['a']), { columns: ['Item', 'Actual', 'Note'], rows: [['Cups sold', '1240', 'a'], ['Margin', '22%', '']] })
})

test('rows past a slide read as one row or many', () => {
  assert.equal(edits.rowsMore(1), '+1 row')
  assert.equal(edits.rowsMore(4), '+4 rows')
  assert.deepEqual([edits.rowsMore(1200), edits.pointsMore(1200), edits.pointsMore(1)], ['+1,200 rows', '+1,200 points', '+1 point'])
  assert.deepEqual([edits.counted(249950, 'cell'), edits.counted(1, 'cell'), edits.counted(5000, 'row')], ['249,950 cells', '1 cell', '5,000 rows'])
  assert.deepEqual([edits.rowsOver(1200), edits.rowsMove(1200)], ['1,200 rows aren’t on this slide.', 'Move 1,200 rows to a new slide'])
  assert.equal(edits.rowsOver(1), '1 row isn’t on this slide.')
  assert.equal(edits.rowsOver(3), '3 rows aren’t on this slide.')
})

test('splitting a table slide keeps the first rows and moves the rest to a continued slide, as the PowerPoint export does', () => {
  const slide = { id: 's1', layout: 'table' as const, title: 'Pilot plan', body: '', notes: 'Say why', source: 'Field survey', table: { columns: ['Item', 'Plan'], rows: [['a', '1'], ['b', '2'], ['c', '3']] } }
  const [kept, moved] = edits.splitTableSlide(slide, 2, 'en')
  assert.deepEqual(kept, { ...slide, table: { columns: ['Item', 'Plan'], rows: [['a', '1'], ['b', '2']] } })
  assert.deepEqual(moved, { ...slide, title: 'Pilot plan (continued)', notes: '', table: { columns: ['Item', 'Plan'], rows: [['c', '3']] } })
  assert.notEqual(moved.table.columns, slide.table.columns)
  assert.equal(edits.splitTableSlide(moved, 0, 'en')[1].title, 'Pilot plan (continued)')
  assert.equal(edits.splitTableSlide(moved, 0, 'vi')[1].title, 'Pilot plan (continued)')
  assert.equal(edits.splitTableSlide({ ...slide, title: 'Kế hoạch' }, 2, 'vi')[1].title, 'Kế hoạch (tiếp theo)')
  assert.equal(edits.rowsMove(1), 'Move 1 row to a new slide')
  assert.equal(edits.rowsMove(6), 'Move 6 rows to a new slide')
})

const slideOf = (id: string, title: string, columns = ['Item', 'Plan']): Slide => slideFrom({ layout: 'table', title, table: { columns, rows: [] } }, id)
const chainIds = (slides: Parameters<typeof edits.chainOf>[0], at: number) => edits.chainOf(slides, at).map(s => s.id)

test('a table slide and the slides that continue it form one chain, by the rule of the PowerPoint export', () => {
  const slides = [slideFrom({ layout: 'action', title: 'Intro' }, 'a'), slideOf('b', 'Plan'), slideOf('c', 'Plan (continued)'), slideOf('d', 'Plan (tiếp theo)'), slideOf('e', 'Plan (continued)', ['Item', 'Actual']), slideOf('f', 'Another table')]
  for (const at of [1, 2, 3]) assert.deepEqual(chainIds(slides, at), ['b', 'c', 'd'])
  assert.deepEqual(chainIds(slides, 0), ['a'])
  assert.deepEqual(chainIds(slides, 4), ['e'])
  assert.deepEqual(chainIds(slides, 5), ['f'])
  assert.deepEqual(chainIds(slides, 6), [])
})

test('a renamed, moved or parted slide leaves the chain, and a move taken back joins it again', () => {
  const [first, next, last] = [slideOf('a', 'Plan'), slideOf('b', 'Plan (continued)'), slideOf('c', 'Plan (continued)')]
  const between = slideFrom({ layout: 'action', title: 'Why' }, 'x')
  assert.deepEqual(chainIds([first, { ...next, title: 'New districts' }, last], 0), ['a'])
  assert.deepEqual(chainIds([first, { ...next, title: 'New districts' }, last], 2), ['c'])
  assert.deepEqual(chainIds([next, first], 0), ['b'])
  assert.deepEqual(chainIds([first, between, next], 0), ['a'])
  assert.deepEqual(chainIds([first, { id: 'p', title: 'Plan (continued)', notes: '', html: '' }, next], 0), ['a'])
  assert.deepEqual(chainIds([first, next, last], 1), ['a', 'b', 'c'])
})

test('a title typed with separate accents continues the same title typed with joined ones', () => {
  assert.deepEqual(chainIds([slideOf('a', 'Kế hoạch'.normalize('NFD')), slideOf('b', 'Kế hoạch (tiếp theo)')], 1), ['a', 'b'])
})
