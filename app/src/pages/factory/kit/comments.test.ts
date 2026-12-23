import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shortTime } from './comments.ts'

test('a comment’s time is short: minutes, hours, then the day', () => {
  const now = new Date('2027-01-13T12:00:00.000Z')
  assert.deepEqual(['2027-01-13T11:59:40.000Z', '2027-01-13T11:20:00.000Z', '2027-01-13T09:30:00.000Z', '2027-01-11T12:00:00.000Z', '2025-01-11T12:00:00.000Z'].map(at => shortTime(at, now)), ['now', '40m', '2h', 'Jan 11', 'Jan 11, 2025'])
})
