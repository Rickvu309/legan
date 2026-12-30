import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarDays, dayGroup, dayText, whenText } from './calendar.ts'

const local = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()

test('days count calendar days, not 24-hour spans', () => {
  assert.equal(calendarDays(local(2026, 12, 16, 23, 50), local(2026, 12, 17, 0, 10)), 1)
  assert.equal(calendarDays(local(2026, 12, 17, 0, 5), local(2026, 12, 17, 23, 55)), 0)
  assert.equal(calendarDays(local(2026, 11, 17), local(2026, 12, 17)), 30)
})

test('days run across the new year', () => {
  assert.equal(calendarDays(local(2026, 12, 30), local(2027, 1, 2)), 3)
})

test('a time later than now counts as today', () => {
  assert.equal(dayGroup(local(2026, 12, 17, 18), local(2026, 12, 17, 9)), 'Today')
})

test('groups are today, this month and earlier', () => {
  const now = local(2026, 12, 17, 9)
  assert.equal(dayGroup(local(2026, 12, 17, 8), now), 'Today')
  assert.equal(dayGroup(local(2026, 12, 1), now), 'This month')
  assert.equal(dayGroup(local(2026, 11, 30), now), 'Earlier')
  assert.equal(dayGroup(local(2025, 12, 17), now), 'Earlier')
})

test('a deck version reads today or yesterday with its time, and older ones by day', () => {
  const now = local(2026, 12, 17, 9)
  assert.equal(whenText(local(2026, 12, 17, 8, 5), now), 'Today, 8:05 AM')
  assert.equal(whenText(local(2026, 12, 16, 21, 40), now), 'Yesterday, 9:40 PM')
  assert.equal(whenText(local(2026, 12, 2, 10), now), 'Dec 2')
  assert.equal(whenText(local(2025, 12, 2, 10), now), 'Dec 2, 2025')
})

test('a day of another year says its year', () => {
  const now = local(2027, 1, 2, 9)
  assert.equal(dayText(local(2027, 1, 1), now), 'Jan 1')
  assert.equal(dayText(local(2026, 12, 31, 23, 59), now), 'Dec 31, 2026')
  assert.equal(dayText(new Date(local(2023, 3, 3)), now), 'Mar 3, 2023')
})

test('a document edited on New Year’s Eve moves from Today to Earlier in January', () => {
  const edited = local(2026, 12, 31, 23, 30)
  const morning = local(2027, 1, 1, 9)
  assert.equal(dayGroup(edited, edited), 'Today')
  assert.equal(dayGroup(edited, morning), 'Earlier')
  assert.equal(whenText(edited, morning), 'Yesterday, 11:30 PM')
  assert.equal(dayText(edited, morning), 'Dec 31, 2026')
})
