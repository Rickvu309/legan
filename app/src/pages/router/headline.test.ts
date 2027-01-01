import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentAccount, Computer, Hub, HubUse } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { headlineOf, type Headline } from './headline.ts'

const wordsOf = ({ title, text }: Headline): string[] => [title, text]

const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS', status: 'online', lastSeenAt: null, runnerVersion: null, updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, problem: 'signed_out' }],
}
const DESKTOP: Computer = { ...LAPTOP, id: 'desktop', name: 'Desktop', status: 'offline' }
const HOME: Computer = { ...LAPTOP, id: 'home', name: 'Home' }
const CLAUDE: AgentAccount = { id: 'a', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: null, label: '', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }
const HUB: Hub = {
  id: 'desktop', machine: 'desktop', on: true, address: '', version: null, accounts: [{ id: 'k', label: 'Key', kind: 'key', form: 'anthropic', on: true }],
  callers: [{ join: 'j', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null }],
}
const says = (hubs: Hub[], computers: Computer[], agentAccounts: AgentAccount[] = [], hubUses: HubUse[] = []) => wordsOf(headlineOf(computers, agentAccounts, 0, accountsOf({ computers, agentAccounts, hubs, hubUses })))

const LOST = ['The hub on Desktop doesn’t answer', 'Check that its computer is awake and the hub is on.']
const SIGN_IN = ['Sign in on Laptop', 'Sign in to Claude Code or Codex there, and Legan can start.']

test('a computer that uses a hub is not asked to sign in while the hub doesn’t answer, and the heading names the hub', () => {
  assert.deepEqual(says([HUB], [LAPTOP, DESKTOP]), LOST)
  assert.deepEqual(says([{ ...HUB, on: false }], [LAPTOP, { ...DESKTOP, status: 'online' }]), LOST)
  assert.deepEqual(says([HUB], [LAPTOP, HOME, DESKTOP]), LOST)
  for (const state of ['signed_out', 'expired', 'disconnected'] as const) assert.deepEqual(says([HUB], [LAPTOP, DESKTOP], [{ ...CLAUDE, state }]), LOST)
})

test('a hub that doesn’t answer takes the heading only when it would let work start again', () => {
  const ready: Computer = { ...LAPTOP, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }] }
  assert.equal(says([HUB], [ready, DESKTOP], [CLAUDE])[0], 'Ready for work')
  assert.deepEqual(says([{ ...HUB, callers: [] }], [LAPTOP, DESKTOP]), SIGN_IN)
  assert.deepEqual(says([{ ...HUB, callers: [{ ...HUB.callers[0]!, refusal: { by: 'hub', reason: 'other_user' } }] }], [LAPTOP, DESKTOP]), SIGN_IN)
  assert.deepEqual(says([{ ...HUB, accounts: [] }], [LAPTOP, DESKTOP]), SIGN_IN)
  assert.equal(says([HUB], [{ ...LAPTOP, status: 'offline' }, HOME, DESKTOP])[0], 'Sign in on Home')
  assert.equal(says([HUB], [{ ...LAPTOP, pausedAt: '2026-12-24T03:00:00.000Z' }, DESKTOP])[0], 'Laptop is paused')
  assert.notEqual(says([HUB], [{ ...LAPTOP, agents: [{ ...LAPTOP.agents[0]!, problem: 'missing' }] }, DESKTOP])[0], LOST[0])
})

test('a hub that doesn’t answer is named beside a teammate’s hub that work can go through once it is chosen', () => {
  const use: HubUse = { id: 'home', machine: 'home', mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }
  assert.deepEqual(says([HUB], [LAPTOP, HOME, DESKTOP], [], [use]), [LOST[0], `${LOST[1]} Or send work through Mira’s hub: choose it in What goes where.`])
  assert.deepEqual(says([HUB], [LAPTOP, HOME, DESKTOP], [], [{ ...use, state: 'silent' }]), LOST)
})

test('a sign-in with an account that ended asks to sign in, and only a key asks to be replaced', () => {
  const ended = (agent: AgentAccount['agent'], method: string) => says([], [LAPTOP], [{ ...CLAUDE, agent, method, state: 'expired' }])[0]
  assert.deepEqual([ended('claude', 'claude.ai'), ended('codex', 'chatgpt'), ended('grok', 'grok.com')], ['Sign in on Laptop', 'Sign in on Laptop', 'Sign in on Laptop'])
  assert.deepEqual([ended('claude', 'api_key'), ended('codex', 'apikey')], ['Your Claude Code key has expired', 'Your Codex key has expired'])
})

test('the heading says nothing about a sign-in that Legan can’t use, whatever its state', () => {
  const laptop = { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }
  const own: AgentAccount = { ...CLAUDE, id: 'g', agent: 'grok', method: 'grok.com' }
  const without = says([], [laptop])
  assert.equal(without[0], 'Sign in on Laptop')
  for (const state of ['unknown', 'changed', 'expired', 'ready', 'disconnected', 'signed_out'] as const) assert.deepEqual(says([], [laptop], [{ ...own, method: 'api_key', state }]), without, state)
  assert.deepEqual(says([], [laptop], [{ ...own, state: 'unknown' }]), without)
  assert.equal(says([], [laptop], [{ ...own, state: 'changed' }])[0], 'New sign-in on Laptop')
  for (const agent of ['claude', 'codex'] as const) {
    const heading = (state: AgentAccount['state']) => says([], [laptop], [{ ...own, agent, method: 'api_key', state }])[0]
    assert.deepEqual([heading('changed'), heading('expired')], ['New sign-in on Laptop', `Your ${agent === 'claude' ? 'Claude Code' : 'Codex'} key has expired`])
  }
})

test('Router asks for a Grok Build sign-in only when a computer supports it', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const mac = { ...LAPTOP, agents: [{ ...grok, problem: 'not_on_mac' }] }
  const linux = { ...HOME, os: 'Debian', agents: [{ ...grok, problem: 'signed_out' }] }
  update({ computers: [mac] })
  assert.deepEqual(says([], [mac]), SIGN_IN)
  update({ computers: [mac, linux] })
  assert.equal(says([], [mac, linux])[1], 'Sign in to Claude Code, Codex or Grok Build there, and Legan can start.')
})

const CHECKING: Computer = { ...LAPTOP, id: 'desk', name: 'Desk', os: 'Ubuntu 24.04', agents: [{ id: 'grok', name: 'Grok Build', version: '', model: null, problem: 'unchecked' }] }
const GROK: AgentAccount = { ...CLAUDE, id: 'g', machine: 'desk', agent: 'grok', method: 'grok.com' }
const LOOKS_AGAIN = ['Grok Build isn’t checked yet', 'Legan checks the sign-in on Desk on its own.']

test('a computer whose only agent couldn’t be checked is said to be looked at again, before the first check and after an earlier one', () => {
  update({ computers: [CHECKING] })
  assert.deepEqual(says([], [CHECKING]), LOOKS_AGAIN)
  assert.deepEqual(says([], [CHECKING], [GROK]), LOOKS_AGAIN)
})

test('what a person can repair goes before an agent that couldn’t be checked', () => {
  const beside = (problem?: string): Computer => ({ ...CHECKING, agents: [...CHECKING.agents, { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, ...(problem && { problem }) }] })
  const claude: AgentAccount = { ...CLAUDE, machine: 'desk' }
  const title = (problem: string | undefined, own: AgentAccount) => says([], [beside(problem)], [GROK, own])[0]
  assert.equal(title('outdated', claude), 'Your AI can’t work right now')
  assert.equal(title('signed_out', { ...claude, state: 'disconnected' }), 'Claude Code is disconnected')
  assert.equal(title(undefined, { ...claude, state: 'changed' }), 'New sign-in on Desk')
  assert.equal(title('signed_out', { ...claude, method: 'api_key', state: 'expired' }), 'Your Claude Code key has expired')
})

test('the heading stays with what is ready while another agent couldn’t be checked', () => {
  const both: Computer = { ...CHECKING, agents: [...CHECKING.agents, { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }] }
  assert.deepEqual(says([], [both], [GROK, { ...CLAUDE, machine: 'desk' }]), ['Ready for work', 'Desk is online. Claude Code is ready.'])
})

test('a sign-in of the person’s own that ended goes before an agent that couldn’t be checked, and that agent’s own earlier sign-in doesn’t', () => {
  const beside: Computer = { ...CHECKING, agents: [...CHECKING.agents, { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, problem: 'signed_out' }] }
  const heading = (computer: Computer, ...accounts: AgentAccount[]) => says([], [computer], accounts)
  update({ computers: [beside] })
  for (const state of ['signed_out', 'expired'] as const) {
    assert.deepEqual(heading(beside, GROK, { ...CLAUDE, machine: 'desk', state }), ['Sign in on Desk', 'Sign in to Claude Code, Codex or Grok Build there, and Legan can start.'], state)
    assert.deepEqual(heading(CHECKING, { ...GROK, state }), LOOKS_AGAIN, `Grok Build ${state} before`)
  }
  assert.deepEqual(heading(beside, GROK), LOOKS_AGAIN, 'nobody ever signed in to Claude Code there')
})
