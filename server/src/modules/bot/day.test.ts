import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inQuiet, isMorning, isZone, localAt, minuteOf, morningOf, nextLook, restWaitsFor } from './day.ts'

const quiet = (from: string, to: string) => ({ from: minuteOf(from), to: minuteOf(to) })

const quietAt = (from: string, to: string, times: string[]) => times.filter(time => inQuiet(quiet(from, to), minuteOf(time)))

test('quiet hours run over midnight, within a day, and not at all when they start and end together', () => {
  const times = ['00:00', '06:59', '07:00', '12:00', '20:59', '21:00', '23:59']
  assert.deepEqual(quietAt('21:00', '07:00', times), ['00:00', '06:59', '21:00', '23:59'])
  assert.deepEqual(quietAt('07:00', '20:59', times), ['07:00', '12:00'])
  assert.deepEqual(quietAt('08:00', '08:00', times), [])
})

test('the morning is 8:00, or the end of quiet hours that cover it', () => {
  assert.equal(morningOf(quiet('21:00', '07:00')), minuteOf('08:00'))
  assert.equal(morningOf(quiet('21:00', '10:00')), minuteOf('10:00'))
  assert.equal(isMorning(quiet('21:00', '10:00'), minuteOf('09:00')), false)
  assert.equal(restWaitsFor(quiet('21:00', '07:00'), minuteOf('12:00')), 'evening')
  assert.equal(restWaitsFor(quiet('17:00', '07:00'), minuteOf('12:00')), 'morning')
  assert.equal(restWaitsFor(quiet('21:00', '07:00'), minuteOf('19:00')), 'morning')
})

test('on the two days the clock changes the looks still reach 8:00 local time', () => {
  for (const [from, eight] of [['2026-03-28T22:10:30Z', '2026-03-29T06:00:00.000Z'], ['2026-10-24T22:10:30Z', '2026-10-25T07:00:00.000Z']] as const) {
    let at = new Date(from)
    const seen: string[] = []
    for (let i = 0; i < 14; i++) {
      const { minute } = localAt(at, 'Europe/Paris')
      if (isMorning(quiet('21:00', '07:00'), minute)) seen.push(at.toISOString())
      at = nextLook(at, quiet('21:00', '07:00'), minute)
    }
    assert.equal(seen[0], eight)
  }
  assert.deepEqual([isZone('Europe/Paris'), isZone('Nowhere/Town')], [true, false])
})
