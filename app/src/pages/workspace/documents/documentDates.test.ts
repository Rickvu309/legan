import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shortDate } from '../kit/dates.ts'
import { dateGroup, activityStamp, longDate, recentGroup, updatedDay, viewedLast } from './documentDates.ts'

test('a label without a year gets the year it falls in', () => {
  assert.equal(longDate('Dec 5'), 'Dec 5, 2026')
  assert.equal(longDate('Mar 5'), 'Mar 5, 2027')
})

test('a label that already has its year keeps it', () => {
  for (const iso of ['2028-03-05', '2027-12-20', '2026-11-03', '2030-01-01']) {
    const label = shortDate(iso)
    assert.match(label, /, \d{4}$/)
    assert.equal(longDate(label), label)
  }
})

test('anything that is not a date is empty', () => {
  for (const bad of ['', null, undefined, 'Soon', 'Q1']) assert.equal(longDate(bad), '')
})

test('the last activity is the newest of opened, edited here and saved by anyone', () => {
  const [old, mid, late] = [Date.UTC(2026, 9, 1), Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)]
  const saved = new Date(late).toISOString()
  assert.equal(activityStamp({ viewed: mid, touched: old }), mid)
  assert.equal(activityStamp({ viewed: mid, touched: old, updatedAt: saved }, true), late, 'Legan wrote after the last visit')
  assert.equal(viewedLast({ viewed: mid, touched: old }), true)
  assert.equal(viewedLast({ viewed: mid, touched: old, updatedAt: saved }, true), false)
  assert.equal(activityStamp({ updated: 'Jan 10' }), 0)
})

test('Recent groups a document by the day of its last activity', () => {
  const now = new Date(2026, 11, 17, 9).getTime()
  assert.equal(recentGroup({ viewed: now - 60_000 }, now), 'Today')
  assert.equal(recentGroup({ viewed: new Date(2026, 11, 2).getTime() }, now), 'This month')
  assert.equal(recentGroup({ viewed: new Date(2026, 9, 2).getTime(), touched: new Date(2026, 8, 2).getTime() }, now), 'Earlier')
  assert.equal(recentGroup({ updated: 'Jan 15' }, now), 'Today')
  assert.equal(recentGroup({ updated: 'Jan 10' }, now), 'This month')
})

test('the demo calendar keeps its two usual years short', () => {
  assert.equal(updatedDay({ updatedAt: '2026-12-16T09:40:00.000Z' }), 'Dec 16')
  assert.equal(updatedDay({ updatedAt: '2023-03-03T09:40:00.000Z' }), 'Mar 3, 2023')
})

test('document filter groups advance at local midnight', () => {
  const day = new Date(2026, 11, 17).getTime()
  const doc = { touched: day + 1 }
  assert.equal(dateGroup(doc, day), 'Today')
  assert.equal(dateGroup(doc, new Date(2026, 11, 18).getTime()), 'This month')
  assert.equal(dateGroup(doc, new Date(2027, 0, 1).getTime()), 'Earlier')
})
