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
const pull = (id: string, seconds: number) => ({ id, seenAt: new Date(NOW - seconds * 1000).toISOString() })

test('a pull request is looked at again after half a minute, counted from the last answer or the last question', () => {
  const open = [pull('fresh', 29), pull('old', 30), pull('older', 600)]
  assert.deepEqual(duePulls(open, new Map(), NOW), ['older', 'old'])
  assert.deepEqual(duePulls(open, new Map([['older', NOW - 5000]]), NOW), ['old'])
  assert.deepEqual(duePulls(open, new Map([['older', NOW - 31_000]]), NOW), ['older', 'old'])
})

test('one that was never seen is looked at', () => {
  assert.deepEqual(duePulls([{ id: 'new', seenAt: '' }], new Map(), NOW), ['new'])
})

test('one page asks about ten at most, the longest unseen first', () => {
  const open = Array.from({ length: 12 }, (_, i) => pull(`p${i}`, 30 + i))
  assert.deepEqual(duePulls(open, new Map(), NOW), ['p11', 'p10', 'p9', 'p8', 'p7', 'p6', 'p5', 'p4', 'p3', 'p2'])
})
