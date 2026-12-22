import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt, WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'
import { checkRows, filesOf, originLines, untested } from './checks.ts'
import { shownLog } from './log.ts'

const check = (status: WorkCheck['status'], more: Partial<WorkCheck> = {}): WorkCheck => ({ name: 'Lint', command: 'npm run lint', status, exitCode: status === 'passed' ? 0 : null, durationMs: 4000, log: null, ...more })
const checks: WorkAttempt['checks'] = []
const evidence = (more: Partial<WorkEvidence>) => ({ files: [], checks: [], ...more }) as unknown as WorkEvidence
const target = { machineName: 'Studio Mac' } as WorkAttempt['target']

test('a check says what became of it, and why it wasn’t run', () => {
  const rows = checkRows({ target, checks, evidence: evidence({ checks: [check('passed', { durationMs: 12_000 }), check('failed'), check('timed_out'), check('not_run', { durationMs: null, reason: 'Studio Mac can’t start its sandbox.' }), check('passed', { durationMs: null })] }) })
  assert.deepEqual(rows.map(row => row.words), ['Passed, 12 seconds', 'Failed, 4 seconds', 'Timed out', 'Not run', 'Passed'])
  assert.deepEqual(rows.map(row => row.reason), [null, null, null, 'Studio Mac can’t start its sandbox.', null])
})

test('a check the computer listed and never reported counts as not run', () => {
  const listed = [{ name: 'Lint', command: 'npm run lint' }, { name: 'Tests', command: 'npm test' }]
  const rows = checkRows({ target, evidence: evidence({ checks: [check('passed')] }), checks: listed })
  assert.deepEqual(rows.map(({ name, words, reason }) => [name, words, reason]), [['Lint', 'Passed, 4 seconds', null], ['Tests', 'Not run', 'Studio Mac sent no result for it.']])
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
})

test('no checks and no result are both said out loud', () => {
  assert.equal(untested({ evidence: evidence({}), target, checks }), 'This repository has no checks on Studio Mac, so nothing was tested.')
  assert.equal(untested({ evidence: null, target, checks }), 'Legan didn’t get the result of this build.')
  assert.equal(untested({ evidence: evidence({ checks: [check('not_run')] }), target, checks }), null)
})

test('an attempt says what it was built on, and when nothing changed', () => {
  assert.deepEqual(originLines({ builtOn: null, evidence: null }, false), [])
  assert.deepEqual(originLines({ builtOn: { attempt: 1, how: 'summary' }, evidence: null }, false), ['Started again from the default branch, with attempt 1’s report.'])
  assert.deepEqual(originLines({ builtOn: { attempt: 1, how: 'commit' }, evidence: evidence({ unchanged: true }) }, false), ['Built on what attempt 1 changed.', 'The agent found nothing more to change, so this is the same as attempt 1.'])
})

test('a change that holds what looks like a key says so', () => {
  assert.match(originLines({ builtOn: null, evidence: evidence({ redacted: true }) }, false).join(), /^These changes contain what looks like a key\..*still in the commit\. Read the review/)
  assert.doesNotMatch(originLines({ builtOn: null, evidence: evidence({ redacted: true }) }, true).join(), /Read the review/)
  assert.deepEqual(originLines({ builtOn: null, evidence: evidence({ redacted: false }) }, false), [])
})

test('a log is shown without colors, from its end', () => {
  const red = String.fromCharCode(27) + '[31m'
  assert.deepEqual(shownLog(`${red}error\r\n10%\r100%\n\n`), { text: 'error\n100%', hidden: 0 })
  const long = shownLog(Array.from({ length: 250 }, (_, i) => `line ${i + 1}`).join('\n'))
  assert.equal(long.hidden, 50)
  assert.equal(long.text.split('\n')[0], 'line 51')
})
