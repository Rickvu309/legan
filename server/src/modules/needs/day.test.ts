import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarIn, knownZone, zoneOf } from './day.ts'

const at = (value: string) => new Date(value)

test('today and the start of a day follow the zone, also over a change of the clocks', () => {
  assert.equal(calendarIn('Asia/Ho_Chi_Minh', at('2026-12-24T16:30:00Z')).today, '2026-12-24')
  assert.equal(calendarIn('Asia/Ho_Chi_Minh', at('2026-12-24T17:30:00Z')).today, '2026-12-25')
  assert.equal(calendarIn('America/Los_Angeles', at('2026-12-25T07:59:59Z')).today, '2026-12-24')
  const starts = (zone: string, day: string) => calendarIn(zone, at('2026-12-24T00:00:00Z')).startOf(day)
  assert.equal(starts('Asia/Ho_Chi_Minh', '2026-12-25'), '2026-12-24T17:00:00.000Z')
  assert.equal(starts('Europe/Berlin', '2026-03-29'), '2026-03-28T23:00:00.000Z')
  assert.equal(starts('Europe/Berlin', '2026-03-30'), '2026-03-29T22:00:00.000Z')
  assert.equal(starts('America/New_York', '2026-11-01'), '2026-11-01T04:00:00.000Z')
  assert.equal(starts('America/New_York', '2026-11-02'), '2026-11-02T05:00:00.000Z')
  assert.equal(starts('Africa/Cairo', '2026-04-24'), '2026-04-23T22:00:00.000Z')
  assert.equal(starts('UTC', 'soon'), null)
})

test('a zone is a zone name, a label from Settings, or UTC', () => {
  assert.equal(zoneOf('Asia/Bangkok'), 'Asia/Bangkok')
  assert.equal(zoneOf('Ho Chi Minh City (GMT+7)'), 'Asia/Ho_Chi_Minh')
  assert.equal(zoneOf('New York (GMT-5)'), 'America/New_York')
  for (const value of ['', '  ', undefined, null, 7, 'Atlantis (GMT+1)']) assert.deepEqual([zoneOf(value), knownZone(value)], ['UTC', null])
  assert.equal(knownZone('UTC'), 'UTC')
})
