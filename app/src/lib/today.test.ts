import test from 'node:test'
import assert from 'node:assert/strict'
import { addDays, isoDay } from './today.ts'
import { dueChoices, dueFields, todayDay, weekEnd } from './issueFields.ts'

const daySort = (iso: string): number => dueFields(iso).dueSort!

test('a day is written as its local calendar date', () => {
  assert.equal(isoDay(new Date(2026, 11, 18, 23, 59)), '2026-12-18')
  assert.equal(isoDay(addDays(new Date(2026, 11, 31), 1)), '2027-01-01')
})

test('the week ends on the coming Sunday, and Sunday ends its own week', () => {
  assert.equal(weekEnd(new Date(2026, 11, 18)), daySort('2026-12-20'))
  assert.equal(weekEnd(new Date(2026, 11, 20)), daySort('2026-12-20'))
  assert.equal(weekEnd(new Date(2026, 11, 28)), daySort('2027-01-03'))
})

test('day numbers keep their order across a year', () => {
  assert.ok(daySort('2026-12-31') < daySort('2027-01-01'))
  assert.ok(todayDay(new Date(2026, 11, 18)) < weekEnd(new Date(2026, 11, 18)))
  assert.equal(dueFields('2027-01-13').dueSort, 13)
})

test('the quick due choices count from the day they are given', () => {
  assert.deepEqual(dueChoices().map(d => `${d.label} ${d.due}`), ['Today Jan 13', 'Tomorrow Jan 14', 'Friday Jan 15', 'Next week Jan 20'])
  assert.deepEqual(dueChoices(new Date(2026, 11, 18)).map(d => d.iso), ['2026-12-18', '2026-12-19', '2026-12-25'])
  assert.deepEqual(dueChoices(new Date(2026, 11, 16)).map(d => d.label), ['Today', 'Tomorrow', 'Friday', 'Next week'])
})
