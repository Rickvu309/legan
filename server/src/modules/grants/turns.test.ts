import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accessHolds, codeTurn, GRACE_MS, refreshTurn } from './turns.ts'

const T0 = new Date('2026-12-30T08:00:00.000Z')
const at = (ms: number) => new Date(T0.getTime() + ms)
const newest = { replacedAt: null, endedAt: null }
const replaced = { replacedAt: T0, endedAt: null }

test('a code connects once, ends the connection the second time, also when it has expired, and does nothing after the end', () => {
  const [fresh, connected] = [{ generation: 0, endedAt: null }, { generation: 1, endedAt: null }]
  assert.equal(codeTurn(fresh, false), 'connect')
  assert.equal(codeTurn(fresh, true), 'refuse')
  assert.equal(codeTurn(connected, false), 'end')
  assert.equal(codeTurn(connected, true), 'end')
  assert.equal(codeTurn({ ...connected, endedAt: T0 }, false), 'refuse')
})

test('the newest refresh token rotates, and a replaced one works for 60 seconds and ends the connection after them', () => {
  assert.equal(refreshTurn(newest, T0), 'rotate')
  assert.equal(refreshTurn(replaced, at(0)), 'again')
  assert.equal(refreshTurn(replaced, at(GRACE_MS - 1)), 'again')
  assert.equal(refreshTurn(replaced, at(GRACE_MS)), 'end')
})

test('the newest access token holds, and a replaced one for 60 seconds', () => {
  assert.equal(accessHolds(newest, T0), true)
  assert.equal(accessHolds(replaced, at(GRACE_MS - 1)), true)
  assert.equal(accessHolds(replaced, at(GRACE_MS)), false)
})

test('after the end nothing holds and nothing rotates', () => {
  for (const used of [newest, replaced]) {
    assert.equal(refreshTurn({ ...used, endedAt: T0 }, at(1)), 'refuse')
    assert.equal(accessHolds({ ...used, endedAt: T0 }, at(1)), false)
  }
})
