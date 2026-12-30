import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentAccount, AiSource, Computer, Hub } from '../../../../shared/index.ts'
import { accountsOf } from '../accounts/accounts.ts'
import { defaultOf, forSubagents, withDefault, withUse } from './subagents.ts'

const computer = { id: 'desk', name: 'Desk', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: null, detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '1.0.0', updateAvailable: false, repos: [], agents: [{ id: 'claude', name: 'Claude Code', version: '9.0.0', model: null }, { id: 'codex', name: 'Codex', version: '9.0.0', model: null }] } as unknown as Computer
const signIn = (agent: string, method: string, more: Partial<AgentAccount> = {}) => ({ id: `${agent}-${method}`, machine: 'desk', agent, method, plan: null, label: `${agent}•••`, person: 'p', source: `${agent}/mark/${method}`, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null, ...more }) as unknown as AgentAccount
const address = (id: string, kind: string) => ({ source: `asrc_${id}/1`, machine: 'desk', agent: 'claude', name: id, kind, state: 'ready' }) as unknown as AiSource

test('an account costs money unless it is known to be a plan of its own company or runs on the person’s own computer', () => {
  const agentAccounts = [signIn('claude', 'claude.ai'), signIn('codex', 'chatgpt'), signIn('claude', 'oauth_token'), signIn('claude', 'api_key'), signIn('codex', 'not_known'), signIn('codex', 'chatgpt', { source: 'codex/mark/elsewhere', address: { host: 'ai.example.net', custom: false } })]
  const list = forSubagents(accountsOf({ computers: [computer], agentAccounts, aiSources: [address('key', 'key'), address('local', 'local')], hubs: [] as Hub[] }), undefined)
  assert.deepEqual(Object.fromEntries(list.map(({ account, costs }) => [account.source, costs])), {
    'claude/mark/claude.ai': false, 'codex/mark/chatgpt': false, 'claude/mark/oauth_token': false, 'claude/mark/api_key': true, 'codex/mark/not_known': true, 'codex/mark/elsewhere': true, 'asrc_key/1': true, 'asrc_local/1': false,
  })
  assert.ok(list.every(one => one.use), 'a new account is on by itself')
})

test('turning an account off or on keeps every other account that is off, also one that is not in the list now', () => {
  const accounts = accountsOf({ computers: [computer], agentAccounts: [signIn('claude', 'claude.ai'), signIn('codex', 'chatgpt')] })
  const off = withUse({ on: true, model: 'opus', not: ['codex/mark/gone', 'claude/mark/claude.ai'] }, 'codex/mark/chatgpt', false)
  assert.deepEqual(off, { on: true, model: 'opus', not: ['codex/mark/gone', 'claude/mark/claude.ai', 'codex/mark/chatgpt'] })
  assert.deepEqual(withUse({ on: true, not: ['codex/mark/chatgpt'] }, 'codex/mark/chatgpt', true), { on: true })
  assert.deepEqual(withUse(off, 'claude/mark/claude.ai', true).not, ['codex/mark/gone', 'codex/mark/chatgpt'])
  assert.deepEqual(forSubagents(accounts, off).map(one => one.use), [false, false])
  const notArrived = accountsOf({ computers: [], agentAccounts: [] })
  assert.deepEqual(forSubagents(notArrived, off), [])
  assert.deepEqual(forSubagents(accounts, withUse(off, 'hub/of/lab', false)).map(one => one.use), [false, false], 'a click before the list is whole turns nothing on')
})

test('an account chosen as the default is on again, and going back keeps the accounts that are off', () => {
  const not = ['claude/mark/one', 'codex/mark/one']
  const chosen = withDefault({ on: true, not }, { agent: 'codex', source: 'codex/mark/one' })
  assert.deepEqual(chosen, { on: true, not: ['claude/mark/one'], agent: 'codex', source: 'codex/mark/one' })
  assert.deepEqual(withDefault(chosen, null), { on: true, not: ['claude/mark/one'] })
  assert.deepEqual([defaultOf({ subagents: chosen })?.source, defaultOf({ subagents: { on: true } }), defaultOf({})], ['codex/mark/one', null, null])
})
