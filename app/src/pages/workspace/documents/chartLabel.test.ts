import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chartWords } from './chartLabel.ts'
import { slideFrom } from './deckSlides.ts'

const chart = (label: string, unit: string, title = 'Doanh thu') => chartWords(slideFrom({ layout: 'chart', title, chart: { label, unit, series: [] } }, 'c'))
const whole = (label: string, unit: string, value: number) => chart(label, unit).value(value)

test('a unit written as a word stands once in the chart label, and every value keeps it beside a bare number', () => {
  assert.equal(chart('Doanh thu', 'million VND').label, 'Doanh thu (million VND)')
  assert.deepEqual(whole('Doanh thu', 'million VND', 1234567.05), { number: '1.234.567,05', unit: '\u00a0million VND' })
  assert.deepEqual(whole('Doanh thu', '  tỷ đồng  ', 40), { number: '40', unit: '\u00a0tỷ đồng' })
  assert.equal(chart('Giá thuê', '₫').label, 'Giá thuê (₫)')
})

test('a unit written against its number stays on every value', () => {
  assert.equal(chart('Tăng trưởng', '%').label, 'Tăng trưởng')
  assert.deepEqual(whole('Tăng trưởng', '%', 12.5), { number: '12,5%', unit: '' })
  assert.deepEqual(whole('Tăng trưởng', '%', -12.5), { number: '\u221212,5%', unit: '' })
  assert.deepEqual(whole('Giá', '$', 40), { number: '$40', unit: '' })
  assert.deepEqual(whole('Lượt xem', 'k', 4), { number: '4k', unit: '' })
})

test('a value below zero keeps its minus on the bare number', () => {
  assert.deepEqual(whole('Lãi', 'million VND', -96.4), { number: '\u221296,4', unit: '\u00a0million VND' })
})

test('a chart without a unit names none, and a chart without a label shows its unit alone', () => {
  assert.equal(chart('Cups a day', '').label, 'Cups a day')
  assert.deepEqual(whole('Cups a day', '', 820), { number: '820', unit: '' })
  assert.equal(chart('', 'million VND').label, 'million VND')
  assert.equal(chart('', '').label, '')
})

test('a label that already names the unit does not name it twice', () => {
  for (const label of ['Revenue (million VND)', 'Revenue (Million  VND) by month', 'Revenue, million VND', 'Revenue in million VND', 'Revenue [million VND]', 'Revenue (unit: million VND)', 'million VND']) {
    assert.equal(chart(label, 'million VND').label, label)
  }
  assert.equal(chart('Đơn vị: tỷ đồng', 'tỷ đồng').label, 'Đơn vị: tỷ đồng')
  for (const label of ['Doanh thu - tỷ đồng', 'Doanh thu – tỷ đồng']) assert.equal(chart(label, 'tỷ đồng').label, label)
})

test('a label that only holds the same word still gets the unit', () => {
  assert.equal(chart('Số hợp đồng', 'đồng').label, 'Số hợp đồng (đồng)')
  assert.equal(chart('Hợp đồng theo quý', 'đồng').label, 'Hợp đồng theo quý (đồng)')
  assert.equal(chart('Hợp-đồng', 'đồng').label, 'Hợp-đồng (đồng)')
  assert.equal(chart('Cups', 'cups').label, 'Cups')
})

test('the bare number is written the way the slide writes it', () => {
  assert.equal(chart('Revenue', 'million VND', 'Sales reached 12.5 million').value(1234.5).number, '1,234.5')
  assert.equal(chart('Doanh thu', 'million VND', 'Đạt 12,5 triệu').value(1234.5).number, '1.234,5')
})
