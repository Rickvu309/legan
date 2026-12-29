import test from 'node:test'
import assert from 'node:assert/strict'
import { pastedCells, pastedPoints, withCells, withPoints, withoutCells, withoutPoints } from './slidePaste.ts'
import { TABLE_COLUMNS, TABLE_ROWS } from './tableEdits.ts'

test('a pasted list is one point per line, without its marks and empty lines', () => {
  assert.deepEqual(pastedPoints('• Rent\r\n' + String.fromCharCode(0xb7) + '\tBeans\r\n\r\n- Two people\r\n'), ['Rent', 'Beans', 'Two people'])
  for (const mark of [0x2022, 0x25cf, 0x25aa, 0x25e6, 0x2023, 0xb6, 0xb7, 0xb8, 0x2013]) {
    const sign = String.fromCharCode(mark)
    assert.deepEqual(pastedPoints(`${sign} Rent\n${sign}\tBeans`), ['Rent', 'Beans'], mark.toString(16))
  }
  assert.deepEqual(pastedPoints('-5% in March\n1. Open'), ['-5% in March', '1. Open'])
  assert.equal(pastedPoints('Rent'), null)
  assert.equal(pastedPoints('Rent\n'), null)
})

test('a list pasted inside a point splits that point', () => {
  const { lines, added } = withPoints(['Before', 'We need now', 'After'], 1, 8, 11, ['Rent', 'Beans'])
  assert.deepEqual(lines, ['Before', 'We need Rent', 'Beans', 'After'])
  assert.deepEqual(withoutPoints(lines, 1, added, 'We need now'), ['Before', 'We need now', 'After'])
})

test('taking a pasted list back keeps what was typed in other points since', () => {
  const { added } = withPoints([''], 0, 0, 0, ['Rent', 'Beans'])
  assert.deepEqual(withoutPoints(['New first', 'Rent', 'Beans', 'New last'], 0, added, ''), ['New first', '', 'New last'])
  assert.equal(withoutPoints(['Rent for March', 'Beans'], 0, added, ''), null)
})

test('cells of a sheet keep their rows and columns, also with a line break or a quote inside', () => {
  assert.deepEqual(pastedCells('Rent\t3000\r\nBeans\t800\r\n'), [['Rent', '3000'], ['Beans', '800']])
  assert.deepEqual(pastedCells('"Rent\nper month"\t3000\n"The ""good"" beans"\t\n'), [['Rent per month', '3000'], ['The "good" beans', '']])
  assert.deepEqual(pastedCells('"Rent"\t5" pipe'), [['"Rent"', '5" pipe']])
  assert.deepEqual(pastedCells('Rent\nBeans'), [['Rent'], ['Beans']])
  assert.equal(pastedCells('Rent\n'), null)
  assert.equal(pastedCells(''), null)
})

const table = { columns: ['Item', 'Plan'], rows: [['Cups', '10'], ['Milk', '20']] }

test('pasted cells fill from the cursor and add the rows and columns they need', () => {
  const { table: next, kept, cut } = withCells(table, [['a', 'b'], ['c', 'd']], 1, 1)
  assert.deepEqual(next, { columns: ['Item', 'Plan', ''], rows: [['Cups', '10', ''], ['Milk', 'a', 'b'], ['', 'c', 'd']] })
  assert.deepEqual([kept, cut], [4, 0])
  assert.deepEqual(withoutCells(next, next, table), table)
})

test('cells pasted on a heading fill the headings first', () => {
  assert.deepEqual(withCells(table, [['Cost', 'Plan'], ['Rent', '5']], -1, 0).table, { columns: ['Cost', 'Plan'], rows: [['Rent', '5'], ['Milk', '20']] })
})

test('taking pasted cells back keeps what was typed since', () => {
  const next = withCells(table, [['a', 'b'], ['c', 'd']], 1, 1).table
  const typed = { ...next, rows: [['Cups', '99', ''], ['Milk', 'a', 'b'], ['New', 'c', 'd']] }
  assert.deepEqual(withoutCells(typed, next, table), { columns: ['Item', 'Plan'], rows: [['Cups', '99'], ['Milk', '20'], ['New', '']] })
})

test('cells past the largest table are counted as left out', () => {
  const wide = withCells(table, [Array.from({ length: TABLE_COLUMNS }, () => 'x')], 0, 1)
  assert.deepEqual([wide.table.columns.length, wide.kept, wide.cut], [TABLE_COLUMNS, TABLE_COLUMNS - 1, 1])
  const tall = withCells(table, Array.from({ length: TABLE_ROWS }, () => ['x']), 1, 0)
  assert.deepEqual([tall.table.rows.length, tall.kept, tall.cut], [TABLE_ROWS, TABLE_ROWS - 1, 1])
})
