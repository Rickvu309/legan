import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { newId } from '../../platform/index.ts'
import { agentBlock, tooOldToLend } from './availability.ts'
import { LATEST_RUNNER_VERSION } from './install.ts'
import type { Computer } from './store.ts'

const ASKED = ['claude', 'codex', undefined, 'third'] as unknown as readonly AgentId[]
const answers = <T>(place: (agent: AgentId) => T): T[] => ASKED.map(place)

const NEW = '99.0.0'
const program = (id: string, version = NEW, problem?: string) => ({ id, name: id, version, model: null, ...(problem && { problem }) })
const computer = (over: Partial<Computer> = {}): Computer => ({
  id: newId('mach'), owner: newId('acct'), name: 'Studio', os: 'macOS 26.1', status: 'online', detailsOld: false, lastSeenAt: null, lookedAt: null, pausedAt: null,
  agents: ['claude', 'codex', 'third'].map(id => program(id)), repos: [], commands: true, proxy: null, github: null, runnerVersion: LATEST_RUNNER_VERSION, updateAvailable: false, atOnce: 2, ...over,
})

test('a Legan that is too old lends no account of Codex, and none lends one of an agent that is not listed', () => {
  assert.deepEqual(answers(agent => tooOldToLend(agent, '0.2.1')), [false, true, true, true])
  assert.deepEqual(answers(agent => tooOldToLend(agent, null)), [false, true, true, true])
  assert.deepEqual(answers(agent => tooOldToLend(agent, LATEST_RUNNER_VERSION)), [false, false, true, true])
})

test('a build starts with a listed agent only, and each one has its own needs', () => {
  const refused = (over: Partial<Computer> = {}) => answers(agent => agentBlock(agent, computer(over))?.reason ?? null)
  assert.deepEqual(refused(), [null, null, 'agent_missing', 'sandbox_unavailable'])
  assert.deepEqual(refused({ agents: ['claude', 'codex', 'third'].map(id => program(id, '2.1.340')) }), ['agent_outdated', null, 'agent_missing', 'sandbox_unavailable'])
  assert.deepEqual(refused({ commands: false }), [null, 'sandbox_unavailable', 'agent_missing', 'sandbox_unavailable'])
  assert.equal(agentBlock('third' as AgentId, computer())?.text, 'Legan can’t build with third yet. Choose another account.')
})

test('an agent that is still being checked is not ready yet, and nobody reads that the sandbox can’t start', () => {
  const checking = computer({ agents: [{ id: 'codex', name: 'Codex', version: null, model: null, problem: 'unchecked' }] })
  assert.deepEqual(agentBlock('codex', checking), { reason: 'account_unasked', about: 'account', text: 'Codex on Studio isn’t ready yet. Legan is still checking it there, so try again in a moment.' })
})
