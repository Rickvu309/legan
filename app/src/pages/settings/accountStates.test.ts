import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentAccountState, AgentId, Computer } from '../../../../shared/index.ts'
import { accountView, connectRefusal, disconnectRefusal, installedView, noAccountView } from './accountStates.ts'

const BOTH: AgentId[] = ['claude', 'codex']
const computer: Computer = {
  id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-18T10:29:00.000Z', runnerVersion: '0.2.1', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const account: AgentAccount = {
  id: 'agac_1', machine: 'mach_studio', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-18T10:29:00.000Z', expiresAt: null,
}
const view = (changes: Partial<AgentAccount> | null, on: Partial<Computer> = {}) => accountView({ ...computer, ...on }, 'claude', changes && { ...account, ...changes })
const withProblem = (problem: string) => ({ agents: [{ ...computer.agents[0]!, problem }] })
const KEY = { method: 'api_key', label: 'API key', plan: null }

test('each state has its word, its dot, its help and its one control', () => {
  const seen = (state: AgentAccountState, on: Partial<Computer> = {}) => {
    const v = view({ state }, on)
    return [v.tone, v.state, v.help, v.action]
  }
  assert.deepEqual(seen('ready'), ['review', 'Connected', null, 'disconnect'])
  assert.deepEqual(seen('expired'), ['error', 'Sign-in expired', 'sign_in', 'disconnect'])
  assert.deepEqual(seen('signed_out'), ['error', 'Signed out', 'sign_in', 'disconnect'])
  assert.deepEqual(seen('changed'), ['pending', 'Different sign-in', null, 'connect'])
  assert.deepEqual(seen('disconnected'), ['neutral', 'Disconnected', null, 'connect'])
  assert.deepEqual(seen('unknown', { status: 'offline' }), ['neutral', 'Computer is offline', null, 'disconnect'])
})

test('only a ready account that can run now is shown as connected', () => {
  const words = [
    view({}, { status: 'offline' }),
    view({}, withProblem('sandbox')),
    view({}, withProblem('outdated')),
    view({}, { agents: [] }),
    view({ state: 'something_new' as AgentAccountState }),
  ].map(v => v.state)
  assert.deepEqual(words, ['Computer is offline', 'Can’t start', 'Needs an update', 'Not installed', 'Not checked yet'])
})

test('connecting needs the computer online', () => {
  assert.equal(view({ state: 'disconnected', connectedAt: null }).action, 'connect')
  assert.equal(view({ state: 'disconnected', connectedAt: null }, { status: 'offline' }).action, null)
})

test('a changed sign-in names the person only when the sign-in names one', () => {
  assert.deepEqual(view({ state: 'changed' }).lines, ['Now signed in as t•••@k•••.com. Connect it if Legan may use it.'])
  const key = view({ state: 'changed', ...KEY })
  assert.equal(key.state, 'Different sign-in')
  assert.deepEqual(key.lines, ['Now it uses this: API key. Connect it if Legan may use it.', 'If another one replaces it, Legan can’t see such a change.'])
})

test('a person shows the masked label and plan, and a key says Legan can’t see another one take its place', () => {
  const who = (changes: Partial<AgentAccount>) => {
    const v = view(changes)
    return [v.plan, ...v.lines]
  }
  assert.deepEqual(who({}), ['Max', 't•••@k•••.com'])
  assert.deepEqual(who({ method: 'chatgpt', plan: 'business_plus' }), ['Business Plus', 't•••@k•••.com'])
  assert.deepEqual(who(KEY), [null, 'API key', 'If another one replaces it, Legan can’t see such a change.'])
  assert.deepEqual(who({ method: 'unread', label: 'unread', plan: null }), [null, 'Account Legan can’t read', 'If another one replaces it, Legan can’t see such a change.'])
  assert.deepEqual(who({ method: 'device_grant_v2', label: 'device_grant_v2', plan: null }), [null, 'Another sign-in method', 'If another one replaces it, Legan can’t see such a change.'])
})

test('a program that sends its requests to an address of the person’s own says so, and says who can read them', () => {
  const custom = 'Legan sends this program’s requests to an address you set. Whoever runs that address can read them. Legan can’t see a plan behind it.'
  const token = { method: 'oauth_token', label: 'Custom address', plan: null, address: { host: 'ai.example.net', custom: true } }
  assert.deepEqual(view(token).lines, ['Custom address ai.example.net', custom])
  assert.deepEqual(view({ ...token, state: 'changed' }).lines, ['Now it uses this: Custom address ai.example.net. Connect it if Legan may use it.', custom])
  const through = view({ address: { host: 'ai.example.net', custom: false } })
  assert.deepEqual([through.plan, ...through.lines], ['Max', 't•••@k•••.com', 'This sign-in goes through an address you set. Whoever runs that address can read the requests and the sign-in’s token.'])
  assert.deepEqual(view({ address: null }).lines, ['t•••@k•••.com'])
})

test('an expired key asks for a new key, because signing in would not replace it', () => {
  const v = view({ state: 'expired', ...KEY })
  assert.equal(v.help, null)
  assert.equal(v.lines.at(-1), 'Replace the key or token on Studio Mac. Legan never asks for it here.')
  assert.equal(view({ state: 'expired' }).lines.at(-1), 'Sign in again on Studio Mac. Legan never asks for the password here.')
})

test('the agent’s row never says more than its account allows', () => {
  const row = (changes: Partial<AgentAccount> | null, on: Partial<Computer> = {}, places = { builds: true, buildsHere: true }) => {
    const v = installedView({ ...computer, ...on }, 'claude', changes && { ...account, ...changes }, places)
    return [v.tone, v.state, v.note]
  }
  const works = 'Version 2.1.347. Ready for documents and chats.'
  const needs = `${works} Work orders need an account, below.`
  const fails = 'Version 2.1.347. Its sign-in doesn’t work now. See Accounts, below.'
  assert.deepEqual(row({}), ['neutral', 'Installed', works])
  assert.deepEqual(row(null), ['neutral', 'Installed', needs])
  assert.deepEqual(row(null, { updateAvailable: true }), ['neutral', 'Installed', needs])
  const off = 'Version 2.1.347. You disconnected its account, so Legan doesn’t use it. See Accounts, below.'
  const asks = 'Version 2.1.347. Another account is signed in, so Legan doesn’t use it yet. See Accounts, below.'
  for (const builds of [true, false]) {
    assert.deepEqual(row({ state: 'disconnected' }, {}, { builds, buildsHere: true }), ['neutral', 'Installed', off])
    assert.deepEqual(row({ state: 'changed' }, {}, { builds, buildsHere: true }), ['neutral', 'Installed', asks])
    assert.deepEqual(row({ state: 'signed_out' }, {}, { builds, buildsHere: true }), ['neutral', 'Installed', fails])
  }
  for (const state of ['expired', 'signed_out'] as const) assert.deepEqual(row({ state }), ['neutral', 'Installed', fails])
  assert.deepEqual(row({ state: 'disconnected', expiresAt: '2020-01-01T00:00:00.000Z' }), ['neutral', 'Installed', fails])
  assert.deepEqual(row({ state: 'unknown' }, { status: 'offline' }), ['neutral', 'Was installed', 'Version 2.1.347.'])
  assert.deepEqual(row(null, {}, { builds: true, buildsHere: false }), ['neutral', 'Installed', works])
  assert.deepEqual(row({}, { agents: [{ ...computer.agents[0]!, settings: 'too_wide' }] }), ['neutral', 'Installed', 'Version 2.1.347.'], 'its own settings can stop builds, and some of them stop chats too')
  assert.deepEqual(row(null, {}, { builds: false, buildsHere: true }), ['review', 'Ready', 'Version 2.1.347'])
})

test('with no account at all, the computer says what to do next', () => {
  const none = (on: Partial<Computer> = {}) => {
    const { line, agents } = noAccountView({ ...computer, ...on }, BOTH)
    return [line, ...agents.map(a => a.help)]
  }
  assert.deepEqual(none(), ['Sign in on Studio Mac, and it shows here within a minute.', 'sign_in', 'sign_in'])
  assert.deepEqual(none(withProblem('signed_out')), ['Sign in on Studio Mac, and it shows here within a minute.', 'sign_in', 'fix_agent'])
  assert.deepEqual(none({ agents: [] }), ['Get Claude Code or Codex working on Studio Mac, then sign in there.', 'fix_agent', 'fix_agent'])
  assert.match(String(none({ status: 'offline' })[0]), /is offline\. Wake it/)
  assert.match(String(none({ status: 'offline', lastSeenAt: null, agents: [] })[0]), /hasn’t connected to Legan yet/)
  assert.match(String(none({ updateAvailable: true })[0]), /out of date/)
})

test('a refusal says what happened, where, and what to do, never a code', () => {
  assert.match(connectRefusal({ code: 'account_moved', message: 'x' }, 'Studio Mac'), /sign-in on Studio Mac changed/)
  assert.match(connectRefusal({ code: 'computer_offline', message: 'x' }, 'Studio Mac'), /Studio Mac is offline\. Wake it/)
  assert.match(connectRefusal({ code: 'network', network: true }, 'Studio Mac'), /can’t be reached/)
  assert.equal(connectRefusal({ code: 'http_500', message: 'http_500' }, 'Studio Mac'), 'Legan couldn’t connect this account. Try again.')
  assert.equal(disconnectRefusal({ code: 'http_500', message: 'http_500' }), 'Legan couldn’t disconnect this account. Try again.')
})
