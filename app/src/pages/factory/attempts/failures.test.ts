import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { failureOf, stoppedLine } from './failures.ts'

const target = { machine: 'm1', machineName: 'Studio Mac', accountMachine: 'm2', accountMachineName: 'Workstation', agent: 'claude' } as WorkAttempt['target']
const attempt = (state: WorkAttempt['state'], reason: string | null, error: string | null = null) => ({ state, reason, error, target, repository: 'github.com/kestrel/client-portal' })

test('losing contact, stopping and failing are three different things', () => {
  assert.equal(failureOf(attempt('lost', null))?.title, 'Lost contact with Studio Mac')
  assert.equal(failureOf(attempt('lost', null))?.blocks, 'machine_offline')
  assert.match(failureOf(attempt('lost', null))!.text, /comes back, this build goes on/)
  assert.equal(failureOf(attempt('stopped', null)), null)
  assert.equal(failureOf(attempt('done', null)), null)
  assert.deepEqual(failureOf(attempt('failed', 'no_changes')), { title: 'The agent finished without changing a file', text: 'Say in the work order what should change, then build again.', about: 'm1' })
})

test('a stopped build says who stopped it and what is left', () => {
  assert.equal(stoppedLine(attempt('stopped', null), { began: true, byYou: true }), 'You stopped this build. What it had written is kept on Studio Mac.')
  assert.equal(stoppedLine(attempt('stopped', null), { began: false, byYou: true }), 'You stopped this build before it started, so nothing was written.')
  assert.doesNotMatch(stoppedLine(attempt('stopped', null), { began: true, byYou: false })!, /You stopped/)
  assert.equal(stoppedLine(attempt('failed', null), { began: true, byYou: true }), null)
})

test('a computer or account reason names it and carries its own way out', () => {
  assert.deepEqual(failureOf(attempt('failed', 'account_expired')), { title: 'The Claude Code sign-in on Workstation has expired', text: 'Sign in on Workstation with this command.', command: '~/.legan/bin/legan account login claude', about: 'm2', blocks: 'account_expired' })
  assert.deepEqual(failureOf(attempt('failed', 'machine_paused')), { title: 'Studio Mac is paused, so it takes no new work', text: 'Resume it in Settings.', action: { does: 'open_computers', label: 'Open Computers' }, about: 'm1', blocks: 'machine_paused' })
  assert.equal(failureOf(attempt('failed', 'machine_unsupported'))?.title, 'Studio Mac runs Windows, and builds need macOS or Linux')
  assert.equal(failureOf(attempt('failed', 'tree_too_large'))?.title, 'client-portal is too large to send to Workstation')
})

test('a reason nobody knows shows the server’s own sentence, and so does none at all', () => {
  assert.deepEqual(failureOf(attempt('failed', 'something_new', 'The disk is full.')), { title: 'The build failed', text: 'The disk is full.', about: 'm1' })
  assert.equal(failureOf(attempt('failed', 'constructor', 'The disk is full.'))?.title, 'The build failed')
  assert.equal(failureOf(attempt('failed', null))?.text, 'Legan has no reason for it. Build again.')
  assert.equal(failureOf(attempt('failed', 'sandbox_unavailable', 'The sandbox stopped.'))?.text, 'The sandbox stopped.')
})

test('a removed computer that only held the account is not mistaken for the one that built', () => {
  const removed = failureOf(attempt('failed', 'machine_revoked', 'The computer with the account was removed from Legan.'))
  assert.deepEqual([removed?.title, removed?.text], ['A computer this build used was removed from Legan', 'The computer with the account was removed from Legan.'])
  const same = { ...attempt('failed', 'machine_revoked'), target: { ...target, accountMachine: 'm1', accountMachineName: 'Studio Mac' } }
  assert.equal(failureOf(same)?.title, 'Studio Mac was removed from Legan')
})
