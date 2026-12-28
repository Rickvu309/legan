import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, AiSource, Computer } from '../../../../shared/index.ts'
import { arrives, type Arriving } from '../../lib/remote/testing/arrives.test.ts'
import { getState } from '../../lib/store.ts'
import { accountsOf, choicesFor, readyWithoutSignIn } from '../../lib/accounts/accounts.ts'
import { sourcesOf } from '../../lib/accounts/accountStates.ts'

const QUILL = 'quill' as AgentId
const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }],
}
const SENT = { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'quill', name: 'Quill', version: '1.0.0', model: null }] }
const CLAUDE: AgentAccount = {
  id: 'one', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-24T10:00:00.000Z', expiresAt: null,
}
const OTHER: AgentAccount = { ...CLAUDE, id: 'two', agent: QUILL, method: 'quill_sign_in', source: 'quill/mark/one' }
const ADDRESS: AiSource = { id: 'asrc_one', machine: 'laptop', agent: QUILL, name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }

const account = (data: AgentAccount): Arriving => ({ collection: 'agentAccounts', id: data.id, data })
const BEFORE: Arriving[] = [{ collection: 'computers', id: 'laptop', data: LAPTOP }, account(CLAUDE)]
const later = (...accounts: AgentAccount[]): Arriving[] => [{ collection: 'computers', id: 'laptop', data: SENT }, ...accounts.map(account)]
const shown = () => sourcesOf(getState().computers!, getState().agentAccounts!)

test('an account of an agent the page doesn’t know is listed under that agent’s name, in every state', async () => {
  for (const state of ['ready', 'expired', 'signed_out', 'changed', 'disconnected', 'unknown'] as const) await arrives({ before: BEFORE, now: later({ ...OTHER, state }) }, how => {
    assert.deepEqual(shown().map(({ label }) => label), ['Claude Code', 'Quill'], `${state}, ${how}`)
    assert.doesNotMatch(JSON.stringify(shown()[1]), /"label":"Claude Code"|"label":"Codex"/, `${state}, ${how}`)
  })
})

test('an account of an agent without a name says another agent', async () => {
  await arrives({ before: BEFORE, now: [account(OTHER)] }, how => assert.equal(shown()[1]?.label, 'Another agent', how))
})

test('a person can’t pick an account or an address of an agent the page doesn’t know, and a saved one stays', async () => {
  const now = [...later(OTHER), { collection: 'aiSources', id: ADDRESS.id, data: ADDRESS }]
  await arrives({ before: BEFORE, now }, how => {
    const accounts = accountsOf(getState())
    const offered = (kept: string | null) => choicesFor('chat', accounts, kept).map(({ value, label }) => [value, label])
    assert.deepEqual(accounts.map(({ name }) => name), ['Claude Code, t•••@k•••.com', 'Quill, Another sign-in method', 'Quill, Team gateway'], how)
    assert.deepEqual(offered(null), [['claude/mark/one', 'Claude Code, t•••@k•••.com']], how)
    assert.deepEqual(offered(OTHER.source!), [['claude/mark/one', 'Claude Code, t•••@k•••.com'], ['quill/mark/one', 'Quill, Another sign-in method']], how)
    assert.deepEqual(offered(ADDRESS.source)[1], ['asrc_one/1', 'Quill, Team gateway'], how)
    assert.deepEqual(readyWithoutSignIn(accounts), [], how)
  })
})
