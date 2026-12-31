import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, DetectedAccount } from '../../../../shared/index.ts'
import { newId } from '../../platform/index.ts'
import { followSignIn, readableAccounts } from './accounts.ts'
import { isHubKey, placesOf } from './hubPlaces.ts'
import { LATEST_RUNNER_VERSION } from './install.ts'
import { readableLeft } from './left.ts'
import { withMinimum } from './minimum.ts'
import { readableSources } from './own-sources.ts'
import type { Computer } from './store.ts'

const ASKED = ['claude', 'codex', undefined, 'third'] as unknown as readonly AgentId[]
const answers = <T>(place: (agent: AgentId) => T): T[] => ASKED.map(place)
const account = (agent: AgentId, address?: DetectedAccount['address']) => ({ agent, method: 'api_key', fingerprint: null, mark: null, ...(address !== undefined && { address }) })
const method = (agent: string) => (agent === 'codex' ? 'chatgpt' : 'claude.ai')

const NEW = '99.0.0'
const program = (id: string, version = NEW, problem?: string) => ({ id, name: id, version, model: null, ...(problem && { problem }) })
const computer = (over: Partial<Computer> = {}): Computer => ({
  id: newId('mach'), owner: newId('acct'), name: 'Studio', os: 'macOS 26.1', status: 'online', detailsOld: false, lastSeenAt: null, lookedAt: null, pausedAt: null,
  agents: ['claude', 'codex', 'third'].map(id => program(id)), repos: [], commands: true, proxy: null, github: null, runnerVersion: LATEST_RUNNER_VERSION, updateAvailable: false, atOnce: 2, ...over,
})

test('a computer may report the accounts, addresses and plans of a listed agent only', () => {
  assert.deepEqual(answers(agent => readableAccounts([{ agent, method: method(agent), plan: 'max', label: 'a•••@e•••.com', fingerprint: null, expiresAt: null }])?.map(({ plan, label }) => [plan, label])),
    [[['max', 'a•••@e•••.com']], [['max', 'a•••@e•••.com']], [], []])
  assert.deepEqual(answers(agent => readableAccounts([{ agent, method: method(agent), plan: 'max', label: null, fingerprint: null, expiresAt: null }])?.map(({ label }) => label)), [['Claude account'], ['ChatGPT account'], [], []])
  assert.deepEqual(answers(agent => readableSources([{ id: 'mine', agent, name: 'Mine', kind: 'key', host: 'ai.example.net', rev: 1 }])?.length), [1, 1, 0, 0])
  assert.deepEqual(answers(agent => readableLeft([{ agent, window: 'five_hour', used: 10, resetsAt: null, agoMs: 0 }]).length), [1, 1, 0, 0])
})

test('without a fingerprint, only Claude Code is told apart by its address, and a sign-in of an agent that is not listed changes nothing', () => {
  assert.deepEqual(answers(agent => 'address' in (followSignIn({ choice: 'on', connected: account(agent, null) }, account(agent)).connected ?? {})), [true, false, true, true])
})

test('an agent that is not listed never passes as new enough', () => {
  const problem = (version: string, os = 'Ubuntu 24.04') => answers(agent => withMinimum(program(agent, version), os).problem ?? null)
  assert.deepEqual(problem(NEW), [null, null, 'outdated', 'outdated'])
  assert.deepEqual(problem('0.0.1'), ['outdated', 'outdated', 'outdated', 'outdated'])
  assert.deepEqual([problem('0.139.0-alpha.2')[1], problem('0.138.0-alpha.2')[1]], [null, 'outdated'])
  assert.deepEqual([problem('0.139.0')[1], problem('0.139.0', 'macOS 26.1')[1], problem('0.156.0', 'macOS 26.1')[1]], [null, 'outdated', null])
  assert.deepEqual(answers(agent => withMinimum(program(agent, NEW, 'signed_out'), 'Ubuntu 24.04').problem), Array(4).fill('signed_out'))
})

test('Claude Code and Codex go through a hub, whatever else the hub has', () => {
  const forms = ['anthropic', 'responses', 'chat'] as const
  const caller = computer()
  const hub = computer({ name: 'Desktop' })
  const accounts = forms.map(form => ({ id: form, label: form, kind: 'key' as const, form: form as 'anthropic', on: true }))
  const places = placesOf([{ id: 'join_1', caller: caller.id, hub: hub.id, name: hub.name, answering: true, report: { address: '100.64.0.9:47820', version: null, accounts, callers: [] } }], [caller, hub])
  assert.deepEqual(places.map(place => place.agent), ['claude', 'codex'])
  assert.deepEqual(answers(agent => isHubKey(`${agent}/hub/mach_1`)), [true, true, false, false])
})
