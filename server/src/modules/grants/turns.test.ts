import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accessHolds, codeTurn, GRACE_MS, refreshTurn, type Connection } from './turns.ts'

const T0 = new Date('2026-12-30T08:00:00.000Z')
const at = (ms: number) => new Date(T0.getTime() + ms)
const fresh: Connection = { generation: 0, rotatedAt: null, endedAt: null }
const connected: Connection = { ...fresh, generation: 1 }
const rotated: Connection = { ...connected, generation: 2, rotatedAt: T0 }

test('a code connects once, ends the connection the second time, also when it has expired, and does nothing after the end', () => {
  assert.equal(codeTurn(fresh, false), 'connect')
  assert.equal(codeTurn(fresh, true), 'refuse')
  assert.equal(codeTurn(connected, false), 'end')
  assert.equal(codeTurn(connected, true), 'end')
  assert.equal(codeTurn({ ...connected, endedAt: T0 }, false), 'refuse')
})

test('the newest refresh token rotates, however long ago the last rotation was', () => {
  assert.equal(refreshTurn(connected, 1, T0), 'rotate')
  assert.equal(refreshTurn(rotated, 2, at(0)), 'rotate')
  assert.equal(refreshTurn(rotated, 2, at(100 * GRACE_MS)), 'rotate')
})

test('the replaced refresh token works for 60 seconds and ends the connection after them', () => {
  assert.equal(refreshTurn(rotated, 1, at(0)), 'again')
  assert.equal(refreshTurn(rotated, 1, at(GRACE_MS - 1)), 'again')
  assert.equal(refreshTurn(rotated, 1, at(GRACE_MS)), 'end')
})

test('a refresh token two rotations old ends the connection inside the 60 seconds too', () => {
  assert.equal(refreshTurn({ ...rotated, generation: 3 }, 1, at(1)), 'end')
})

test('a rotation that never was is refused and ends nothing', () => {
  assert.equal(refreshTurn(connected, 2, T0), 'refuse')
  assert.equal(refreshTurn(fresh, 1, T0), 'refuse')
})

test('the access token of the last rotation holds for 60 seconds, the newest one longer, an older one not at all', () => {
  assert.equal(accessHolds(rotated, 2, at(100 * GRACE_MS)), true)
  assert.equal(accessHolds(rotated, 1, at(GRACE_MS - 1)), true)
  assert.equal(accessHolds(rotated, 1, at(GRACE_MS)), false)
  assert.equal(accessHolds({ ...rotated, generation: 3 }, 1, at(1)), false)
})

test('after the end nothing holds and nothing rotates', () => {
  const ended = { ...rotated, endedAt: T0 }
  for (const used of [1, 2]) {
    assert.equal(refreshTurn(ended, used, at(1)), 'refuse')
    assert.equal(accessHolds(ended, used, at(1)), false)
  }
})
