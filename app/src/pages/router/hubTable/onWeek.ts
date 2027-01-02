import type { OnStretch, OnTimes } from '../../../../../shared/index.ts'
import { onSince, weekOf } from '../../../lib/onTimes/onTimes.ts'

export type Week = { boxes: (boolean | null)[]; dayEnds: boolean[]; says: string }

export type Lasting = { week: Week; fit: boolean; good: boolean; isNew: boolean; sleptAt: string | null; tells: string }

type Gap = { from: number; to: number; asleep: boolean }

const HOUR = 3_600_000
const DAY = 24 * HOUR
const DAYS = 7
const SHORTEST = 10 * 60_000
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const overlap = (from: number, to: number, a: number, b: number): number => Math.max(0, Math.min(to, b) - Math.max(from, a))

export function gapsIn(stretches: readonly OnStretch[], from: number, to: number): Gap[] {
  const known = stretches.map(({ from: start, to: end, ended }) => ({ start: Date.parse(start), end: end === null ? to : Date.parse(end), ended })).sort((a, b) => a.start - b.start)
  const gaps: Gap[] = []
  let at = from
  let ended: OnStretch['ended'] = null
  for (const one of [...known, { start: to, end: to, ended: null }]) {
    const [start, end] = [Math.max(at, from), Math.min(one.start, to)]
    if (end - start >= SHORTEST && ended !== 'no_internet') gaps.push({ from: start, to: end, asleep: ended === 'asleep' })
    if (one.end >= at) [at, ended] = [one.end, one.ended]
  }
  return gaps
}

function dayTime(from: number, to: number): string {
  const middle = new Date((from + to) / 2)
  const day = WEEKDAYS[new Date(from).getDay()]!
  if (to - from > 10 * HOUR) return `on ${day}`
  const hour = middle.getHours()
  if (hour < 6) return `on the night to ${WEEKDAYS[middle.getDay()]!}`
  return `on ${WEEKDAYS[middle.getDay()]!} ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}`
}

function sleepsAtNight(gaps: readonly Gap[], edges: readonly Date[], from: number, to: number): boolean {
  const spans = (first: number, last: number) => edges.filter(edge => edge.getHours() === 0).map(edge => {
    const day = (hour: number) => new Date(edge.getFullYear(), edge.getMonth(), edge.getDate(), hour).getTime()
    return [Math.max(from, day(first)), Math.min(to, day(last))] as const
  }).filter(([a, b]) => b - a > HOUR)
  const off = ([a, b]: readonly [number, number]) => gaps.reduce((sum, gap) => sum + overlap(gap.from, gap.to, a, b), 0) / (b - a)
  const [nights, days] = [spans(0, 5), spans(9, 18)]
  return nights.length >= 3 && nights.filter(span => off(span) > 0.6).length >= nights.length * 0.7 && days.filter(span => off(span) < 0.35).length >= days.length * 0.7
}

const many = (n: number): string => n === 2 ? 'twice' : `${n} times`

export function lastingOf(times: OnTimes, name: string, now: Date): Lasting {
  const week = weekOf(times.computer, { since: times.since, now, days: DAYS })
  const to = now.getTime()
  const from = Math.max(week[0]!.from.getTime(), Date.parse(times.since))
  const gaps = gapsIn(times.computer, from, to)
  const boxes = week.map(({ on }) => on === null ? null : on >= 0.5)
  const dayEnds = week.map(({ to: end }) => end.getHours() === 0)
  const known = to - from
  const slept = gaps.findLast(gap => gap.asleep && gap.to < to)
  const sleptAt = slept ? new Date(slept.from).toISOString() : null
  const answer = (says: string, tells: string, fit: boolean, good = false): Lasting => ({ week: { boxes, dayEnds, says }, fit, good, isNew: known < DAY, sleptAt, tells })
  const without = 'While the hub is off or asleep, no computer can use your accounts.'
  if (known < DAY) return answer('New here', `Legan has known ${name} for less than a day, so it can’t tell yet how long it stays on. ${without}`, true)
  const [gap] = gaps
  const whole = Date.parse(times.since) <= week[0]!.from.getTime()
  const since = WEEKDAYS[new Date(from).getDay()]!
  if (!gap) return answer(whole ? 'On all week' : `On since ${since}`, `${name} was on ${whole ? 'for the whole week' : `the whole time since ${since}`}.`, true, true)
  if (gaps.length === 1 && gap.from === from && gap.to === to) return answer(whole ? 'Off all week' : `Off since ${since}`, `${name} was off ${whole ? 'for the whole week' : `the whole time since ${since}`}. ${without}`, false)
  const [does, did] = gap.asleep ? ['Asleep', 'asleep'] : ['Off', 'off']
  if (gaps.length === 1 && gap.to - gap.from < DAY) {
    const when = dayTime(gap.from, gap.to)
    return answer(`${does} ${when}`, `${name} was ${did} ${when}. ${without}`, true)
  }
  const asleep = gaps.filter(one => one.asleep).length > gaps.length / 2
  if (sleepsAtNight(gaps, week.map(box => box.from), from, to)) return answer(asleep ? 'Sleeps at night' : 'Off at night', `${name} ${asleep ? 'sleeps' : 'is off'} at night. ${without}`, false)
  const hours = Math.round(gaps.reduce((left, one) => left - (one.to - one.from), known) / known * 24)
  if (hours > 21) return answer(`${asleep ? 'Asleep' : 'Off'} ${many(gaps.length)}`, `${name} was ${asleep ? 'asleep' : 'off'} ${many(gaps.length)} in the last week. ${without}`, false)
  const day = hours < 1 ? 'less than an hour' : `about ${hours} hour${hours === 1 ? '' : 's'}`
  return answer(`On ${day} a day`, `${name} is on for ${day} a day. ${without}`, false)
}

export function spanText(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  if (minutes < 1) return 'less than a minute'
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`
  const days = Math.floor(hours / 24)
  return `${days} day${days === 1 ? '' : 's'}`
}

export function onFor(stretches: readonly OnStretch[], now: Date): string | null {
  const since = onSince(stretches)
  if (!since) return null
  const ms = now.getTime() - Date.parse(since)
  return ms < 60_000 ? 'Started just now' : ms < DAY ? `Started ${spanText(ms)} ago` : `${spanText(ms)} without a break`
}
