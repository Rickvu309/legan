import assert from 'node:assert/strict'
import test from 'node:test'
import type { OnStretch, Silence } from '../../../../../shared/index.ts'
import { lastingOf, onFor } from './onWeek.ts'

const NOW = new Date(2026, 11, 16, 13, 31)
const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
const on = (from: string, to: string | null = null, ended: Silence | null = to === null ? null : 'not_heard'): OnStretch => ({ from, to, ended })
const week = (computer: OnStretch[], since = at(1)) => lastingOf({ since, computer, hub: [] }, 'Mini', NOW)
const days = (from: number, to: number, ended: Silence = 'not_heard') => Array.from({ length: 10 }, (_, i) => on(at(7 + i, from), 7 + i === 16 && to > 13 ? null : at(7 + i, to), 7 + i === 16 && to > 13 ? null : ended))

test('42 boxes of four hours up to the end of today, with a gap after each midnight', () => {
  const { boxes, dayEnds } = week([on(at(1))]).week
  assert.equal(boxes.length, 42)
  assert.deepEqual(boxes, [...Array<boolean>(40).fill(true), null, null])
  assert.deepEqual(dayEnds.flatMap((ends, i) => ends ? [i] : []), [5, 11, 17, 23, 29, 35, 41])
})

test('a computer that was never off', () => {
  const { week: { says }, fit, good, tells } = week([on(at(1))])
  assert.deepEqual([says, fit, good, tells], ['On all week', true, true, 'Mini was on for the whole week, so the others can count on it.'])
})

test('one break is named by its day and its part of the day', () => {
  const broken = (from: string, to: string, ended: Silence = 'not_heard') => week([on(at(1), from, ended), on(to)])
  assert.equal(broken(at(13, 7), at(13, 11)).week.says, 'Off on Sunday morning')
  assert.equal(broken(at(12, 13), at(12, 16), 'asleep').week.says, 'Asleep on Saturday afternoon')
  assert.equal(broken(at(14, 19), at(14, 22)).week.says, 'Off on Monday evening')
  assert.equal(broken(at(14, 23), at(15, 5)).week.says, 'Off on the night to Tuesday')
  assert.equal(broken(at(14, 6), at(14, 21)).week.says, 'Off on Monday')
  const { good, fit, tells, week: { boxes } } = broken(at(13, 8), at(13, 16))
  assert.deepEqual([good, fit], [false, true])
  assert.equal(tells, 'Mini was off on Sunday. While the hub is off or asleep, no computer can use your accounts.'.replace('on Sunday', 'on Sunday afternoon'))
  assert.equal(boxes.filter(box => box === false).length, 2)
})

test('a break without internet counts as on, and a few minutes are no break', () => {
  assert.equal(week([on(at(1), at(13, 7), 'no_internet'), on(at(13, 12))]).week.says, 'On all week')
  assert.equal(week([on(at(1), at(13, 7)), on(at(13, 7, 5))]).week.says, 'On all week')
})

test('a computer that sleeps every night, and one that is on for some hours', () => {
  assert.equal(week(days(7, 23, 'asleep')).week.says, 'Sleeps at night')
  assert.equal(week(days(7, 23)).week.says, 'Off at night')
  assert.equal(week(days(7, 23)).fit, false)
  assert.equal(week(days(9, 13)).week.says, 'On about 4 hours a day')
  assert.deepEqual([week([on(at(1), at(8))]).week.says, week([on(at(1), at(8))]).tells], ['Off all week', 'Mini was off for the whole week. While the hub is off or asleep, no computer can use your accounts.'])
  assert.equal(week([on(at(1), at(9)), on(at(14, 3), at(14, 5))]).week.says, 'On less than an hour a day')
})

test('some short breaks are counted', () => {
  const says = week([on(at(1), at(12, 9)), on(at(12, 11), at(14, 9)), on(at(14, 11))])
  assert.deepEqual([says.week.says, says.fit], ['Off twice', false])
})

test('what Legan never saw stays empty and is never called off', () => {
  const young = week([on(at(14, 12))], at(14, 12))
  assert.equal(young.week.says, 'On since Monday')
  assert.equal(young.week.boxes.filter(box => box === null).length, 29)
  assert.ok(!young.week.boxes.includes(false))
  const fresh = week([on(at(16, 12))], at(16, 12))
  assert.deepEqual([fresh.week.says, fresh.good], ['New here', false])
})

test('a computer that is silent now has its break up to now', () => {
  const { week: { boxes } } = week([on(at(1), at(16, 1))])
  assert.deepEqual(boxes.slice(-6), [false, false, false, false, null, null])
})

test('how long the hub has been on', () => {
  assert.equal(onFor([on(at(16, 13, 17))], NOW), 'Started 14 minutes ago')
  assert.equal(onFor([on(at(16, 13, 31))], NOW), 'Started just now')
  assert.equal(onFor([on(at(16, 12, 20))], NOW), 'Started 1 hour ago')
  assert.equal(onFor([on(at(1), at(5)), on(at(14, 12))], NOW), '2 days without a break')
  assert.equal(onFor([on(at(1), at(5))], NOW), null)
})
