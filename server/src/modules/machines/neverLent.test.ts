import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentAccount, WorkSpec } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { newId, type MachineId } from '../../platform/index.ts'
import { tooOldFor, workAvailability, workTargets } from './availability.ts'
import { LATEST_RUNNER_VERSION } from './install.ts'
import type { Computer } from './store.ts'
import { LENDS_CODEX_FROM, oneBefore } from './testing/install.ts'

const REPOSITORY = 'github.com/acme/app'
const TEXT = 'Legan can’t lend a Codex account yet, so only builds on Desk can use this account. Build there, or choose another account.'

const computer = (over: Partial<Computer> = {}): Computer => ({
  id: newId('mach'), owner: newId('acct'), name: 'Studio', os: 'macOS 26.1', status: 'online', detailsOld: false, lastSeenAt: null, lookedAt: null, pausedAt: null,
  agents: [{ id: 'codex', name: 'Codex', version: '99.0.0', model: null }], repos: [{ key: REPOSITORY, name: 'app', defaultBranch: 'main', host: 'github', checks: [] }],
  commands: true, proxy: { address: '100.101.102.103:4460', name: 'desk' }, github: null, runnerVersion: LATEST_RUNNER_VERSION, updateAvailable: false, atOnce: 2, ...over,
})
const accountOn = (machine: string): AgentAccount => ({ id: 'account-1', machine, agent: 'codex', method: 'chatgpt', plan: null, label: 'a…n@example.com', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null })

const never = (t: TestContext, ability: 'lending' | 'builds' = 'lending') => t.mock.property(AGENTS.codex.can, ability, false)

const ask = (over: Partial<Computer> = {}) => {
  const desk = computer({ name: 'Desk', ...over })
  return { studio: computer(), desk }
}
const elsewhere = ({ studio, desk }: ReturnType<typeof ask>) => workAvailability({ computer: studio, repository: REPOSITORY, account: accountOn(desk.id), accountComputer: desk })

test('an account that Legan never lends is refused for a build on another computer, and the sentence says where it can be used', t => {
  never(t)
  for (const over of [{}, { status: 'offline' as const }, { proxy: null }, { runnerVersion: oneBefore(LENDS_CODEX_FROM) }]) {
    assert.deepEqual(elsewhere(ask(over)), { block: { reason: 'account_not_lent', about: 'account', text: TEXT }, warning: null }, JSON.stringify(over))
  }
})

test('the same account builds on its own computer, and the choice of computers says so', t => {
  never(t)
  const { studio, desk } = ask()
  const { computers, accounts } = workTargets([studio, desk], [accountOn(desk.id)], REPOSITORY)
  assert.deepEqual(computers.map(one => one.accounts['account-1']?.block?.reason ?? null), ['account_not_lent', null])
  assert.equal(accounts['account-1']?.block, null)
})

test('an agent that Legan can’t build with is not said to build on its own computer', t => {
  never(t)
  never(t, 'builds')
  assert.equal(elsewhere(ask()).block?.text, 'Legan can’t build with Codex yet. Choose an account of another agent.')
})

test('no build waits for an update of the computer whose account is never lent', t => {
  never(t)
  const { studio, desk } = ask({ runnerVersion: oneBefore(LENDS_CODEX_FROM) })
  const work: WorkSpec = { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'x', repository: REPOSITORY, branch: 'legan/wo-1', from: null, account: 'account-1', proxy: null }
  assert.equal(tooOldFor(studio, work, [studio, desk], [{ id: 'account-1', agent: 'codex', machine: desk.id as MachineId }]), null)
})

test('an account that Legan lends is refused only while Legan there is too old', () => {
  assert.equal(elsewhere(ask()).block, null)
  assert.equal(elsewhere(ask({ runnerVersion: oneBefore(LENDS_CODEX_FROM) })).block?.reason, 'runner_outdated')
})
