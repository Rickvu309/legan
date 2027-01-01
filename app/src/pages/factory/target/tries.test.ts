import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CheckStatus, CheckTry, Computer, WorkCheck } from '../../../../../shared/index.ts'
import { triedInstall } from './install.ts'
import { blockOf, branchOf, saysOf, shownOf, subjectOf } from './tries.ts'

const check = (name: string, status: CheckStatus): WorkCheck => ({ name, command: name, status, exitCode: null, durationMs: null, log: null })
const tried = (more: Partial<CheckTry> = {}): CheckTry => ({ id: 't', machine: 'm', repository: 'r', run: 'run-1', state: 'done', reason: null, error: null, commit: 'c70d2e94b1f', at: '2026-12-24T09:00:00.000Z', install: null, checks: [check('Tests', 'passed')], ...more })
const held = { defaultBranch: 'main', checks: [{ name: 'Tests', command: 'npm test' }] }
const said = (one: CheckTry) => { const { look, says } = shownOf(one, held); return [look, says] }

test('the sentence names a single failed check and counts the rest', () => {
  assert.equal(saysOf([check('Tests', 'passed')]), 'The check passed')
  assert.equal(saysOf([check('Tests', 'passed'), check('Lint', 'passed')]), 'All 2 checks passed')
  assert.equal(saysOf([check('Tests', 'not_run'), check('Lint', 'not_run')]), 'No check ran')
  assert.equal(saysOf([check('Lint', 'failed'), check('E2E', 'not_run'), check('Tests', 'passed')]), 'Lint failed, 1 not run, 1 passed')
  assert.equal(saysOf([check('Lint', 'failed'), check('Tests', 'failed'), check('E2E', 'timed_out')]), '2 checks failed, 1 timed out')
})

test('only a try where every check passed looks good', () => {
  assert.deepEqual(said(tried()), ['good', 'The check passed'])
  assert.deepEqual(said(tried({ checks: [check('Tests', 'passed'), check('E2E', 'not_run')] })), ['open', '1 not run, 1 passed'])
  assert.deepEqual(said(tried({ checks: [check('Tests', 'timed_out')] })), ['bad', '1 timed out'])
  assert.deepEqual(said(tried({ install: check('Install', 'failed'), checks: [check('Tests', 'not_run')] })), ['bad', 'The install failed'])
})

test('a try that did not finish shows the reason the server gives', () => {
  const failed = (reason: string, error: string | null) => shownOf(tried({ state: 'failed', reason, error, commit: null, checks: [] }), held)
  assert.deepEqual(failed('fetch_failed', 'Check git fetch.'), { look: 'open', says: 'Couldn’t get the newest commit', why: 'Check git fetch.' })
  assert.deepEqual(failed('runner_restarted', 'It restarted.'), { look: 'open', says: 'The checks didn’t finish', why: 'It restarted.' })
  assert.deepEqual(failed('stopped', 'The checks were stopped.'), { look: 'open', says: 'The checks were stopped' })
})

test('a try keeps the branch it ran on, and one without a branch takes the default branch of today', () => {
  assert.equal(branchOf(tried({ branch: 'release/2.4' }), held), 'release/2.4')
  assert.equal(branchOf(tried(), held), 'main')
  assert.equal(branchOf(tried(), { defaultBranch: null }), 'the default branch')
  assert.match(shownOf(tried({ state: 'running', branch: 'release/2.4' }), held).why ?? '', /newest commit of main/)
})

test('a try that waits in line does not say that it runs', () => {
  const running = tried({ state: 'running', checks: [] })
  assert.equal(shownOf(running, held).says, 'Running the checks')
  assert.deepEqual(shownOf(running, held, { reason: 'Busy.' }), { look: 'busy', says: 'Waiting to start', why: 'Busy.' })
})

test('a computer that can not run checks says why', () => {
  const computer = (more: Partial<Computer>) => blockOf({ id: 'm', name: 'Desk', os: 'macOS', status: 'online', lastSeenAt: null, agents: [], ...more } as Computer)
  assert.equal(computer({}), null)
  assert.equal(computer({ pausedAt: '2026-12-24' })?.says, 'Desk is paused.')
  assert.equal(computer({ status: 'offline' })?.says, 'Desk is offline.')
  assert.equal(computer({ commands: false })?.fix?.at, 'commands')
})

test('a press after a result is a new request, and a retry of the same press is not', () => {
  assert.equal(subjectOf('m', 'r', undefined), subjectOf('m', 'r', undefined))
  assert.notEqual(subjectOf('m', 'r', undefined), subjectOf('m', 'r', tried()))
  assert.notEqual(subjectOf('m', 'r', tried()), subjectOf('m', 'r', tried({ run: 'run-2' })))
})

test('a try whose install failed says what to do, with the command only when the computer can not run another one', () => {
  const desk = { name: 'Desk', os: 'macOS' }
  const advice = (status: CheckStatus, exitCode: number | null = null, command = 'npm ci') => triedInstall(tried({ install: { ...check('Install', status), exitCode, command } }), desk)
  assert.deepEqual(advice('failed', 1), { text: 'Fix the cause in the repository and push the change, or correct the install command on Desk. Then try again.' })
  assert.equal(advice('failed', 127)?.command, undefined)
  assert.equal(advice('failed', 127, 'pnpm install')?.command, '~/.legan/bin/legan repo add . --install "npm ci"')
  assert.equal(advice('timed_out')?.command, undefined)
  assert.deepEqual([advice('passed', 0), advice('not_run'), triedInstall(tried(), desk)], [null, null, null])
})

test('a computer reports one unknown state when it is the only check', () => {
  assert.deepEqual(said(tried({ checks: [check('Lint', 'newer_state' as never)] })), ['open', '1 unknown state'])
})

test('a computer counts unknown states alongside failed and passed checks', () => {
  const known = [check('Lint', 'failed'), check('Tests', 'passed')]
  assert.equal(saysOf(known), 'Lint failed, 1 passed')
  assert.equal(saysOf([...known, check('Types', 'newer_state' as never), check('Build', 'other_state' as never)]), 'Lint failed, 1 passed, 2 unknown states')
})
