import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayNumber, isDated, monthsIn, nextZoom, scaleOf, spanOf, ticksIn, type Dated } from './roadmapScale.ts'

const phase = (start: string, end: string): Dated => ({ id: 'p', project: 'x', name: 'Phase', start, end, order: 1 })

test('a phase covers its last day', () => {
  const one = phase('2027-01-11', '2027-01-24')
  const scale = scaleOf([one], '2027-01-15', 1, 0)
  assert.equal(spanOf(one, scale).width, 14 * 35.5)
  assert.equal(spanOf(one, scale).left, 14 * 35.5)
})

test('the scale holds today and every phase', () => {
  const scale = scaleOf([phase('2027-03-01', '2027-03-14')], '2027-01-10', 1, 0)
  assert.ok(scale.x(dayNumber('2027-01-10')) > 0)
  assert.ok(scale.x(dayNumber('2027-03-14')) < scale.width)
})

test('a wide window is filled, and only what is near is listed', () => {
  const scale = scaleOf([], '2027-01-10', .2, 4000)
  assert.ok(scale.width >= 4000)
  assert.ok(ticksIn(scale, 0, 400).length < 12)
  assert.ok(ticksIn(scale, 0, 400).every(one => one.monday))
})

test('months start on the first and cross the year', () => {
  const scale = scaleOf([phase('2026-12-28', '2027-02-14')], '2027-01-10', 1, 0)
  assert.deepEqual(monthsIn(scale, 0, scale.width).map(one => one.label), ['December 2026', 'January 2027', 'February 2027'])
})

test('a phase that ends before it starts has no place on the scale', () => {
  assert.equal(isDated(phase('2027-02-01', '2027-01-01')), false)
  assert.equal(isDated({ ...phase('2027-02-01', '2027-03-01'), end: null }), false)
})

test('zoom stops at both ends', () => {
  assert.equal(nextZoom(2, 1), 2)
  assert.equal(nextZoom(.2, -1), .2)
  assert.equal(nextZoom(1, -1), .75)
})
