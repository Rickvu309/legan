import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildWarning, stoppedCheck, blockersOf, blockerWords, waitingWords } from './waiting.ts'

const blocker = { id: 'w', key: 'WO-4', name: 'Write the email' }

test('a delivered blocker says which pull request it waits for, and one that was closed says so', () => {
  assert.equal(waitingWords({ pull: null }), null)
  assert.equal(waitingWords({ pull: { number: 57, state: 'merged', otherBranch: true, target: 'next' } }), '#57 was merged into next, outside the default branch')
  assert.equal(waitingWords({ pull: { number: 57, state: 'open' } }), 'Waiting for #57 to be merged')
  assert.equal(waitingWords({ pull: { number: 57, state: 'closed' } }), '#57 was closed without being merged')
  assert.equal(waitingWords({ pull: { number: 57, state: 'open' }, stopped: true }), 'Legan stopped checking if #57 is merged')
  assert.equal(blockerWords({ ...blocker, pull: null }), 'Write the email WO-4')
  assert.equal(blockerWords({ ...blocker, pull: { number: 57, state: 'open' } }), 'Write the email WO-4. Waiting for #57 to be merged')
})

test('only a work order that is not over and not in line is blocked', () => {
  const waitsFor = [{ ...blocker, pull: null }]
  for (const stage of ['delivered', 'canceled'] as const) assert.deepEqual(blockersOf({ stage, order: {}, waitsFor }), [], stage)
  for (const stage of ['draft', 'ready', 'running', 'review', 'closed'] as const) assert.deepEqual(blockersOf({ stage, order: {}, waitsFor }), waitsFor, stage)
  assert.deepEqual(blockersOf({ stage: 'ready', order: { line: { press: 'p', at: '2027-01-11T03:00:00.000Z', why: { kind: 'not_merged', order: 'w' } } }, waitsFor }), [])
})

test('the merge check ends 14 days from delivery or when the computer is removed', () => {
  const endedAt = '2026-12-10T04:00:00Z'
  const until = Date.parse('2026-12-24T04:00:00Z')
  const delivery = { endedAt, pullRequest: { state: 'open' as const } }
  assert.equal(stoppedCheck(delivery, until - 1), null)
  assert.equal(stoppedCheck(delivery, until), 'expired')
  assert.equal(stoppedCheck({ ...delivery, unseen: { reason: 'machine_revoked' } }, until), 'removed')
  assert.equal(stoppedCheck({ ...delivery, unseen: { reason: 'machine_offline' } }, until - 1), null)
  assert.equal(stoppedCheck({ ...delivery, pullRequest: { state: 'merged' } }, until), null)
})

test('building after a release merge asks for a check of the default branch', () => {
  const text = buildWarning([{ ...blocker, pull: { state: 'merged', target: 'release', otherBranch: true, number: 57 } }])
  assert.match(text, /can’t see.*later merge/i)
  assert.match(text, /check.*default branch/i)
  assert.doesNotMatch(text, /without that work/)
  assert.match(buildWarning([{ ...blocker, pull: null }]), /without that work/)
})
