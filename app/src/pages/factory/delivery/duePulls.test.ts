import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canRefresh, duePulls } from './duePulls.ts'

test('a missing entry leaves the refresh to Legan while an offline or paused computer waits', () => {
  assert.equal(canRefresh(undefined), true)
  assert.equal(canRefresh({ status: 'online', pausedAt: null }), true)
  assert.equal(canRefresh({ status: 'offline', pausedAt: null }), false)
  assert.equal(canRefresh({ status: 'online', pausedAt: '2027-01-13T10:00:00.000Z' }), false)
})

const NOW = Date.parse('2027-01-13T10:00:00.000Z')
const pull = (id: string, minutes: number) => ({ id, seenAt: new Date(NOW - minutes * 60_000).toISOString() })

test('a pull request is asked about at most every ten minutes, counted from the last answer or the last question', () => {
  const open = [pull('fresh', 9), pull('old', 10), pull('older', 600)]
  assert.deepEqual(duePulls(open, new Map(), NOW), ['old', 'older'])
  assert.deepEqual(duePulls(open, new Map([['older', NOW - 5 * 60_000]]), NOW), ['old'])
  assert.deepEqual(duePulls(open, new Map([['older', NOW - 11 * 60_000]]), NOW), ['old', 'older'])
})

test('one that was never seen is asked about', () => {
  assert.deepEqual(duePulls([{ id: 'new', seenAt: '' }], new Map(), NOW), ['new'])
})
