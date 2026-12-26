import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inQuiet, isMorning, isZone, localAt, minuteOf, morningOf, nextLook, noteDay, restWaitsFor, takesOver } from './day.ts'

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

const taken = (from: string, to: string, times: string[]) => times.filter(time => takesOver(quiet(from, to), minuteOf(time)))

test('a note takes the place of the morning message until two hours after quiet hours end', () => {
  assert.deepEqual(taken('21:00', '07:00', ['00:30', '07:00', '08:00', '09:00', '09:01', '17:00', '23:00']), ['00:30', '07:00', '08:00', '09:00'])
  assert.deepEqual(taken('21:00', '05:00', ['08:00', '08:01']), ['08:00'], 'never two messages at 8:00')
  assert.deepEqual(taken('21:00', '10:00', ['10:00', '12:00', '12:01']), ['10:00', '12:00'])
  assert.deepEqual(taken('12:00', '14:00', ['08:00', '15:00']), ['08:00'])
})

test('every minute of a day the clock changes, a note is due from its time until one hour later at most', t => {
  const { DateTimeFormat } = Intl
  const made = new Map<string, Intl.DateTimeFormat>()
  t.mock.method(Intl, 'DateTimeFormat', function (...asked: ConstructorParameters<typeof DateTimeFormat>) {
    const key = JSON.stringify(asked)
    const format = made.get(key) ?? new DateTimeFormat(...asked)
    made.set(key, format)
    return format
  })
  for (const [from, day] of [['2026-03-28T12:00:00Z', '2026-03-29'], ['2026-10-24T12:00:00Z', '2026-10-25'], ['2026-06-09T12:00:00Z', '2026-06-10']] as const) {
    for (const at of ['00:00', '01:30', '02:00', '02:30', '03:00', '08:00', '23:30']) {
      const due = Array.from({ length: 40 * 60 }, (_, i) => new Date(Date.parse(from) + i * 60_000)).filter(now => noteDay(now, 'Europe/Paris', minuteOf(at)) === day)
      const first = due[0]
      assert.ok(first && due.length >= 60, `${day} ${at}: ${due.length} minutes`)
      for (const now of due) {
        const past = (localAt(now, 'Europe/Paris').minute - minuteOf(at) + 1440) % 1440
        assert.ok(past < 60 || now.getTime() - first.getTime() < 60 * 60_000, `${day} ${at}: ${now.toISOString()}`)
      }
    }
  }
})
