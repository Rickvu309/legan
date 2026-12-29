import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAbility, AgentAccount, AgentId, Computer, WorkKind } from '../../../../shared/index.ts'
import { WORK_ROWS, optionsFor, routeOf } from './workRoutes.ts'
import { accountsOf, choicesFor } from '../../lib/accounts/accounts.ts'
import { AGENTS, AGENT_IDS, NEEDS } from '../../lib/agent/computer.ts'
import { whyOf } from '../../lib/why/why.ts'

const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: AGENT_IDS.map(id => ({ id, name: AGENTS[id].label, version: AGENTS[id].version, model: null })),
}
const account = (agent: AgentId): AgentAccount => ({ id: agent, machine: 'laptop', agent, method: 'oauth', plan: null, label: 'Work', source: `${agent}/mark/one`, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null })
const accounts = accountsOf({ computers: [LAPTOP], agentAccounts: AGENT_IDS.map(account) })

function needing(kind: WorkKind, ability: AgentAbility, look: () => void) {
  const needs = NEEDS as Partial<Record<WorkKind, AgentAbility>>
  const before = needs[kind]!
  needs[kind] = ability
  try { look() } finally { needs[kind] = before }
}

test('which account a kind of work offers follows what the list says an agent can do', () => {
  const offered = (kind: 'factory_chat' | 'thread' | 'test' | 'chat') => choicesFor(kind, accounts).map(({ value }) => value)
  const both = ['claude/mark/one', 'codex/mark/one']
  const every = [...both, 'grok/mark/one']
  for (const kind of ['factory_chat', 'thread', 'test'] as const) {
    assert.deepEqual(offered(kind), ['claude/mark/one'], kind)
    needing(kind, 'builds', () => assert.deepEqual(offered(kind), both, kind))
  }
  assert.deepEqual(offered('chat'), every)
})

test('once a second agent can work in the Factory’s chat, its saved route counts, it is offered, and the reason names both', () => {
  const row = WORK_ROWS.find(({ kind }) => kind === 'factory_chat')!
  const route = { agent: 'codex', source: 'codex/mark/one', model: null } as const
  const why = () => whyOf({ agent: 'claude', choice: { kind: 'factory_chat', source: 'claude/mark/one', label: 'Work', reason: 'default_agent', computer: 'your_default' } }, null).why
  const options = (usual: AgentId) => optionsFor(row, null, accounts, usual).map(({ value, label }) => value === 'default' ? label : value)
  assert.equal(routeOf(row, { factory_chat: route }), null)
  assert.deepEqual([options('claude'), options('codex')], [['Default (Claude Code)', 'claude/mark/one'], ['Default (Claude Code)', 'claude/mark/one']])
  assert.equal(why(), 'This work needs Claude Code.')
  needing('factory_chat', 'builds', () => {
    assert.deepEqual(routeOf(row, { factory_chat: route }), route)
    assert.deepEqual(options('codex'), ['Default (Codex)', 'claude/mark/one', 'codex/mark/one'])
    assert.equal(why(), 'This work needs Claude Code or Codex.')
  })
  assert.equal(why(), 'This work needs Claude Code.')
})
