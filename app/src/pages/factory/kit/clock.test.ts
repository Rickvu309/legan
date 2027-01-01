import assert from 'node:assert/strict'
import { test } from 'node:test'
import { now, nowISO, nowMs, recentText, whenText } from './clock.ts'

const MachineDate = Date

test('in the demo a record made now is from the demo’s own day, after everything that was there', () => {
  assert.equal(`${now().getFullYear()}-${now().getMonth() + 1}-${now().getDate()}`, '2027-1-13')
  assert.ok(nowISO() > '2027-01-13T03:00:00.000Z')
  assert.equal(recentText(nowISO()), 'just now')
  assert.match(whenText(nowISO()), /^Today, 5:3\d PM$/)
})

test('a clock that is set for the whole page is followed', t => {
  const set = MachineDate.parse('2026-12-18T03:30:00.000Z')
  globalThis.Date = class extends MachineDate { static override now() { return set } } as DateConstructor
  try {
    assert.equal(nowMs(), set)
  } finally {
    globalThis.Date = MachineDate
  }
  let real = MachineDate.now()
  t.mock.method(MachineDate, 'now', () => real)
  const before = nowMs()
  real += 1000
  assert.equal(nowMs(), before + 1000)
})
