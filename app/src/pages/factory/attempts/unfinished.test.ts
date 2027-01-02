import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { nowMs } from '../kit/clock.ts'
import { choiceNote, goesOnFrom, isStuck, leftOutNote, startsWhere, unfinishedLine } from './unfinished.ts'

const day = 86_400_000
const inDays = (days: number) => new Date(nowMs() + days * day).toISOString()
const kept = (days = 5): WorkAttempt['unfinished'] => ({ commit: 'a'.repeat(40), until: inDays(days) })
const attempt = (n: number, more: Partial<WorkAttempt> = {}) => ({ n, order: 'o', evidence: null, target: { machine: 'studio', machineName: 'Studio Mac' }, ...more }) as WorkAttempt
const HERE = [{ id: 'studio' }]
const evidence = {} as WorkAttempt['evidence']

test('the newest unfinished code is offered, until an attempt finishes, the days are over or its computer is gone', () => {
  const from = (attempts: WorkAttempt[], computers = HERE) => goesOnFrom({ id: 'o' }, attempts, computers)?.n ?? null
  assert.equal(from([attempt(1, { unfinished: kept() })]), 1)
  assert.equal(from([attempt(1, { unfinished: kept() }), attempt(2, { unfinished: { why: 'nothing' } })]), 1)
  assert.equal(from([attempt(1, { unfinished: kept() }), attempt(2, { evidence })]), null)
  assert.equal(from([attempt(1, { unfinished: kept(-1) })]), null)
  assert.equal(from([attempt(1, { unfinished: kept() })], []), null)
  assert.equal(from([attempt(1, { unfinished: { why: 'change_holds_key' } })]), null)
  const without = (why: string) => attempt(2, { reason: 'unfinished_not_here', builtOn: { attempt: 1, how: 'summary', unfinished: true, why } })
  assert.deepEqual(['proxy_off', 'commit_missing', 'repo_missing', 'commit_gone'].map(why => from([attempt(1, { unfinished: kept() }), without(why)])), [1, 1, 1, null])
})

test('unfinished code is offered only on the start it was made from', () => {
  const pull = { number: 7, head: 'a'.repeat(40) }
  assert.equal(startsWhere(attempt(1), null), true)
  assert.equal(startsWhere(attempt(2, { onto: pull }), pull), true)
  assert.equal(startsWhere(attempt(2, { onto: pull }), { ...pull, head: 'b'.repeat(40) }), false)
  assert.equal(startsWhere(attempt(2, { onto: pull }), null), false)
  assert.equal(startsWhere(attempt(1), pull), false)
  assert.equal(startsWhere(attempt(2, { onto: pull }), { ...pull, target: 'main' }), true)
  assert.equal(startsWhere(attempt(2, { onto: pull }), { ...pull, target: 'release', otherBranch: true }), false)
  assert.equal(startsWhere(attempt(2, { onto: { ...pull, target: 'main' } }), { ...pull, target: 'release', otherBranch: true }), false)
  assert.equal(leftOutNote(attempt(2)), 'The pull request changed after attempt 2 started, so the next build can’t go on from what attempt 2 had written.')
})

test('the line says where the code is and until when, or why it isn’t kept', () => {
  assert.match(unfinishedLine(attempt(1, { unfinished: kept() })) ?? '', /^Its unfinished code is kept on Studio Mac until \w+ \d+\.$/)
  assert.match(unfinishedLine(attempt(1, { unfinished: kept(-1) })) ?? '', /can’t go on from it any more\.$/)
  assert.match(unfinishedLine(attempt(1, { unfinished: { why: 'change_holds_key', left: 2 } })) ?? '', /holds a key.*2 files whose names can hold a secret were left out\.$/)
  assert.match(unfinishedLine(attempt(1, { unfinished: { why: 'something_new' } })) ?? '', /couldn’t keep/)
  for (const why of ['__proto__', 'constructor', 'toString']) assert.match(unfinishedLine(attempt(1, { unfinished: { why } })) ?? '', /^Legan couldn’t keep its unfinished code/)
  assert.equal(unfinishedLine(attempt(1, { unfinished: kept(), evidence })), null)
  assert.equal(unfinishedLine(attempt(1)), null)
  const apart = { machine: 'studio', machineName: 'Studio Mac', accountMachine: 'desk', accountMachineName: 'Workstation' } as WorkAttempt['target']
  assert.equal(unfinishedLine(attempt(1, { unfinished: { why: 'nothing' }, target: apart })), 'The agent worked on Workstation. Its files come back only when it finishes, so none were kept.')
  const line = (why: string, more = {}) => unfinishedLine(attempt(1, { unfinished: { why, there: true, ...more }, target: apart }))
  assert.equal(line('nothing'), 'It had changed no file yet.')
  assert.match(line('change_holds_key') ?? '', /a key that is saved on Workstation, so Legan didn’t bring the files back/)
  assert.match(line('runner_outdated') ?? '', /^The agent worked on Workstation\. Legan there is too old/)
  for (const why of ['timed_out', 'proxy_cut', 'not_brought', 'machine_revoked', 'toString']) assert.equal(line(why), 'The agent worked on Workstation, and its files couldn’t be brought back from there, so the next build can’t go on from them.')
})

test('an install command that failed on earlier code offers a fresh start and says when that helps', () => {
  const stuck = attempt(2, { reason: 'install_failed', builtOn: { attempt: 1, how: 'commit' } })
  assert.deepEqual([isStuck(stuck), isStuck(attempt(2, { reason: 'install_failed', builtOn: { attempt: 1, how: 'summary' } })), isStuck(attempt(1, { reason: 'install_failed', builtOn: null })), isStuck(null)], [true, false, false, false])
  assert.equal(choiceNote(stuck, null), 'Build again keeps what attempt 1 changed. If the install command needs a newer file from the default branch, start fresh.')
  assert.equal(choiceNote(stuck, attempt(1)), 'Go on keeps what attempt 1 had written. If the install command needs a newer file from the default branch, start fresh.')
  assert.equal(choiceNote(attempt(1), attempt(1)), 'Go on keeps what attempt 1 had written. Start fresh leaves it out.')
  assert.equal(choiceNote(attempt(1), null), null)
})
