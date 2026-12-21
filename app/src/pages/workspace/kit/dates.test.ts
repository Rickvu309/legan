import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayOf, dv, longDate, shortDate, toIso } from './dates.ts'

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_DAYS = [31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30]
const oldDv = (s: string) => (MON.indexOf(s.slice(0, 3)) === 11 ? 12 : 13 + MON.indexOf(s.slice(0, 3))) * 100 + parseInt(s.slice(4))
const oldDayOf = (s: string) => {
  const v = oldDv(s)
  const k = Math.floor(v / 100) === 12 ? 0 : Math.floor(v / 100) - 12
  return MONTH_DAYS.slice(0, k).reduce((a, b) => a + b, 0) + (v % 100)
}

test('a label without a year reads as it always did, from Dec 2026 to Nov 2027', () => {
  for (let t = Date.UTC(2026, 11, 1); t <= Date.UTC(2027, 10, 30); t += 864e5) {
    const d = new Date(t)
    const label = `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`
    assert.equal(dv(label), oldDv(label), label)
    assert.equal(dayOf(label), oldDayOf(label), label)
    assert.equal(toIso(label), d.toISOString().slice(0, 10), label)
    assert.equal(shortDate(d.toISOString().slice(0, 10)), label)
  }
  assert.equal(longDate('Dec 5'), 'Dec 5, 2026')
  assert.equal(longDate('Mar 5'), 'Mar 5, 2027')
})

test('a date outside that window keeps its year through the label', () => {
  for (const iso of ['2028-03-05', '2027-12-20', '2026-11-03', '2030-01-01']) {
    const label = shortDate(iso)
    assert.match(label, /, \d{4}$/)
    assert.equal(toIso(label), iso)
    assert.equal(longDate(label), label)
  }
  assert.equal(shortDate(new Date(2028, 2, 5)), 'Mar 5, 2028')
  assert.ok(dv('Mar 5, 2028') > dv('Dec 20, 2027'))
  assert.ok(dv('Dec 20, 2027') > dv('Nov 30'))
  assert.equal(dayOf('Dec 1, 2027') - dayOf('Dec 1'), 365)
})

test('ISO stamps and labels with trailing text are read, and anything else is empty', () => {
  assert.equal(toIso('2026-12-18T10:07:27.171Z'), '2026-12-18')
  assert.equal(dv('2026-12-18T10:07:27.171Z'), dv('Dec 18'))
  assert.equal(toIso('Jan 15, 9:00 AM'), '2027-01-15')
  for (const bad of ['', null, undefined, 'Soon', 'Q1']) {
    assert.equal(dv(bad), 0)
    assert.equal(dayOf(bad), 0)
    assert.equal(toIso(bad), '')
    assert.equal(longDate(bad), '')
  }
})
