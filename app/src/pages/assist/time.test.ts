import assert from 'node:assert/strict'
import test from 'node:test'
import { dayAt, duration, stampOf } from './time.ts'

test('duration floors and never rounds up into the next unit', () => {
  assert.equal(duration(1), '1 second')
  assert.equal(duration(59), '59 seconds')
  assert.equal(duration(60), '1 minute')
  assert.equal(duration(89), '1 minute')
  assert.equal(duration(90), '1 minute')
  assert.equal(duration(3570), '59 minutes')
  assert.equal(duration(3600), '1 hour')
  assert.equal(duration(5340), '1 hour 29 minutes')
  assert.equal(duration(7260), '2 hours 1 minute')
})

test('stampOf names the day from the given now', () => {
  const now = new Date(2026, 11, 18, 9, 0)
  assert.equal(stampOf(new Date(2026, 11, 18, 8, 5).toISOString(), now), 'Today 8:05 AM')
  assert.equal(stampOf(new Date(2026, 11, 17, 21, 38).toISOString(), now), 'Yesterday 9:38 PM')
  assert.equal(stampOf(new Date(2026, 11, 15, 9, 38).toISOString(), now), 'Tuesday 9:38 AM')
  assert.equal(stampOf(new Date(2026, 10, 2, 9, 38).toISOString(), now), 'Nov 2, 9:38 AM')
  assert.equal(stampOf(new Date(2025, 10, 2, 9, 38).toISOString(), now), 'Nov 2, 2025, 9:38 AM')
})

test('stampOf of a missing or broken time is null', () => {
  assert.equal(stampOf(undefined), null)
  assert.equal(stampOf('not a time'), null)
})

test('dayAt reads inside a sentence, with the day word lowercase and the time after at', () => {
  const now = new Date(2026, 11, 18, 9, 0)
  assert.equal(dayAt(new Date(2026, 11, 18, 0, 12).toISOString(), now), 'today at 12:12 AM')
  assert.equal(dayAt(new Date(2026, 11, 17, 21, 38).toISOString(), now), 'yesterday at 9:38 PM')
  assert.equal(dayAt(new Date(2026, 11, 15, 9, 38).toISOString(), now), 'Tuesday at 9:38 AM')
  assert.equal(dayAt(new Date(2026, 11, 12, 9, 4).toISOString(), now), 'Saturday at 9:04 AM')
  assert.equal(dayAt(new Date(2026, 11, 2, 9, 4).toISOString(), now), 'Dec 2 at 9:04 AM')
  assert.equal(dayAt(new Date(2025, 10, 2, 9, 38).toISOString(), now), 'Nov 2, 2025 at 9:38 AM')
  assert.equal(dayAt(undefined, now), null)
})
