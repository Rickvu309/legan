import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt, WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'
import { checkRows, filesOf, linesOf, originLines, untested } from './checks.ts'

const check = (status: WorkCheck['status'], more: Partial<WorkCheck> = {}): WorkCheck => ({ name: 'Lint', command: 'npm run lint', status, exitCode: status === 'passed' ? 0 : null, durationMs: 4000, log: null, ...more })
const checks: WorkAttempt['checks'] = []
const evidence = (more: Partial<WorkEvidence>) => ({ files: [], checks: [], ...more }) as unknown as WorkEvidence
const target = { machineName: 'Studio Mac' } as WorkAttempt['target']

test('a check says what became of it, and why it wasn’t run', () => {
  const rows = checkRows({ target, checks, evidence: evidence({ checks: [check('passed', { durationMs: 12_000 }), check('failed'), check('timed_out'), check('not_run', { durationMs: null, reason: 'Studio Mac can’t start its sandbox.' }), check('passed', { durationMs: null })] }) })
  assert.deepEqual(rows.map(row => row.words), ['Passed, 12 seconds', 'Failed, 4 seconds', 'Timed out', 'Not run', 'Passed'])
  assert.deepEqual(rows.map(row => row.reason), [undefined, undefined, undefined, 'Studio Mac can’t start its sandbox.', undefined])
})

test('a check the computer listed and never reported counts as not run', () => {
  const listed = [{ name: 'Lint', command: 'npm run lint' }, { name: 'Tests', command: 'npm test' }]
  const rows = checkRows({ target, evidence: evidence({ checks: [check('passed')] }), checks: listed })
  assert.deepEqual(rows.map(({ name, words, reason }) => [name, words, reason]), [['Lint', 'Passed, 4 seconds', undefined], ['Tests', 'Not run', 'The computer lists this check but sent no result for it.']])
  assert.equal(untested({ target, evidence: evidence({}), checks: listed }), null)
})

test('a pass without an exit code of 0 is never shown as passed', () => {
  const rows = checkRows({ target, checks, evidence: evidence({ checks: [check('passed', { exitCode: 1 }), check('passed', { exitCode: null })] }) })
  assert.deepEqual(rows.map(row => row.status), ['failed', 'not_run'])
  assert.ok(rows.every(row => row.reason))
})

test('changed files are counted, with binary files as no lines', () => {
  const file = (added: number | null, removed: number | null) => ({ path: 'a', change: 'modified' as const, added, removed })
  assert.deepEqual(filesOf({ files: [file(3, 1), file(null, null)] }), { words: '2 files changed', added: 3, removed: 1 })
  assert.equal(filesOf({ files: [file(1, 0)] })?.words, '1 file changed')
  assert.equal(filesOf({ files: [] }), null)
  assert.deepEqual(filesOf({ files: [file(1, 0)], left: { files: 4999 } }), { words: '5,000 files changed', added: 1, removed: 0, part: true })
})

test('changed lines are said in the singular and the plural', () => {
  assert.equal(linesOf(1, 0), '1 line added, 0 removed')
  assert.equal(linesOf(0, 1), '0 lines added, 1 removed')
  assert.equal(linesOf(12_345, 2000), '12,345 lines added, 2,000 removed')
})

test('a build that ran no check speaks of that build, because a check can be added later, and no result is said too', () => {
  assert.equal(untested({ evidence: evidence({}), target, checks }), 'No check ran in this build.')
  assert.equal(untested({ evidence: null, target, checks }), 'Legan didn’t get the result of this build.')
  assert.equal(untested({ evidence: evidence({ checks: [check('not_run')] }), target, checks }), null)
})

test('an attempt says what it was built on, and when nothing changed', () => {
  assert.deepEqual(originLines({ target, builtOn: null, evidence: null }, false), [])
  assert.deepEqual(originLines({ target, builtOn: { attempt: 1, how: 'summary' }, evidence: null }, false), ['Started again from the default branch, with attempt 1’s report.'])
  assert.deepEqual(originLines({ target, builtOn: { attempt: 1, how: 'commit' }, evidence: evidence({ unchanged: true }) }, false), ['Built on what attempt 1 changed.', 'The agent found nothing more to change, so this is the same as attempt 1.'])
})

test('a build that wanted the code of an earlier one says in one sentence why it has only the report', () => {
  const said = (why: string, computer: string | undefined = 'Laptop') => originLines({ target, evidence: null, builtOn: { attempt: 1, how: 'summary', computer, why } }, false)
  const start = 'Started again from the default branch, with attempt 1’s report, because '
  assert.deepEqual(said('machine_offline'), [`${start}Laptop was offline.`])
  assert.deepEqual(said('runner_outdated_here'), [`${start}Legan on Studio Mac is too old to get code from another computer.`])
  assert.deepEqual(said('shallow_locked'), [`${start}the file .git/shallow.lock blocks the repository on Studio Mac.`])
  for (const why of ['unknown', 'a_newer_reason', 'constructor']) assert.deepEqual(said(why), [`${start}Studio Mac couldn’t get the code from Laptop.`])
  assert.deepEqual(originLines({ target, evidence: null, builtOn: { attempt: 1, how: 'summary', computer: 'Laptop', coming: true } }, false), [])
})

test('a change that holds what looks like a key says so', () => {
  assert.match(originLines({ target, builtOn: null, evidence: evidence({ redacted: true }) }, false).join(), /^These changes contain what looks like a key\..*still in the commit\. Read the review/)
  assert.doesNotMatch(originLines({ target, builtOn: null, evidence: evidence({ redacted: true }) }, true).join(), /Read the review/)
  assert.deepEqual(originLines({ target, builtOn: null, evidence: evidence({ redacted: false }) }, false), [])
})

test('a long result counts as many changed files here as its pull request does', () => {
  for (const [listed, left, total] of [[2, 0, '2'], [50, 7, '57'], [600, 4400, '5,000'], [3, 4997, '5,000']] as const) {
    const files = Array.from({ length: listed }, (_, i) => ({ path: `src/${i}.ts`, change: 'modified' as const, added: 1, removed: 0 }))
    assert.equal(filesOf({ files, ...(left && { left: { files: left, touched: 12 } }) })?.words, `${total} files changed`)
  }
})

test('a check in an unknown state stays in the list beside a pass', () => {
  const rows = checkRows({ target, checks, evidence: evidence({ checks: [check('newer_state' as never), check('passed')] }) })
  assert.deepEqual(rows.map(row => row.words), ['Unknown state', 'Passed, 4 seconds'])
})
