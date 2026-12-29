import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunRead } from '../../../../shared/index.ts'
import { readLine } from './readWords.ts'

const REPO = 'github.com/acme/app'
const said = (read: RunRead) => readLine({ state: 'done', read })

test('a chat says which commit it could read, and how many files were left out', () => {
  const commit = 'abcdef0'.padEnd(40, '1')
  assert.equal(said({ repository: REPO, commit }), 'Could read acme/app at abcdef0.')
  assert.equal(said({ repository: REPO, commit, leftOut: 1 }), 'Could read acme/app at abcdef0. 1 file that may hold a key or password was left out.')
  assert.equal(said({ repository: 'git.example.com/a/b', commit, leftOut: 3 }), 'Could read git.example.com/a/b at abcdef0. 3 files that may hold keys or passwords were left out.')
})

test('a chat without the code says why and what to do next', () => {
  const reasons: NonNullable<RunRead['reason']>[] = ['no_computer', 'signed_out', 'offline', 'paused', 'computer_not_ready', 'elsewhere', 'old_runner', 'too_large', 'not_ready', 'failed']
  for (const reason of reasons) {
    const line = said({ repository: REPO, reason, computer: 'Laptop' })!
    assert.match(line, /^Answered without the code\. /, reason)
    assert.match(line, /ask again|new chat|new question|Choose a smaller|Ask again/, reason)
  }
  const old = { repository: REPO, reason: 'old_runner' } as const
  const first = 'Answered without the code. Legan on the computer of this chat was too old to read acme/app.'
  assert.equal(said(old), `${first} A new question can read it once Legan there is updated.`)
  assert.equal(readLine({ state: 'done', read: old }, false, {}), `${first} It updates itself when it is idle, so ask again later.`)
  assert.equal(readLine({ state: 'done', read: old }, false, { notTaken: { version: '9.0.0', why: 'needs_command' }, updateCommand: 'update' }), `${first} The computer’s page shows the command for the update. Run it on that computer, then ask again.`)
  assert.match(said({ repository: REPO, reason: 'signed_out', computer: 'Laptop' })!, /on “Laptop”, where Claude Code needs a sign-in/)
})

test('a chat says nothing before it is known, or when the project has no repository', () => {
  assert.equal(said({ repository: REPO }), null)
  assert.equal(readLine(null), null)
  assert.equal(readLine({ state: 'done' }), null)
})

test('only a run that answered, or asked a question, says what it read or that it answered without the code', () => {
  const reads: RunRead[] = [{ repository: REPO, reason: 'no_computer' }, { repository: REPO, commit: 'a'.repeat(40) }]
  for (const read of reads) {
    for (const state of ['done', 'waiting_input'] as const) assert.ok(readLine({ state, read }), state)
    for (const state of ['queued', 'running', 'lost', 'failed', 'stopped'] as const) assert.equal(readLine({ state, read }), null, state)
  }
})

test('a chat without the code still says so when this page does not know the reason', () => {
  assert.equal(said({ repository: REPO, reason: 'newer_reason' as never }), 'Answered without the code.')
})

test('a chat points to Router in Office and to Settings, Computers in Factory', () => {
  for (const reason of ['no_computer', 'paused', 'computer_not_ready'] as const) {
    const run = { state: 'done' as const, read: { repository: REPO, reason, computer: 'Studio Mac' } }
    const office = readLine(run, false)!
    assert.match(office, /in Router, then ask again\./)
    assert.equal(readLine(run, true), office.replace('Router', 'Settings, Computers'))
  }
})
