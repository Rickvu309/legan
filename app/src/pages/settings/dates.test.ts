import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dayText } from './dates.ts'

const NOW = new Date(2027, 0, 2, 9)
const at = (year: number, month: number, day: number) => new Date(year, month, day, 12).toISOString()

test('a day of this year has no year, and a day of any other year says which', () => {
  assert.equal(dayText(at(2027, 0, 1), NOW), 'Jan 1')
  assert.equal(dayText(at(2026, 11, 31), NOW), 'Dec 31, 2026')
  assert.equal(dayText(at(2028, 0, 1), NOW), 'Jan 1, 2028')
  assert.equal(dayText(null, NOW), '')
})
