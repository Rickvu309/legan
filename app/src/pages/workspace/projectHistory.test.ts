import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { ProjectDay } from '../../../../shared/index.ts'
import { demo } from '../../data/demo.ts'
import { changesOf, cornersOf, countsOn, dayNumber, isoOf, placeTicks, sparkOf, todayIn, zoneOf } from './projectHistory.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { getState, startStore } = await import('../../lib/store.ts')
const { projectsWithProgress } = await import('./projectProgress.ts')
const areas = await Promise.all(['assist', 'issue', 'issues-list', 'org', 'reviews', 'settings', 'workspace'].map(page => import(`../${page}/data.ts`)))
const pages = await Promise.all(['assist', 'issue', 'org', 'reviews', 'settings', 'workspace'].map(page => import(`../${page}/demo.ts`)))

const point = (day: string, done: number, active: number, todo: number): ProjectDay => ({ day, done, active, todo })
const now = { done: 2, active: 1, todo: 1 }
const TODAY = '2027-01-10'
const shown = (changes: ReturnType<typeof changesOf>) => changes.map(at => [isoOf(at.day), at.done, at.started, at.scope])

test('past days come from the history and today comes from the counts on the page', () => {
  const history = [point('2027-01-04', 0, 1, 1), point('2027-01-08', 1, 1, 1), point(TODAY, 0, 0, 9), point('2027-01-11', 0, 0, 9)]
  assert.deepEqual(shown(changesOf(history, now, TODAY)), [['2027-01-04', 0, 1, 2], ['2027-01-08', 1, 2, 3], [TODAY, 2, 3, 4]])
})

test('a project that began today, or has no history, has no line', () => {
  for (const history of [undefined, [], [point(TODAY, 2, 1, 1)]]) {
    const changes = changesOf(history, now, TODAY)
    assert.deepEqual(changes, [])
    assert.equal(sparkOf(changes), null)
  }
})

test('days between two changes hold the counts of the earlier one, and days before the first hold none', () => {
  const changes = changesOf([point('2027-01-04', 0, 1, 1), point('2027-01-08', 1, 1, 1)], now, TODAY)
  assert.deepEqual(['2027-01-03', '2027-01-04', '2027-01-07', '2027-01-08', '2027-01-09'].map(day => countsOn(changes, dayNumber(day)).scope), [0, 2, 2, 3, 3])
  assert.deepEqual(shown(cornersOf(changes, dayNumber('2027-01-02'))).map(([day, , , scope]) => [day, scope]),
    [['2027-01-02', 0], ['2027-01-03', 0], ['2027-01-04', 2], ['2027-01-07', 2], ['2027-01-08', 3], ['2027-01-09', 3], [TODAY, 4]])
  assert.deepEqual(sparkOf(changes), { done: [0, 0, 0, 0, 0, 1, 1, 2], scope: [0, 2, 2, 2, 2, 3, 3, 4] })
})

test('a long history gives the small line few points, and still ends on today', () => {
  const spark = sparkOf(changesOf([point('2025-01-01', 0, 0, 1), point('2026-12-30', 1, 1, 0)], now, TODAY))!
  assert.ok(spark.done.length <= 24)
  assert.deepEqual([spark.done.at(-1), spark.scope.at(-1), spark.scope[0]], [2, 4, 0])
})

test('the time zone in the settings decides the day', () => {
  const late = new Date('2027-01-04T17:30:00Z')
  assert.equal(todayIn(zoneOf('Ho Chi Minh City (GMT+7)'), late), '2027-01-05')
  assert.equal(todayIn(zoneOf('Los Angeles (GMT-8)'), late), '2027-01-04')
  assert.equal(todayIn(zoneOf('London (GMT+0)'), late), '2027-01-04')
  assert.equal(todayIn(zoneOf('Asia/Ho_Chi_Minh'), late), '2027-01-05')
  const summer = new Date('2027-07-04T22:30:00Z')
  assert.equal(todayIn(zoneOf('Berlin (GMT+1)'), summer), '2027-07-05')
  assert.equal(todayIn(zoneOf('London (GMT+0)'), new Date('2027-07-04T23:30:00Z')), '2027-07-05')
  const own = new Intl.DateTimeFormat().resolvedOptions().timeZone
  for (const unknown of ['', undefined, 'Nowhere']) assert.equal(zoneOf(unknown), own)
})

test('date labels stay inside the chart, in order and apart', () => {
  const placed = placeTicks([{ day: 0, label: 'Jan 1' }, { day: 29, label: 'Jan 30' }, { day: 30, label: 'Jan 31, 2028' }, { day: 30, label: 'again' }], day => day * 10, 300)
  assert.deepEqual(placed.map(tick => tick.label), ['Jan 1', 'Jan 30', 'Jan 31, 2028'])
  const edges = placed.map(({ x, label }) => [x - label.length * 3, x + label.length * 3] as const)
  assert.ok(edges[0]![0] >= 0 && edges[2]![1] <= 300)
  assert.ok(edges[0]![1] < edges[1]![0] && edges[1]![1] < edges[2]![0])
})

test('the server counts a past day by the rule the page counts today with', () => {
  const [app, server] = ['./countedAs.ts', '../../../../server/src/modules/workspace/countedAs.ts'].map(path => readFileSync(new URL(path, import.meta.url), 'utf8'))
  assert.equal(app, server, 'copy server/src/modules/workspace/countedAs.ts over app/src/pages/workspace/countedAs.ts')
})

test('the history of each demo project ends on the counts its page shows', () => {
  startStore([demo.seeded, ...areas, ...pages, demo.added])
  const { projects, issues, projectHistory } = getState()
  assert.ok(typeof projectHistory === 'object')
  const last = Object.fromEntries(Object.entries(projectHistory).map(([id, days]) => [id, days.at(-1)]))
  const counted = projectsWithProgress(projects, issues).filter(p => p.issues)
  assert.deepEqual(Object.keys(last).toSorted(), counted.map(p => p.id).toSorted())
  for (const p of counted) assert.deepEqual({ ...last[p.id], day: '' }, { ...p.counts, day: '' }, p.id)
})
