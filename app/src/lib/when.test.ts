import test from 'node:test'
import assert from 'node:assert/strict'
import { newestFirst, recentText, stamped, whenSort, whenText } from './when.ts'

const now = new Date(2026, 11, 18, 15, 0)
const at = (y: number, m: number, d: number, h: number, min: number): string => new Date(y, m, d, h, min).toISOString()

test('the demo keeps writing its own text', () => {
  assert.equal(stamped('Today, 8:55 AM'), 'Today, 8:55 AM')
})

test('an ISO time reads as a day and a clock time', () => {
  assert.equal(whenText(at(2026, 11, 18, 9, 5), { now }), 'Today, 9:05 AM')
  assert.equal(whenText(at(2026, 11, 17, 21, 30), { now }), 'Yesterday, 9:30 PM')
  assert.equal(whenText(at(2026, 10, 2, 12, 0), { now }), 'Nov 2, 12:00 PM')
  assert.equal(whenText(at(2025, 11, 31, 0, 1), { now }), 'Dec 31, 2025, 12:01 AM')
  assert.equal(whenText(at(2026, 10, 2, 12, 0), { now, day: true }), 'Nov 2')
})

test('the newest comes first, by day and time, and of two at once the one that was first', () => {
  const dated = [{ id: 'old', date: 'Jan 13' }, { id: 'morning', date: 'Jan 15', time: '9:20 AM' }, { id: 'noon', date: 'Jan 15', time: '12:05 PM' }, { id: 'one', date: at(2026, 11, 17, 8, 0) }, { id: 'other', date: at(2026, 11, 17, 8, 0) }, { id: 'last', date: at(2026, 11, 18, 8, 0) }]
  assert.deepEqual(newestFirst(dated).map(({ id }) => id), ['last', 'one', 'other', 'noon', 'morning', 'old'])
  assert.equal(dated[0]?.id, 'old')
})

test('the short form is the clock time today, then Yesterday, then the date', () => {
  assert.equal(whenText(at(2026, 11, 18, 8, 49), { now, short: true }), '8:49 AM')
  assert.equal(whenText(at(2026, 11, 17, 21, 30), { now, short: true }), 'Yesterday')
  assert.equal(whenText(at(2026, 11, 17, 0, 0), { now: new Date(2026, 11, 18, 0, 0), short: true }), 'Yesterday')
  assert.equal(whenText(at(2026, 11, 16, 23, 59), { now, short: true }), 'Dec 16')
  assert.equal(whenText(at(2025, 11, 31, 0, 1), { now, short: true }), 'Dec 31, 2025')
  assert.equal(whenText('2h', { short: true }), '2h')
  assert.equal(whenText(at(2026, 11, 19, 8, 0), { now }), 'Tomorrow, 8:00 AM')
  assert.equal(whenText(at(2026, 11, 19, 8, 0), { now, short: true }), 'Tomorrow')
})

test('old text still reads as it was written', () => {
  assert.equal(whenText('Jan 15'), 'Jan 15')
  assert.equal(whenText('Today, 8:55 AM'), 'Today, 8:55 AM')
  assert.equal(whenText('Jan 15, 8:55 AM', { day: true }), 'Jan 15')
  assert.equal(whenText(undefined), '')
})

test('old text sorts before every ISO time and keeps its own order', () => {
  const values = [at(2026, 11, 18, 9, 0), 'Jan 15, 8:55 AM', at(2026, 11, 1, 9, 0), 'Dec 20', 'Jan 15, 9:10 AM', 'Jan 13']
  assert.deepEqual([...values].sort((a, b) => whenSort(a) - whenSort(b)), ['Dec 20', 'Jan 13', 'Jan 15, 8:55 AM', 'Jan 15, 9:10 AM', at(2026, 11, 1, 9, 0), at(2026, 11, 18, 9, 0)])
})

test('a recent time reads as how long ago, and an older one gives way', () => {
  const ago = (minutes: number): string => new Date(now.getTime() - minutes * 60000).toISOString()
  assert.equal(recentText(ago(0.2), now), 'just now')
  assert.equal(recentText(ago(1), now), '1 minute ago')
  assert.equal(recentText(ago(2), now), '2 minutes ago')
  assert.equal(recentText(ago(90), now), '1 hour ago')
  assert.equal(recentText(ago(300), now), '5 hours ago')
  assert.equal(recentText(ago(24 * 60), now), null)
  assert.equal(recentText(null, now), null)
})

test('inside a sentence the day is lower case, and a month keeps its capital', () => {
  assert.equal(whenText(at(2026, 11, 18, 21, 24), { now, mid: true }), 'today, 9:24 PM')
  assert.equal(whenText(at(2026, 11, 17, 21, 30), { now, mid: true, day: true }), 'yesterday')
  assert.equal(whenText(at(2026, 11, 19, 8, 0), { now, mid: true }), 'tomorrow, 8:00 AM')
  assert.equal(whenText(at(2026, 10, 2, 12, 0), { now, mid: true }), 'Nov 2, 12:00 PM')
})

test('adjacent days keep their relative labels across local New Year', () => {
  const evening = new Date(2026, 11, 31, 23, 30)
  const morning = new Date(2027, 0, 1, 9)
  assert.equal(whenText(morning.toISOString(), { now: evening }), 'Tomorrow, 9:00 AM')
  assert.equal(whenText(evening.toISOString(), { now: morning }), 'Yesterday, 11:30 PM')
  assert.equal(whenText(at(2026, 11, 30, 23, 30), { now: morning, short: true }), 'Dec 30, 2026')
})
