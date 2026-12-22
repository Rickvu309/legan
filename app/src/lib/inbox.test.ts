import test from 'node:test'
import assert from 'node:assert/strict'
import { isSnoozed, nextWake, readOnSight, threads, unreadCount, wakeTime } from './inbox.ts'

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
  const inbox = [{ id: 'a', read: false, snoozed: later }, { id: 'b', read: false, snoozed: earlier }, { id: 'c', read: true, snoozed: null }, { id: 'd', read: false, archived: true }]
  assert.equal(unreadCount(inbox, now.getTime()), 1)
  assert.equal(unreadCount(inbox, Date.parse(later)), 2)
  assert.equal(nextWake(inbox, now.getTime()), Date.parse(later))
  assert.equal(nextWake(inbox, Date.parse(later)), null)
})

test('one issue is one thread: its newest event leads, older ones follow, and a note with no issue stands alone', () => {
  const inbox = [
    { id: 'n3', issue: 'ADV-1', read: true },
    { id: 'n2', issue: 'FIN-32', read: false },
    { id: 'n1', issue: 'ADV-1', read: false },
    { id: 's1', issue: null, read: false },
    { id: 's2', issue: null, read: false },
  ]
  const list = threads(inbox)
  assert.deepEqual(list.map(t => t.latest.id), ['n3', 'n2', 's1', 's2'])
  assert.deepEqual(list[0]!.events.map(n => n.id), ['n3', 'n1'])
  assert.deepEqual(list.map(t => t.read), [false, false, false, false])
})

test('the unread count counts issues, not events', () => {
  const inbox = [{ id: 'a', issue: 'ADV-1', read: false }, { id: 'b', issue: 'ADV-1', read: false }, { id: 'c', issue: 'FIN-32', read: true }, { id: 'd', issue: null, read: false }]
  assert.equal(unreadCount(inbox, now.getTime()), 2)
})

test('a question Legan asked stays unread when seen; other notices are read on sight', () => {
  assert.equal(readOnSight({ outcome: 'waiting_input', read: false }), false)
  assert.equal(readOnSight({ outcome: 'finished', read: false }), true)
  assert.equal(readOnSight({ outcome: 'failed', read: false }), true)
  assert.equal(readOnSight({ kind: 'mention', read: false }), true)
})
