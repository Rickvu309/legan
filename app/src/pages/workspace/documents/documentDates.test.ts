import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shortDate } from '../kit/dates.ts'
import { longDate } from './documentDates.ts'

test('a label without a year gets the year it falls in', () => {
  assert.equal(longDate('Dec 5'), 'Dec 5, 2026')
  assert.equal(longDate('Mar 5'), 'Mar 5, 2027')
})

test('a label that already has its year keeps it', () => {
  for (const iso of ['2028-03-05', '2027-12-20', '2026-11-03', '2030-01-01']) {
    const label = shortDate(iso)
    assert.match(label, /, \d{4}$/)
    assert.equal(longDate(label), label)
  }
})

test('anything that is not a date is empty', () => {
  for (const bad of ['', null, undefined, 'Soon', 'Q1']) assert.equal(longDate(bad), '')
})
