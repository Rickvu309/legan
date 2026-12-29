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
