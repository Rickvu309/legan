import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InboxItem } from '../../../../shared/index.ts'
import { threads } from '../../lib/inbox.ts'
import { assemble } from '../../lib/remote/testing/records.ts'
import { intake } from '../../lib/triage.ts'
import { data } from './demo.ts'

const earlier = '2020-01-03T08:30:00.000Z'
const later = '2020-01-04T09:30:00.000Z'

test('a new triage notice stays above an older dated notice after sync', () => {
  const state = { session: { me: 'owner' }, people: [], teams: [{ id: 'team', key: 'A', name: 'Office' }], channels: {}, issues: [] }
  const message = { id: 'message', channel: 'memo', from: 'sender', text: 'Review the report', receivedAt: later }
  const { notification } = intake(state, message, { time: '9:30 AM', force: true })
  assert.ok(notification)
  const older = { ...notification, id: 'older', issue: null, at: earlier }
  const entries = [older, notification].map(item => ({ collection: 'inbox', id: item.id, data: item }))
  assert.deepEqual(assemble('inbox', entries, []), [notification, older])
  assert.ok(notification.at)
  assert.equal(new Date(notification.at).toISOString(), notification.at)
  assert.equal(notification.time, '9:30')
})

test('inbox threads prefer the timestamp, fall back to time and keep undated notices in order', () => {
  const list = [
    { id: 'second', issue: 'A-1', at: earlier, time: later },
    { id: 'undated' },
    { id: 'first', issue: 'A-1', time: later },
    { id: 'also-undated' },
  ]
  const sorted = threads(list)
  assert.deepEqual(sorted.map(t => t.id), ['first', 'undated', 'also-undated'])
  assert.deepEqual(sorted[0]?.events.map(event => event.id), ['first', 'second'])
  assert.equal(list[0]?.id, 'second')
})

test('older inbox labels still order notices without timestamps', () => {
  const list = [{ id: 'old', time: '3d' }, { id: 'new', time: '2h' }]
  assert.deepEqual(threads(list).map(t => t.id), ['new', 'old'])
})

test('demo notices keep their display labels alongside ISO timestamps', () => {
  const inbox: InboxItem[] = data().inbox
  assert.deepEqual(inbox.map(n => n.time), ['2h', '2h', '3d'])
  for (const item of inbox) {
    assert.ok(item.at)
    assert.equal(new Date(item.at).toISOString(), item.at)
  }
})
