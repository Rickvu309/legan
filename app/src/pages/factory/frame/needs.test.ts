import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { whenAble } from '../../../lib/testing/whenAble.test.ts'
import { explain } from '../target/target.ts'
import { test } from 'node:test'
import type { AgentAccount, AiSource, Computer, Hub, HubUse } from '../../../../../shared/index.ts'
import { accountsOf } from '../../../lib/accounts/accounts.ts'
import { needs } from './needs.ts'

const SIGNED_OUT: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.2.58', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, problem: 'signed_out' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'signed_out' }],
}
const SIGNED_IN: Computer = { ...SIGNED_OUT, agents: SIGNED_OUT.agents.map(({ problem: _problem, ...agent }) => agent) }
const DESKTOP: Computer = { ...SIGNED_OUT, id: 'desktop', name: 'Desktop' }
const account: AgentAccount = {
  id: 'one', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-24T10:00:00.000Z', expiresAt: null,
}
const gateway: AiSource = { id: 'asrc_one', machine: 'laptop', agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
const hub: Hub = {
  id: 'desk', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }],
  callers: [{ join: 'j1', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null }],
}
const use: HubUse = { id: 'laptop', machine: 'laptop', mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }
const says = (known: Parameters<typeof accountsOf>[0]) => needs(accountsOf({ computers: [SIGNED_OUT, DESKTOP], ...known }))

const SIGN_IN = 'You can plan right away. A build needs a Mac or a Linux computer you own, with Claude Code or Codex signed in.'
const HUB = 'You can plan right away. A build can use the hub on Desktop, and Claude Code needs no sign-in for it.'

test('a person whose own hub or address is ready is not told to sign in', () => {
  assert.equal(says({ hubs: [hub] }), HUB)
  assert.equal(says({ aiSources: [gateway] }), 'You can plan right away. A build can use Team gateway, and Claude Code needs no sign-in for it.')
  assert.equal(says({ aiSources: [{ ...gateway, agent: 'codex' }] }), 'You can plan right away. A build can use Team gateway, and Codex needs no sign-in for it.')
  assert.equal(says({ aiSources: [gateway], hubs: [hub] }), HUB)
})

test('everybody else is told what a build needs', () => {
  assert.equal(says({ computers: undefined }), SIGN_IN)
  assert.equal(says({}), SIGN_IN)
  assert.equal(says({ computers: [SIGNED_IN, DESKTOP], agentAccounts: [account], hubs: [hub] }), SIGN_IN)
  assert.equal(says({ hubUses: [use] }), SIGN_IN)
  assert.equal(says({ hubs: [{ ...hub, on: false }] }), SIGN_IN)
  assert.equal(says({ aiSources: [{ ...gateway, state: 'key_refused' }] }), SIGN_IN)
  for (const change of [{ status: 'offline' }, { pausedAt: '2026-12-24T10:00:00.000Z' }] as Partial<Computer>[]) assert.equal(says({ computers: [{ ...SIGNED_OUT, ...change }, DESKTOP], hubs: [hub] }), SIGN_IN)
})

test('the Factory introduction names the agents available for builds', () => {
  whenAble('builds', () => needs([]), SIGN_IN, 'You can plan right away. A build needs a Mac or a Linux computer you own, with Claude Code or Codex signed in, or Grok Build on Linux.')
})

test('the empty account menu uses the build setup explanation', () => {
  const menu = readFileSync(new URL('../target/BuildWith.tsx', import.meta.url), 'utf8')
  assert.match(menu, /header: explain\('no_accounts'\)\.says/)
  whenAble('builds', () => explain('no_accounts').says, 'No Claude Code or Codex account is connected yet.', 'No Claude Code, Codex or Grok Build account is connected yet.')
})
