import type { OnStretch, OnTimes } from './hubShapes.ts'

export type Week = { boxes: (boolean | null)[]; dayEnds: boolean[]; says: string }

export type Lasting = { week: Week; fit: boolean; good: boolean; tells: string }

type Gap = { from: number; to: number; asleep: boolean }

const HOUR = 3_600_000
const DAY = 24 * HOUR
const DAYS = 7
const BOX_HOURS = 4
const BOXES = DAYS * 24 / BOX_HOURS
const SHORTEST = 10 * 60_000
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const overlap = (from: number, to: number, a: number, b: number): number => Math.max(0, Math.min(to, b) - Math.max(from, a))

function boxEdges(now: Date): Date[] {
  const last = new Date(now.getFullYear(), now.getMonth(), now.getDate(), (Math.floor(now.getHours() / BOX_HOURS) + 1) * BOX_HOURS)
  return Array.from({ length: BOXES + 1 }, (_, i) => new Date(last.getFullYear(), last.getMonth(), last.getDate(), last.getHours() - (BOXES - i) * BOX_HOURS))
}

function gapsIn(stretches: readonly OnStretch[], from: number, to: number): Gap[] {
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

export function weekOf(times: OnTimes, name: string, now: Date): Lasting {
  const edges = boxEdges(now)
  const to = now.getTime()
  const from = Math.max(edges[0]!.getTime(), Date.parse(times.since))
  const gaps = gapsIn(times.computer, from, to)
  const boxes = edges.slice(1).map((edge, i) => {
    const [a, b] = [Math.max(edges[i]!.getTime(), from), Math.min(edge.getTime(), to)]
    return b <= a ? null : gaps.reduce((sum, gap) => sum + overlap(gap.from, gap.to, a, b), 0) < (b - a) / 2
  })
  const dayEnds = edges.slice(1).map(edge => edge.getHours() === 0)
  const answer = (says: string, tells: string, fit: boolean, good = false): Lasting => ({ week: { boxes, dayEnds, says }, fit, good, tells })
  const without = 'While the hub is off or asleep, no computer can use your accounts.'
  const known = to - from
  if (known < DAY) return answer('New here', `Legan has known ${name} for less than a day, so it can’t say yet how long it stays on. ${without}`, true)
  const [gap] = gaps
  const whole = known > (DAYS - 1) * DAY
  const since = WEEKDAYS[new Date(from).getDay()]!
  if (!gap) return answer(whole ? 'On all week' : `On since ${since}`, `${name} was on ${whole ? 'for the whole week' : `the whole time since ${since}`}, so the others can count on it.`, true, true)
  const [does, did] = gap.asleep ? ['Asleep', 'asleep'] : ['Off', 'off']
  if (gaps.length === 1 && gap.to - gap.from < DAY) {
    const when = dayTime(gap.from, gap.to)
    return answer(`${does} ${when}`, `${name} was ${did} ${when}. ${without}`, true)
  }
  const asleep = gaps.filter(one => one.asleep).length > gaps.length / 2
  if (sleepsAtNight(gaps, edges, from, to)) return answer(asleep ? 'Sleeps at night' : 'Off at night', `${name} ${asleep ? 'sleeps' : 'is off'} at night. ${without}`, false)
  const hours = Math.round(gaps.reduce((left, one) => left - (one.to - one.from), known) / known * 24)
  if (hours > 21) return answer(`${asleep ? 'Asleep' : 'Off'} ${many(gaps.length)}`, `${name} was ${asleep ? 'asleep' : 'off'} ${many(gaps.length)} in the last week. ${without}`, false)
  const day = hours < 1 ? 'less than an hour' : `about ${hours} hour${hours === 1 ? '' : 's'}`
  return answer(`On ${day} a day`, `${name} is on for ${day} a day. ${without}`, false)
}

export function onFor(stretches: readonly OnStretch[], now: Date): string | null {
  const running = stretches.find(({ to }) => to === null)
  if (!running) return null
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(running.from)) / 60_000))
  if (minutes < 1) return 'Started just now'
  if (minutes < 60) return `Started ${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Started ${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.floor(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} without a break`
}
