import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FactoryPhase } from '../../../../../shared/index.ts'
import { currentPhase, dateProblem, deliveredCounts, nameTaken, daysText, isPast, moveAfter, nextPhase, overlapOf, phaseDates, phaseLength, reordered, scheduleText } from './phases.ts'

const phase = (n: number, start: string | null, end: string | null, more: Partial<FactoryPhase> = {}): FactoryPhase => ({ id: `p${n}`, project: 'portal', name: `Phase ${n}`, start, end, order: n, ...more })

const ONE = phase(1, '2026-10-21', '2026-11-17')
const TWO = phase(2, '2026-11-18', '2026-12-15')
const THREE = phase(3, '2026-12-16', '2027-01-12')
const ALL = [ONE, TWO, THREE]
const BEFORE = '2026-10-01'
const TODAY = '2026-12-01'

test('the current phase comes from today, first and last day included', () => {
  assert.deepEqual(['2026-11-17', '2026-11-18', '2026-12-15', '2026-12-16', '2027-01-13'].map(day => currentPhase(ALL, day)?.id ?? null), ['p1', 'p2', 'p2', 'p3', null])
  assert.equal(currentPhase([{ ...TWO, archivedAt: '2026-11-20T00:00:00Z' }], TODAY), null)
  assert.equal(currentPhase([phase(1, null, null), phase(2, null, '2027-01-01')], TODAY), null)
  assert.equal(currentPhase([phase(1, '2026-11-30', null)], TODAY)?.id, 'p1')
})

test('two phases that share today: the one first in the list is current', () => {
  assert.equal(currentPhase([{ ...THREE, start: '2026-12-01' }, TWO], '2026-12-10')?.id, 'p2')
})

test('the first phase starts today and lasts four weeks', () => {
  assert.deepEqual(nextPhase([], TODAY), { name: 'Phase 1', start: '2026-12-01', end: '2026-12-28', order: 0 })
})

test('the next phase starts the day after the last one, with the same length', () => {
  assert.deepEqual(nextPhase([THREE, ONE, TWO], TODAY), { name: 'Phase 4', start: '2027-01-13', end: '2027-02-09', order: 4 })
  assert.equal(nextPhase(ALL, TODAY, 14).end, '2027-01-26')
})

test('the next phase never starts in the past, and never takes a number that was used', () => {
  assert.equal(nextPhase([ONE], TODAY).start, TODAY)
  assert.equal(nextPhase([phase(9, null, null), { ...TWO, archivedAt: 'x' }], TODAY).name, 'Phase 10')
  assert.equal(nextPhase([{ ...ONE, name: 'Beta' }, { ...TWO, name: 'Launch' }], TODAY).name, 'Phase 3')
})

test('a later end pushes only the phases it runs into', () => {
  const four = phase(4, '2027-01-18', '2027-01-31')
  assert.deepEqual(moveAfter([...ALL, four], 'p2', { end: '2026-12-20' }).map(one => [one.id, one.to.start, one.to.end, one.days]), [['p3', '2026-12-21', '2027-01-17', 5]])
  assert.deepEqual(moveAfter([...ALL, four], 'p2', { end: '2026-12-22' }).map(one => [one.id, one.days]), [['p3', 7], ['p4', 2]])
})

test('an earlier end, a cleared end and an unknown phase move nothing', () => {
  assert.deepEqual(moveAfter(ALL, 'p2', { end: '2026-12-01' }), [])
  assert.deepEqual(moveAfter(ALL, 'p2', { end: null }), [])
  assert.deepEqual(moveAfter(ALL, 'p7', { end: '2027-12-01' }), [])
  assert.deepEqual(moveAfter([TWO, { ...THREE, archivedAt: 'x' }], 'p2', { end: '2027-02-01' }), [])
})

test('an overlap that was left is named', () => {
  const longer = { ...TWO, end: '2026-12-18' }
  assert.deepEqual(overlapOf([ONE, longer, THREE], THREE), { name: 'Phase 2', days: 3 })
  assert.equal(overlapOf([ONE, longer, THREE], longer), null)
  assert.equal(overlapOf(ALL, THREE), null)
})

test('moving a phase takes its length along and keeps the gaps between dates', () => {
  const short = { ...THREE, end: '2026-12-22' }
  assert.deepEqual(reordered([TWO, short], 'p3', 0, BEFORE).map(one => [one.id, one.order, one.start, one.end]), [['p3', 2, '2026-11-18', '2026-11-24'], ['p2', 3, '2026-11-25', '2026-12-22']])
  const gap = { ...THREE, start: '2026-12-20' }
  assert.equal(reordered([TWO, gap], 'p2', 1, BEFORE)[1]?.start, '2026-12-16')
})

test('a phase that has started keeps its dates, so no plan lands in the past', () => {
  assert.deepEqual(reordered([TWO, THREE], 'p3', 0, TODAY).map(one => [one.id, one.order, one.start, one.end]), [['p3', 2, THREE.start, THREE.end], ['p2', 3, TWO.start, TWO.end]])
})

test('a phase without dates moves without changing any date, and nothing moves past the ends', () => {
  const bare = phase(4, null, null)
  assert.deepEqual(reordered([TWO, THREE, bare], 'p4', 0, BEFORE).map(one => [one.id, one.order, one.start]), [['p4', 2, null], ['p2', 3, TWO.start], ['p3', 4, THREE.start]])
  assert.deepEqual(reordered([TWO, THREE], 'p2', -1, BEFORE), [])
})

test('phases that share an order get their own when one moves', () => {
  assert.deepEqual(reordered([{ ...TWO, order: 0 }, { ...THREE, order: 0 }], 'p3', 0, BEFORE).map(one => one.order), [0, 1])
})

test('an end before the start is refused with the day to choose from', () => {
  assert.equal(dateProblem({ start: '2026-11-18', end: '2026-11-17' }, 'end'), 'The end can’t be before the start. Choose Nov 18, 2026 or later.')
  assert.match(dateProblem({ start: '2026-11-18', end: '2026-11-17' }, 'start')!, /Choose Nov 17, 2026 or earlier/)
  assert.equal(dateProblem({ start: '2026-11-18', end: '2026-11-18' }, 'end'), null)
  assert.equal(dateProblem({ start: null, end: '2026-11-18' }, 'end'), null)
})

test('dates and lengths in words', () => {
  assert.equal(phaseDates(TWO), 'Nov 18 – Dec 15, 2026')
  assert.equal(phaseDates(TWO, TODAY), 'Nov 18 – Dec 15')
  assert.equal(phaseDates(THREE, TODAY), 'Dec 16, 2026 – Jan 12, 2027')
  assert.deepEqual([phaseDates(phase(1, '2026-12-01', null), TODAY), phaseDates(phase(1, null, '2026-12-01'), TODAY), phaseDates(phase(1, null, null))], ['From Dec 1', 'Until Dec 1', 'No dates'])
  assert.deepEqual([1, 6, 7, 10, 28].map(daysText), ['1 day', '6 days', '1 week', '10 days', '4 weeks'])
  assert.deepEqual([phaseLength(TWO), phaseLength(phase(1, '2026-12-01', null))], ['4 weeks', null])
})

test('the schedule in one sentence', () => {
  assert.equal(scheduleText(ALL, '2026-12-14'), 'Phase 2 is the current phase. 1 day left.')
  assert.equal(scheduleText(ALL, '2026-12-15'), 'Phase 2 is the current phase. It ends today.')
  assert.equal(scheduleText([THREE], TODAY), 'No phase today. Phase 3 starts Dec 16.')
  assert.equal(scheduleText([ONE], TODAY), 'No phase today.')
})

test('ended and archived phases are past', () => {
  assert.deepEqual([ONE, TWO, { ...THREE, archivedAt: 'x' }, phase(5, null, null)].map(one => isPast(one, TODAY)), [true, false, true, false])
})

test('a phase counts its delivered work orders and leaves canceled ones out', () => {
  const counts = deliveredCounts([{ phase: 'a', stage: 'delivered' }, { phase: 'a', stage: 'ready' }, { phase: 'a', stage: 'canceled' }, { phase: null, stage: 'ready' }])
  assert.deepEqual([...counts], [['a', '1 of 2 delivered']])
})

test('a name is taken in any case, but not by an archived phase', () => {
  const named = (id: string, name: string, archivedAt: string | null = null) => ({ id, project: 'p', name, start: null, end: null, order: 0, archivedAt })
  assert.equal(nameTaken([named('a', 'Beta')], 'b', ' beta '), true)
  assert.equal(nameTaken([named('a', 'Beta')], 'a', 'beta'), false)
  assert.equal(nameTaken([named('a', 'Beta', '2027-01-01')], 'b', 'Beta'), false)
})

test('reviewing a phase name checks only other active phases in the same project', () => {
  const other = { ...TWO, project: 'elsewhere' }
  assert.equal(nameTaken([ONE, other], ONE.id, TWO.name), false)
  assert.equal(nameTaken([ONE, other, { ...THREE, name: TWO.name }], ONE.id, TWO.name), true)
})
