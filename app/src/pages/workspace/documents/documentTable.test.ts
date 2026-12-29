import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asSlideTable, documentTableActions, opensCellMenu } from './documentTable.ts'
import type { Table } from './richText.ts'
import { TABLE_COLUMNS, TABLE_ROWS } from './tableEdits.ts'

const LINK = '<a href="https://example.com/ghe">Ghế</a>'
const COSTS = (): Table & { id: string } => ({ id: 't', rows: [['Mục', 'Ghi chú', 'Số tiền'], ['Bàn', '', '4.200.000 đ'], ['Ghế', 'Trả sau', '8.200.000 đ']], cellHtml: [[null, null, null], [null, null, null], [LINK, null, null]] })
type Act = ReturnType<typeof documentTableActions>

function after(run: (act: Act) => unknown, table: Table = COSTS()) {
  const written: [string[][], string][] = []
  run(documentTableActions(table, (next, row, column) => { written.push([next.rows, `${row},${column}`]) }))
  assert.ok(written.length <= 1)
  return written[0] ?? null
}

test('a row goes out, and the caret stands in the row that took its place', () => {
  assert.deepEqual(after(act => act.removeRow(0, 2)), [[['Mục', 'Ghi chú', 'Số tiền'], ['Ghế', 'Trả sau', '8.200.000 đ']], '1,2'])
  assert.deepEqual(after(act => act.removeRow(1, 0)), [[['Mục', 'Ghi chú', 'Số tiền'], ['Bàn', '', '4.200.000 đ']], '1,0'])
})

test('a column goes out of every row, its heading too', () => {
  assert.deepEqual(after(act => act.removeColumn(1, 0)), [[['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ'], ['Ghế', '8.200.000 đ']], '1,1'])
  assert.deepEqual(after(act => act.removeColumn(2, -1)), [[['Mục', 'Ghi chú'], ['Bàn', ''], ['Ghế', 'Trả sau']], '0,1'])
})

test('a row and a column come in where they were asked for, and the caret stands in them', () => {
  assert.deepEqual(after(act => act.addRow(1, 0)), [[['Mục', 'Ghi chú', 'Số tiền'], ['Bàn', '', '4.200.000 đ'], ['', '', ''], ['Ghế', 'Trả sau', '8.200.000 đ']], '2,0'])
  assert.deepEqual(after(act => act.addRow(0, 0))?.[0][1], ['', '', ''])
  assert.deepEqual(after(act => act.addColumn(1, 0)), [[['Mục', '', 'Ghi chú', 'Số tiền'], ['Bàn', '', '', '4.200.000 đ'], ['Ghế', '', 'Trả sau', '8.200.000 đ']], '1,1'])
})

test('a row and a column move, and the heading stays on top', () => {
  assert.deepEqual(after(act => act.moveRow(1, 0, 0)), [[['Mục', 'Ghi chú', 'Số tiền'], ['Ghế', 'Trả sau', '8.200.000 đ'], ['Bàn', '', '4.200.000 đ']], '1,0'])
  assert.deepEqual(after(act => act.moveColumn(2, 1, -1))?.[0][0], ['Mục', 'Số tiền', 'Ghi chú'])
  for (const step of [-1, 2]) assert.equal(after(act => act.moveRow(step < 0 ? 0 : 1, step, 0)), null)
  assert.equal(after(act => act.moveRow(-1, 0, 0)), null)
})

test('links and bold go with their cells', () => {
  let next: Table | undefined
  documentTableActions(COSTS(), table => { next = table }).moveRow(1, 0, 0)
  assert.deepEqual(next?.cellHtml, [[null, null, null], [LINK, null, null], [null, null, null]])
  documentTableActions(COSTS(), table => { next = table }).removeColumn(0, 0)
  assert.equal(next?.cellHtml, undefined)
})

test('the heading, the last row and the last column stay, and a table never grows past its limit', () => {
  const small: Table = { rows: [['Mục'], ['Bàn']] }
  assert.deepEqual([after(act => act.removeRow(0, 0), small), after(act => act.removeColumn(0, 0), small), after(act => act.removeRow(-1, 0))], [null, null, null])
  assert.equal(after(act => act.addRow(1, 0), { rows: Array.from({ length: TABLE_ROWS }, () => ['a']) }), null)
  assert.equal(after(act => act.addColumn(1, 0), { rows: [Array.from({ length: TABLE_COLUMNS }, () => 'a')] }), null)
})

test('the menu of a slide sees the first row as the heading', () => {
  assert.deepEqual(asSlideTable({ rows: [['Mục'], ['Bàn'], ['Ghế']] }), { columns: ['Mục'], rows: [['Bàn'], ['Ghế']] })
})

const asked = { keyboard: false, pointer: 'mouse', press: { pointer: 'mouse', selected: false }, selected: false, link: false }

test('a long press by touch keeps the menu of the browser, also where the browser only tells the touch when it begins', () => {
  assert.equal(opensCellMenu({ ...asked, pointer: 'touch' }), false)
  assert.equal(opensCellMenu({ ...asked, pointer: undefined, press: { pointer: 'touch', selected: false } }), false)
})

test('a right click opens the menu of the table, but not on selected words or on a link', () => {
  const selected = { ...asked, press: { pointer: 'mouse', selected: true }, selected: true }
  assert.deepEqual([asked, { ...asked, pointer: undefined, press: null }, selected, { ...selected, press: null }, { ...asked, link: true }].map(opensCellMenu), [true, true, false, false, false])
})

test('a word that the right click itself selected, as on a Mac, does not count, nor does a selection that the click ended', () => {
  assert.equal(opensCellMenu({ ...asked, selected: true }), true)
  assert.equal(opensCellMenu({ ...asked, press: { pointer: 'mouse', selected: true } }), true)
})

test('the keyboard opens the menu of the table everywhere in a cell', () => {
  assert.equal(opensCellMenu({ keyboard: true, pointer: undefined, press: { pointer: 'touch', selected: true }, selected: true, link: true }), true)
})
