import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunMove, WorkAttempt } from '../../../../../shared/index.ts'
import { otherPlace, type Facts } from '../target/target.ts'
import { canCancel, isOnTheMove, moveEnd, movedHere, moveNote, moveSubject, moveWords } from './move.ts'
import { createRequests } from './requests.ts'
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
  assert.equal(moveNote(attempt(move('starting', { waits: { why: 'not_yet', text: 'Legan tries again.' } }))), 'Legan tries again.')
})

test('the attempt that moved and the one that goes on name each other', () => {
  const first = attempt(move('moved', { next: 'r2' }), { state: 'stopped' })
  assert.equal(moveEnd([first], first), 'This build moved to Studio Mac.')
  assert.equal(movedHere([first], attempt(undefined, { n: 2, builtOn: { attempt: 1, how: 'commit', unfinished: true } })), 'Moved here from Workstation, with the unfinished code of attempt 1.')
  assert.equal(movedHere([first], attempt(undefined, { n: 2 })), 'Moved here from Workstation.')
  const coming = attempt(undefined, { n: 2, state: 'running', builtOn: { attempt: 1, how: 'summary', coming: true, unfinished: true } })
  assert.equal(movedHere([first], coming), 'Moved here from Workstation. The unfinished code of attempt 1 comes along.')
  assert.equal(movedHere([first], { ...coming, state: 'failed' }), 'Moved here from Workstation.')
  assert.equal(movedHere([attempt(move('refused'))], attempt(undefined, { n: 2 })), null)
})

test('a move whose code didn’t arrive isn’t told as done, and says how to go on while that is on offer', () => {
  const first = attempt(move('moved', { next: 'r2' }), { state: 'stopped' })
  const second = (why: string) => attempt(undefined, { n: 2, state: 'failed', reason: 'unfinished_not_here', builtOn: { attempt: 1, how: 'summary', why, unfinished: true } })
  const missed = 'The move to Studio Mac didn’t work, because the unfinished code didn’t arrive there.'
  assert.equal(moveEnd([first, second('commit_missing')], first), `${missed} To go on from it, select Go on from the unfinished code.`)
  assert.equal(moveEnd([first, second('commit_gone')], first), missed)
  assert.equal(moveEnd([first, second('proxy_cut'), attempt(undefined, { n: 3 })], first), missed)
  assert.equal(moveEnd([first, attempt(undefined, { ...second('proxy_cut'), order: 'other' })], first), 'This build moved to Studio Mac.')
  assert.equal(movedHere([first], second('commit_missing')), 'Moved here from Workstation.')
})

test('a move can be canceled only until the first computer has been told to stop', () => {
  assert.deepEqual([undefined, move('stopping'), move('stopping', { sent: true }), move('starting')].map(one => canCancel(attempt(one))), [false, true, false, false])
})

test('the dialog starts with another computer that can take the build, and its own account of the same agent', () => {
  const computer = (id: string) => ({ id, name: id, os: 'Linux' }) as Facts['computers'][number]
  const account = (id: string, machine: string) => ({ id, machine, agent: 'claude', method: 'claude.ai', state: 'ready', label: id }) as Facts['accounts'][number]
  const facts = (...ids: string[]) => ({ computers: ids.map(computer), accounts: ids.map(id => account(`a-${id}`, id)), answer: null, failed: false }) as unknown as Facts
  assert.deepEqual(otherPlace(facts('desk', 'studio'), null, attempt().target), { machine: 'studio', account: 'a-studio', model: null })
  assert.equal(otherPlace(facts('desk'), null, attempt().target), null)
})

test('a retry of one move keeps its request and a move after another one gets its own', async () => {
  let made = 0
  const requests = createRequests(() => `id-${++made}`)
  const to = { machine: 'studio', account: 'a-studio', model: null }
  const press = (moving?: RunMove) => requests.send(moveSubject(attempt(moving), to), async id => { throw new Error(id) })
  await assert.rejects(press(), /id-1/)
  await assert.rejects(press(), /id-1/)
  await assert.rejects(press(move('canceled', { id: 'one' })), /id-2/)
  await assert.rejects(press(move('canceled', { id: 'one' })), /id-2/)
  await assert.rejects(press(move('canceled', { id: 'two' })), /id-3/)
  await assert.rejects(press(move('canceled')), /id-4/)
})
