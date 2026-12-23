import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextPhase, phaseState } from './phases.ts'

const phase = (name: string, start: string | null, end: string | null, order = 1) => ({ id: name, project: 'x', name, start, end, order })

test('a phase is current on its first and its last day', () => {
  const at = (day: string) => phaseState({ start: '2027-01-04', end: '2027-01-17' }, day)
  assert.deepEqual(['2027-01-03', '2027-01-04', '2027-01-17', '2027-01-18'].map(at), ['planned', 'current', 'current', 'done'])
  assert.equal(phaseState({ start: null, end: '2027-01-17' }, '2027-01-04'), 'undated')
})

test('the next phase starts the day after the last one, as long, with a free name', () => {
  const next = nextPhase([phase('Phase 1', '2027-01-04', '2027-01-17'), phase('Phase 3', '2027-01-18', '2027-02-14', 2)], 'x')
  assert.deepEqual([next.name, next.start, next.end, next.order], ['Phase 4', '2027-02-15', '2027-03-14', 3])
  assert.deepEqual([nextPhase([phase('Later', null, null)], 'x').start], [null])
})
