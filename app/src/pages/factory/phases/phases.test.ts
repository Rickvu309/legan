import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lengthText, nextPhase, overlapOf, phaseState } from './phases.ts'

const phase = (name: string, start: string | null, end: string | null, order = 1) => ({ id: name, project: 'x', name, start, end, order })

test('a phase is current on its first and its last day', () => {
  const one = phase('One', '2027-01-04', '2027-01-17')
  assert.deepEqual(['2027-01-03', '2027-01-04', '2027-01-17', '2027-01-18'].map(day => phaseState(one, [one], day)), ['planned', 'current', 'current', 'done'])
})

test('only the first of the phases that run today is current, and the next takes over when it ends', () => {
  const all = [phase('One', '2027-01-04', '2027-01-17'), phase('Two', '2027-01-11', '2027-01-24', 2), phase('Three', '2027-01-12', null, 3)]
  const on = (day: string) => all.map(one => phaseState(one, all, day))
  assert.deepEqual(on('2027-01-13'), ['current', 'planned', 'planned'])
  assert.deepEqual(on('2027-01-18'), ['done', 'current', 'planned'])
  assert.deepEqual(on('2027-01-25'), ['done', 'done', 'current'])
})

test('a phase without a start has no dates until its end is past', () => {
  const one = phase('One', null, '2027-01-17')
  assert.deepEqual(['2027-01-17', '2027-01-18'].map(day => phaseState(one, [one], day)), ['undated', 'done'])
})

test('the next phase starts the day after the last one, as long, with a free name', () => {
  const next = nextPhase([phase('Phase 1', '2027-01-04', '2027-01-17'), phase('Phase 3', '2027-01-18', '2027-02-14', 2)], 'x')
  assert.deepEqual([next.name, next.start, next.end, next.order], ['Phase 4', '2027-02-15', '2027-03-14', 3])
  assert.deepEqual([nextPhase([phase('Later', null, null)], 'x').start], [null])
})

test('an overlap is told on the phase that starts later', () => {
  const [one, two, three] = [phase('One', '2027-01-04', '2027-01-17'), phase('Two', '2027-01-17', '2027-01-30', 2), phase('Three', '2027-01-31', '2027-02-02', 3)]
  const all = [one, two, three]
  assert.deepEqual(all.map(each => overlapOf(all, each)?.id ?? null), [null, 'One', null])
})

test('two phases on the same days warn once, and a phase without dates never does', () => {
  const all = [phase('One', '2027-01-04', '2027-01-17'), phase('Two', '2027-01-04', '2027-01-17', 2), phase('Three', null, '2027-01-10', 3)]
  assert.deepEqual(all.map(each => overlapOf(all, each)?.id ?? null), [null, 'One', null])
})

test('a length is in weeks when it is whole weeks', () => {
  assert.deepEqual([['2027-01-04', '2027-01-17'], ['2027-01-04', '2027-01-10'], ['2027-01-04', '2027-01-04'], ['2027-03-07', '2027-03-20'], ['2027-01-04', '2027-01-01']].map(([start, end]) => lengthText({ start: start!, end: end! })), ['2 weeks', '1 week', '1 day', '2 weeks', ''])
})
