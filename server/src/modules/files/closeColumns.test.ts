import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tabled, type Line } from './pdfTables.ts'

test('each cell of a wide table in a PDF is compared only with the columns beside it', () => {
  const [wide, rows] = [99, 10]
  const lines = Array.from({ length: rows }, (_, row): Line => {
    const items = Array.from({ length: wide }, (__, n) => ({ str: `r${row}c${n}`, width: 20, height: 10, transform: [10, 0, 0, 10, n * 100 + (n % 3) * 7, 700 - row * 14] }))
    return { text: items.map(({ str }) => str).join(' '), items, whole: true }
  })
  const { columns } = tabled(lines, null)
  assert.equal(columns?.length, wide)
  let compared = 0
  const { texts } = tabled(lines, columns.map(column => {
    let { edges } = column
    return { ...column, get edges() { compared++; return edges }, set edges(next) { edges = next } }
  }))
  assert.deepEqual(texts, lines.map(({ items }) => items.map(({ str }) => str).join('\t')))
  assert.ok(compared <= 3 * wide * rows, `${compared} comparisons for ${wide * rows} cells`)
})

test('a cell whose pieces step back keeps its column in a PDF', () => {
  const lines = Array.from({ length: 3 }, (_, row): Line => {
    const piece = (str: string, left: number, width: number) => ({ str, width, height: 10, transform: [10, 0, 0, 10, left, 700 - row * 14] })
    return { text: `day ${row} abc sum`, items: [piece(`day ${row}`, 60, 20), piece('a', 200, 2), piece('b', 192, 1), piece('c', 184, 1), piece('sum', 330, 20)], whole: true }
  })
  assert.deepEqual(tabled(lines, null).texts, ['day 0\tabc\tsum', 'day 1\tabc\tsum', 'day 2\tabc\tsum'])
})

const placed = (row: number, ...cells: [str: string, left: number, width: number, height: number][]): Line => ({
  text: cells.map(([str]) => str).join(' '), whole: true,
  items: cells.map(([str, left, width, height]) => ({ str, width, height, transform: [height, 0, 0, height, left, 760 - row * 7] })),
})
const letters = (text: string) => text.replace(/\s+/g, '')

test('a line of a PDF with one very large word keeps all its words', () => {
  const small = (row: number) => placed(row, ['c', 10, 1, 3], ['d', 13.4, 1, 3])
  const lines = [placed(0, ['a', 10, 1, 3], ['b', 13.4, 1, 3], ['TOTAL', 100, 100, 24]), small(1), small(2)]
  assert.deepEqual(tabled(lines, null).texts, ['a b TOTAL', 'c d', 'c d'])
})

test('no line of a PDF loses a letter to a table, whatever the sizes of its letters', () => {
  let seed = 7
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  let tables = 0
  let columns: ReturnType<typeof tabled>['columns'] = null
  for (let page = 0; page < 5000; page++) {
    const stops = Array.from({ length: 3 + pick(4) }, () => 4 + pick(60)).map((_, n, gaps) => gaps.slice(0, n + 1).reduce((sum, gap) => sum + gap, 0))
    const lines = Array.from({ length: 3 + pick(4) }, (_, row) => placed(row, ...stops.filter(() => pick(5)).map((left, n): [string, number, number, number] => [`r${row}c${n}`, left, 1 + pick(6), [3, 3, 3, 10, 24, 70][pick(6)]!])))
    const read = tabled(lines, columns)
    columns = pick(2) ? read.columns : null
    if (read.texts.some(text => text.includes('\t'))) tables++
    assert.deepEqual(read.texts.map(letters), lines.map(({ text }) => letters(text)), `page ${page}`)
  }
  assert.ok(tables > 500, `${tables} pages with a table`)
})
