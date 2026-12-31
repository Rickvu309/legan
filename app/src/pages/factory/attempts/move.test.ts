import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunMove, WorkAttempt } from '../../../../../shared/index.ts'
import { otherPlace, type Facts } from '../target/target.ts'
import { isOnTheMove, moveEnd, movedHere, moveNote, moveWords } from './move.ts'
import { stateOf } from './words.ts'

const move = (state: RunMove['state'], more: Partial<RunMove> = {}): RunMove => ({ state, machine: 'studio', computer: 'Studio Mac', agent: 'claude', ...more })
const attempt = (moving?: RunMove, more: Partial<WorkAttempt> = {}) => ({ n: 1, order: 'o', run: 'r1', state: 'stopping', builtOn: null, target: { machine: 'desk', machineName: 'Workstation', account: 'a-desk', agent: 'claude', model: null }, ...(moving && { moving }), ...more }) as WorkAttempt
const late = { why: 'no_word', text: 'Workstation hasn’t handed over the code yet.' } as const

test('a build that moves or waits to move says so, and one that is only stopped doesn’t', () => {
  assert.deepEqual([undefined, move('stopping'), move('starting'), move('starting', { waits: late }), move('canceled'), move('refused')].map(one => [isOnTheMove(attempt(one)), moveWords(attempt(one)), stateOf(attempt(one), null).words]), [
    [false, null, 'Stopping'], [true, 'Moving to Studio Mac', 'Moving to Studio Mac'], [true, 'Moving to Studio Mac', 'Moving to Studio Mac'], [true, 'Waiting to move to Studio Mac', 'Waiting to move to Studio Mac'], [false, null, 'Stopping'], [false, null, 'Stopping'],
  ])
})

test('the note says what happens now and what starts next', () => {
  assert.match(moveNote(attempt(move('stopping'))), /Workstation stops first/)
  assert.match(moveNote(attempt(move('starting'))), /attempt 2 starts on Studio Mac/)
  assert.match(moveNote(attempt(move('starting', { waits: late }))), /^Workstation hasn’t.*when the code can come\.$/)
  assert.match(moveNote(attempt(move('starting', { waits: { why: 'not_kept', text: 'It’s too large.' } }))), /doesn’t start fresh by itself/)
})

test('the attempt that moved and the one that goes on name each other', () => {
  const first = attempt(move('moved', { next: 'r2' }), { state: 'stopped' })
  assert.equal(moveEnd(first), 'This build moved to Studio Mac.')
  assert.equal(movedHere([first], attempt(undefined, { n: 2, builtOn: { attempt: 1, how: 'commit', unfinished: true } })), 'Moved here from Workstation, with the unfinished code of attempt 1.')
  assert.equal(movedHere([first], attempt(undefined, { n: 2 })), 'Moved here from Workstation.')
  assert.equal(movedHere([attempt(move('refused'))], attempt(undefined, { n: 2 })), null)
})

test('the dialog starts with another computer that can take the build, and its own account of the same agent', () => {
  const computer = (id: string) => ({ id, name: id, os: 'Linux' }) as Facts['computers'][number]
  const account = (id: string, machine: string) => ({ id, machine, agent: 'claude', method: 'claude.ai', state: 'ready', label: id }) as Facts['accounts'][number]
  const facts = (...ids: string[]) => ({ computers: ids.map(computer), accounts: ids.map(id => account(`a-${id}`, id)), answer: null, failed: false }) as unknown as Facts
  assert.deepEqual(otherPlace(facts('desk', 'studio'), null, attempt().target), { machine: 'studio', account: 'a-studio', model: null })
  assert.equal(otherPlace(facts('desk'), null, attempt().target), null)
})
