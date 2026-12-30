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

const ZONES = ['Europe/Berlin', 'America/New_York', 'Australia/Lord_Howe', 'America/Santiago', 'Asia/Ho_Chi_Minh', 'UTC']
const DAYS = ['2026-03-07', '2026-03-08', '2026-03-09', '2026-03-28', '2026-03-29', '2026-03-30', '2026-04-05', '2026-09-06', '2026-10-04', '2026-10-24', '2026-10-25', '2026-10-26', '2026-11-01', '2026-11-02', 'soon', '2026-3-8', '']
const NOW = new Date('2026-12-24T00:00:00Z')

test('a calendar that is asked again gives the same start of a day, also when the clocks change', () => {
  for (const zone of ZONES) {
    const once = DAYS.map(day => calendarIn(zone, NOW).startOf(day))
    const calendar = calendarIn(zone, NOW)
    assert.deepEqual(DAYS.map(day => calendar.startOf(day)), once, zone)
    assert.deepEqual(DAYS.toReversed().map(day => calendar.startOf(day)), once.toReversed(), zone)
  }
  assert.equal(calendarIn('Europe/Berlin', NOW).startOf('2026-03-29'), '2026-03-28T23:00:00.000Z')
  assert.equal(calendarIn('Europe/Berlin', NOW).startOf('2026-03-30'), '2026-03-29T22:00:00.000Z')
})

test('a calendar works out the start of a day once, for any number of issues due that day', t => {
  const calendar = calendarIn('Europe/Berlin', NOW)
  const asked = t.mock.method(Intl.DateTimeFormat.prototype, 'formatToParts')
  calendar.startOf('2026-03-29')
  const first = asked.mock.callCount()
  for (let i = 0; i < 100; i++) calendar.startOf('2026-03-29')
  assert.equal(asked.mock.callCount(), first)
  calendar.startOf('2026-03-30')
  assert.equal(asked.mock.callCount(), 2 * first)
})
