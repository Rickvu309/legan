import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffTables } from './tableChange.ts'

const HEAD = ['Mục', 'Số tiền']
const COSTS = [HEAD, ['Bàn', '4.200.000 đ'], ['Ghế', '7.500.000 đ'], ['Đèn', '900.000 đ']]
const changesOf = (before: string[][], after: string[][]) => diffTables(before, after).flatMap((row, at) => row.flatMap(({ kind, text }) => (kind === 'same' ? [] : [[at, kind, text]])))
const textsOf = (before: string[][], after: string[][]) => diffTables(before, after).map(row => row.map(cell => cell.text))

test('one new amount marks its own cell, with the old amount and the new one', () => {
  const after = COSTS.map(row => (row[0] === 'Ghế' ? ['Ghế', '8.200.000 đ'] : row))
  assert.deepEqual(changesOf(COSTS, after), [[2, 'changed', '8.200.000 đ']])
  assert.deepEqual(diffTables(COSTS, after)[2]![1]!.parts, [{ kind: 'del', text: '7.500.000' }, { kind: 'ins', text: '8.200.000' }, { kind: 'same', text: ' đ' }])
})

test('a row that came in or went out in the middle leaves the other rows unmarked', () => {
  const without = COSTS.filter(row => row[0] !== 'Bàn')
  assert.deepEqual(changesOf(without, COSTS), [[1, 'added', 'Bàn'], [1, 'added', '4.200.000 đ']])
  assert.deepEqual(changesOf(COSTS, without), [[1, 'removed', 'Bàn'], [1, 'removed', '4.200.000 đ']])
})

test('a column that came in or went out marks only its own cells, and every row keeps one width', () => {
  const noted = COSTS.map((row, r) => [row[0]!, r ? 'Trả sau' : 'Ghi chú', row[1]!])
  assert.deepEqual(changesOf(COSTS, noted), noted.map((row, r) => [r, 'added', row[1]]))
  assert.deepEqual(changesOf(noted, COSTS), noted.map((row, r) => [r, 'removed', row[1]]))
  assert.deepEqual(textsOf(noted, COSTS), noted)
})

test('a new row together with a new column keeps the table square', () => {
  const after = [['Mục', 'Số tiền', 'Hạn'], ['Bàn', '4.200.000 đ', '05/01'], ['Ghế', '7.500.000 đ', '06/01'], ['Tủ', '3.000.000 đ', '07/01'], ['Đèn', '900.000 đ', '08/01']]
  const rows = diffTables(COSTS, after)
  assert.deepEqual(rows.map(row => row.map(cell => cell.text)), after)
  assert.deepEqual(rows.map(row => row.map(cell => cell.kind)), [
    ['same', 'same', 'added'], ['same', 'same', 'added'], ['same', 'same', 'added'], ['added', 'added', 'added'], ['same', 'same', 'added'],
  ])
})

test('a changed table names the cell of the table it belongs to', () => {
  const after = [HEAD, ['Tủ', '3.000.000 đ'], ...COSTS.slice(2)]
  for (const cell of diffTables(COSTS, after).flat()) assert.equal((cell.kind === 'removed' ? COSTS : after)[cell.row]?.[cell.column], cell.text)
})

test('the same table has nothing marked', () => {
  assert.deepEqual(changesOf(COSTS, COSTS), [])
  assert.deepEqual(changesOf([['', ''], ['', '']], [['', ''], ['', '']]), [])
})

test('Vietnamese cells keep their place across storage forms and inserted rows', () => {
  const before = COSTS.map(row => row.map(text => text.normalize('NFD')))
  assert.deepEqual(changesOf(before, [...COSTS, ['Tủ', '20']]), [[4, 'added', 'Tủ'], [4, 'added', '20']])
})
