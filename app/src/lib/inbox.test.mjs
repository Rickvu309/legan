import test from 'node:test'
import assert from 'node:assert/strict'
import { isSnoozed, nextWake, unreadCount, wakeTime } from './inbox.js'

const now = new Date(2026, 11, 18, 15, 0)
const later = new Date(2026, 11, 19, 8, 0).toISOString()
const earlier = new Date(2026, 11, 18, 9, 0).toISOString()

test('a snooze picks a real wake time: three hours on, tomorrow at 8, or next Monday at 8', () => {
  assert.equal(wakeTime('Later today', now), new Date(2026, 11, 18, 18, 0).toISOString())
  assert.equal(wakeTime('Tomorrow', now), later)
  assert.equal(wakeTime('Next week', now), new Date(2026, 11, 21, 8, 0).toISOString())
  assert.equal(wakeTime('Next week', new Date(2026, 11, 21, 7, 0)), new Date(2026, 11, 28, 8, 0).toISOString())
})

test('a row is snoozed only until its wake time, and an old label snoozes nothing', () => {
  assert.equal(isSnoozed({ snoozed: later }, now.getTime()), true)
  assert.equal(isSnoozed({ snoozed: earlier }, now.getTime()), false)
  assert.equal(isSnoozed({ snoozed: 'Tomorrow' }, now.getTime()), false)
  assert.equal(isSnoozed({ snoozed: null }, now.getTime()), false)
})

test('the unread count leaves out a row while it sleeps and counts it once it wakes, and the next wake is the soonest one ahead', () => {
  const inbox = [{ read: false, snoozed: later }, { read: false, snoozed: earlier }, { read: true, snoozed: null }, { read: false, archived: true }]
  assert.equal(unreadCount(inbox, now.getTime()), 1)
  assert.equal(unreadCount(inbox, Date.parse(later)), 2)
  assert.equal(nextWake(inbox, now.getTime()), Date.parse(later))
  assert.equal(nextWake(inbox, Date.parse(later)), null)
})
