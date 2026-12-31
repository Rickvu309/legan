import assert from 'node:assert/strict'
import process from 'node:process'
import { afterEach, test } from 'node:test'
import type { OnStretch, Silence } from '../../../../shared/index.ts'
import { onSince, weekOf } from './onTimes.ts'

const HOUR = 60 * 60_000
const zone = process.env['TZ']
afterEach(() => {
  if (zone === undefined) delete process.env['TZ']
  else process.env['TZ'] = zone
})

const stretch = (from: string, to: string | null = null, ended: Silence | null = to === null ? null : 'asleep'): OnStretch => ({ from, to, ended })
const boxAt = (boxes: ReturnType<typeof weekOf>, iso: string) => boxes.find(({ from, to }) => from.getTime() <= Date.parse(iso) && Date.parse(iso) < to.getTime())
const long = { since: '2026-01-01T00:00:00Z' }

test('a week is 42 boxes of four hours that end today', () => {
  process.env['TZ'] = 'Asia/Ho_Chi_Minh'
  const boxes = weekOf([], { ...long, now: new Date('2026-12-30T19:00:00Z') })
  assert.equal(boxes.length, 42)
  assert.equal(boxes[0]?.from.toISOString(), '2026-12-24T17:00:00.000Z')
  assert.equal(boxes[41]?.to.toISOString(), '2026-12-31T17:00:00.000Z')
  assert.ok(boxes.every((box, i) => i === 0 || box.from.getTime() === boxes[i - 1]?.to.getTime()))
})

test('a box says which share of its time was on, and nothing for a time without a record or still to come', () => {
  process.env['TZ'] = 'UTC'
  const now = new Date('2026-12-30T10:00:00Z')
  const boxes = weekOf([stretch('2026-12-28T06:00:00Z', '2026-12-28T17:00:00Z'), stretch('2026-12-30T09:00:00Z')], { since: '2026-12-28T06:00:00Z', now })
  const on = (iso: string) => boxAt(boxes, iso)?.on
  assert.deepEqual(['2026-12-28T00:00:00Z', '2026-12-28T04:00:00Z', '2026-12-28T12:00:00Z', '2026-12-28T16:00:00Z', '2026-12-29T00:00:00Z', '2026-12-30T08:00:00Z', '2026-12-30T12:00:00Z'].map(on), [null, 1, 1, 0.25, 0, 0.5, null])
})

test('the same stretch lies in the boxes of the person who looks', () => {
  const on = (tz: string) => {
    process.env['TZ'] = tz
    return weekOf([stretch('2026-12-29T17:00:00Z', '2026-12-29T21:00:00Z')], { ...long, now: new Date('2026-12-30T12:00:00Z') }).filter(box => box.on).map(({ from, on: share }) => [from.getHours(), share])
  }
  assert.deepEqual(on('Asia/Ho_Chi_Minh'), [[0, 1]])
  assert.deepEqual(on('UTC'), [[16, 0.75], [20, 0.25]])
})

test('a day on which the clocks change still has six boxes, one of them shorter or longer', () => {
  process.env['TZ'] = 'Europe/Berlin'
  for (const [day, hours] of [['2026-03-29', 3], ['2026-10-25', 5]] as const) {
    const boxes = weekOf([stretch('2026-03-01T00:00:00Z')], { ...long, now: new Date(`${day}T20:00:00Z`) }).slice(-6)
    assert.deepEqual(boxes.map(({ from, to }) => (to.getTime() - from.getTime()) / HOUR), [hours, 4, 4, 4, 4, 4])
    assert.deepEqual(boxes.map(({ from }) => from.getHours()), [0, 4, 8, 12, 16, 20])
    assert.ok(boxes.every(({ on }) => on === 1))
  }
})

test('without internet a computer counts as on, and its box says that Legan could not hear it', () => {
  process.env['TZ'] = 'UTC'
  const stretches = [stretch('2026-12-20T00:00:00Z', '2026-12-29T05:00:00Z', 'no_internet'), stretch('2026-12-29T07:00:00Z')]
  const boxes = weekOf(stretches, { ...long, now: new Date('2026-12-30T00:00:00Z') })
  assert.deepEqual([boxAt(boxes, '2026-12-29T04:00:00Z'), boxAt(boxes, '2026-12-29T08:00:00Z')].map(box => [box?.on, box?.unheard]), [[1, true], [1, false]])
})

test('the time without a break goes on through a time without internet, and starts after every other silence', () => {
  const tenth = '2026-12-10T00:00:00Z'
  const since = (ended: Silence) => onSince([stretch('2026-12-01T00:00:00Z', '2026-12-09T00:00:00Z'), stretch(tenth, '2026-12-12T00:00:00Z', ended), stretch('2026-12-13T00:00:00Z')])
  assert.equal(since('no_internet'), tenth)
  for (const ended of ['asleep', 'restarted', 'not_running', 'not_heard'] as const) assert.equal(since(ended), '2026-12-13T00:00:00Z')
  assert.equal(onSince([stretch(tenth, '2026-12-12T00:00:00Z')]), null)
  assert.equal(onSince([]), null)
})
