import assert from 'node:assert/strict'
import test from 'node:test'
import type { HubHour, OnStretch } from '../../../../../shared/index.ts'
import { dayOf, offToday } from './dayHours.ts'

const NOW = new Date(2026, 11, 16, 13, 31)
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
const one = (day: number, hour: number, tokens: number, requests = 1, jobs = 0): HubHour => ({ at: at(day, hour), tokens, requests, jobs })

test('24 bars, with nothing in the hours the server left out', () => {
  const day = dayOf({ today: [one(16, 9, 400, 3, 1), one(16, 13, 100)], yesterday: [one(15, 9, 200), one(15, 20, 1000)], notCounted: 2, known: true }, NOW)
  assert.equal(day.bars.length, 24)
  assert.deepEqual(day.bars.filter(({ tokens }) => tokens), [{ hour: 9, tokens: 400, requests: 3, jobs: 1 }, { hour: 13, tokens: 100, requests: 1, jobs: 0 }])
  assert.deepEqual([day.hour, day.most, day.tokens, day.requests, day.yesterday, day.notCounted], [13, 400, 500, 4, 1200, 2])
})

test('the comparison takes only whole hours on both days', () => {
  const change = (today: number, yesterday: number, now = NOW) => dayOf({ today: [one(16, 9, today), one(16, 13, 9999)], yesterday: [one(15, 9, yesterday), one(15, 13, 5555), one(15, 20, 7777)], notCounted: 0, known: true }, now).change
  assert.equal(change(119, 100), '19% more than yesterday by 1:00 PM')
  assert.equal(change(50, 100), '50% less than yesterday by 1:00 PM')
  assert.equal(change(100, 100), 'As much as yesterday by 1:00 PM')
  assert.equal(change(5000, 100), 'Over 10 times yesterday by 1:00 PM')
  assert.equal(change(100, 0), null)
  assert.equal(change(100, 100, new Date(2026, 11, 16, 0, 20)), null)
})

test('a day without anything has no top and no comparison', () => {
  const { most, tokens, change } = dayOf({ today: [], yesterday: [], notCounted: 0, known: true }, NOW)
  assert.deepEqual([most, tokens, change], [0, 0, null])
})

test('an answer from before midnight doesn’t count for the new day', () => {
  const { tokens, yesterday } = dayOf({ today: [one(15, 9, 400)], yesterday: [one(14, 9, 200)], notCounted: 0, known: true }, new Date(2026, 11, 16, 0, 1))
  assert.deepEqual([tokens, yesterday], [0, 0])
})

test('the hours in which the hub was off today', () => {
  const on = (from: string, to: string | null, ended: OnStretch['ended'] = to === null ? null : 'not_heard'): OnStretch => ({ from, to, ended })
  const off = (...hub: OnStretch[]) => offToday({ hub }, NOW).map(({ from, to }) => [Math.round(from * 240) / 10, Math.round(to * 240) / 10])
  assert.deepEqual(off(on(at(10, 0), at(16, 2)), on(at(16, 6), null)), [[2, 6]])
  assert.deepEqual(off(on(at(10, 0), at(15, 2))), [[0, 13.5]])
  assert.deepEqual(off(on(at(16, 9), null)), [])
  assert.deepEqual(off(on(at(10, 0), at(16, 2), 'no_internet'), on(at(16, 6), null)), [])
  assert.deepEqual(off(on(at(10, 0), at(16, 2)), on(at(16, 2, 20), null)), [])
  assert.deepEqual(off(), [])
})
