import assert from 'node:assert/strict'
import test from 'node:test'
import { cellAt, cellId, cellRuns, tabbedCells, withBlock, withCell, withColumn, withRow } from './tableCells.ts'
import { htmlToBlocks, markdownToBlocks, textOf, toHtml } from './richText.ts'
import type { Table } from './richText.ts'

const link = (n: number) => `<a href="https://nguon.vn/${n}">Xem nguồn</a>`
const table = (): Table & { id: string } => ({ id: 't', rows: [['Hãng', 'Nguồn'], ['Sao Mai', 'Xem nguồn'], ['Bến Lức', 'Xem nguồn']], cellHtml: [[null, null], ['<b>Sao</b> Mai', link(1)], [null, link(2)]] })
const plain = (cells: string[][]) => cells.map(row => row.map(text => (text ? [{ text }] : [])))

test('an edit to one cell keeps the links and bold text of the others', () => {
  const next = withCell(table(), 2, 0, [{ text: 'Bến Lức 2' }])
  assert.deepEqual(next, { ...table(), rows: [['Hãng', 'Nguồn'], ['Sao Mai', 'Xem nguồn'], ['Bến Lức 2', 'Xem nguồn']] })
})

test('a new row or column grows both grids together', () => {
  for (const next of [withRow(table()), withColumn(table())]) {
    assert.deepEqual(next.cellHtml!.map(row => row.length), next.rows.map(row => row.length))
    assert.equal(next.cellHtml![2]![1], link(2))
  }
})

test('a table with no formatting left stores no second grid', () => {
  const next = withCell({ rows: [['a']], cellHtml: [['<b>a</b>']] }, 0, 0, [{ text: 'a' }])
  assert.deepEqual(next, { rows: [['a']] })
})

test('formatting counts only when its text is the cell’s, and never when its grid is larger than the rows', () => {
  const stale = cellRuns({ ...table(), rows: [['Hãng', 'Nguồn'], ['Sao Mai', 'Chưa có nguồn'], ['Bến Lức', 'Xem nguồn']] })
  assert.deepEqual(stale(1, 1), [{ text: 'Chưa có nguồn' }])
  assert.equal(toHtml(stale(2, 1)), link(2))
  const larger = cellRuns({ ...table(), rows: table().rows.slice(0, 2) })
  assert.deepEqual(larger(1, 1), [{ text: 'Xem nguồn' }])
})

test('cells pasted from a spreadsheet fill the table from the cursor and grow it', () => {
  const grid = tabbedCells('Quý I\t1.200\r\nQuý II\t1.450\r\nQuý III\t\r\n')!
  assert.deepEqual(grid, plain([['Quý I', '1.200'], ['Quý II', '1.450'], ['Quý III', '']]))
  const next = withBlock(table(), 1, 1, grid)
  assert.deepEqual(next.rows, [['Hãng', 'Nguồn', ''], ['Sao Mai', 'Quý I', '1.200'], ['Bến Lức', 'Quý II', '1.450'], ['', 'Quý III', '']])
  assert.equal(next.cellHtml![1]![0], '<b>Sao</b> Mai')
  assert.equal(tabbedCells('một dòng'), null)
})

test('a pasted table keeps the links and bold text of its cells', () => {
  const html = '<table><tr><th>Hãng</th><th>Nguồn</th></tr><tr><td><b>Sao</b> Mai </td><td>\n <a href="https://nguon.vn/1">Xem nguồn</a></td></tr></table>'
  const want = { type: 'table', rows: [['Hãng', 'Nguồn'], ['Sao Mai', 'Xem nguồn']], cellHtml: [[null, null], ['<b>Sao</b> Mai', link(1)]] }
  assert.deepEqual(htmlToBlocks(html), [want])
  assert.deepEqual(markdownToBlocks('| Hãng | Nguồn |\n| --- | --- |\n| **Sao** Mai | [Xem nguồn](https://nguon.vn/1) |'), [want])
})

test('merged cells in a pasted table keep every other cell in its own column', () => {
  const html = '<table><tr><th rowspan="2">Hãng</th><th colspan="2">Doanh thu</th></tr><tr><th>2025</th><th>2026</th></tr><tr><td>Sao Mai</td><td>10</td><td>12</td></tr><tr><td colspan="2" rowspan="2">Gộp</td><td>1</td></tr><tr><td>2</td></tr></table>'
  assert.deepEqual(htmlToBlocks(html), [{ type: 'table', rows: [['Hãng', 'Doanh thu', ''], ['', '2025', '2026'], ['Sao Mai', '10', '12'], ['Gộp', '', '1'], ['', '', '2']] }])
})

test('a row that a merge covers whole stays as an empty row, and a wild span is capped', () => {
  assert.deepEqual(htmlToBlocks('<table><tr><td rowspan="2">a</td></tr><tr></tr><tr><td>b</td></tr></table>'), [{ type: 'table', rows: [['a'], [''], ['b']] }])
  const [wild] = htmlToBlocks('<table><tr><td colspan="999999999" rowspan="0">a</td></tr></table>') as { rows: string[][] }[]
  assert.equal(wild!.rows[0]!.length, 50)
})

test('bold set on a cell, a row or a spreadsheet class reaches the text', () => {
  const html = '<style>.xl65 {mso-style-parent:style0; font-weight:700;}</style><table><tr><td style="font-weight:bold">a</td><td>b</td></tr><tr style="font-weight:700"><td>c</td><td style="font-weight:400">d</td></tr><tr><td class=xl65>e</td><td class="xl1">f</td></tr></table>'
  assert.deepEqual(htmlToBlocks(html), [{ type: 'table', rows: [['a', 'b'], ['c', 'd'], ['e', 'f']], cellHtml: [['<b>a</b>', null], ['<b>c</b>', null], ['<b>e</b>', null]] }])
})

test('a tag left open in one cell does not format the next', () => {
  const [pasted] = htmlToBlocks('<table><tr><td><b>a</td><td>b</td></tr></table>')
  assert.deepEqual(pasted, { type: 'table', rows: [['a', 'b']], cellHtml: [['<b>a</b>', null]] })
})

test('a cell’s id leads back to its table, row and column', () => {
  assert.deepEqual(cellAt(cellId('b12', 3, 0)), { table: 'b12', row: 3, column: 0 })
  assert.equal(cellAt('b12'), null)
  assert.equal(textOf(cellRuns(table())(9, 9)), '')
})

test('pasted Markdown tables keep blank rows and dash placeholders below the header divider', () => {
  const source = '| Plan | Actual |\n| :--- | ---: |\n| 10 | 12 |\n| - | - |\n| | |\n| 20 | 18 |'
  assert.deepEqual(markdownToBlocks(source), [{ type: 'table', rows: [['Plan', 'Actual'], ['10', '12'], ['-', '-'], ['', ''], ['20', '18']] }])
})

test('escaped pipes stay inside the pasted Markdown cell', () => {
  const source = '| Product | Cost |\n| --- | --- |\n| A \\| B | 12 |'
  assert.deepEqual(markdownToBlocks(source), [{ type: 'table', rows: [['Product', 'Cost'], ['A | B', '12']] }])
})
