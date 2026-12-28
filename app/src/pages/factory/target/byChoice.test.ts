import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, Computer, WorkTargets } from '../../../../../shared/index.ts'
import { ownAccount } from '../settings/ownAccount.ts'
import { explain, filledIn, picked, readTarget, usualChoice, usualTarget, type Choice, type Facts, type TargetReason } from './target.ts'

const REPO = 'github.com/acme/app'
const FINE = { block: null, warning: null }
const signedOut = { block: { reason: 'account_signed_out', about: 'account', text: 'No.' }, warning: null } as const
const computer = (id: string, name: string): Computer => ({
  id, name, os: 'macOS 26.1', status: 'online', lastSeenAt: null, agents: [], repos: [], proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
})
const account = (id: string, agent: string, machine = 'studio'): AgentAccount => ({
  id, machine, agent: agent as AgentId, method: 'subscription', plan: null, label: 'a…n@example.com', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null,
})
const GROK = account('a-grok', 'grok')
const choose = (accountId: string | null, machine: string | null = 'studio'): Choice => ({ machine, account: accountId, model: null })

function facts(accounts: AgentAccount[], { stopped = [], usual = null, computers = [computer('studio', 'Studio Mac')] }: { stopped?: string[]; usual?: Choice | null; computers?: Computer[] } = {}): Facts {
  const found: WorkTargets['accounts'] = Object.fromEntries(accounts.map(({ id }) => [id, stopped.includes(id) ? signedOut : FINE]))
  return { computers, accounts, failed: false, answer: { repository: REPO, computers: computers.map(({ id }) => ({ id, ...FINE, accounts: found })), accounts: found, usual } }
}

test('Grok Build as the only agent is chosen by nobody but the person, and the page leads to the choice', () => {
  const only = facts([GROK])
  assert.deepEqual(filledIn(only, REPO, choose(null, null)), choose(null))
  assert.deepEqual(usualChoice(only, REPO, null), choose(null))
  assert.equal(usualTarget(only, REPO, null), null)
  assert.equal(ownAccount(only, 'studio'), null)
  assert.equal(readTarget(only, REPO, choose(null)).blocked?.fix.action?.does, 'choose_account')
})

test('a sign-in that ended on the other agent doesn’t lead to Grok Build', () => {
  for (const agent of ['claude', 'codex']) {
    const both = facts([GROK, account('a-first', agent)], { stopped: ['a-first'] })
    assert.deepEqual(filledIn(both, REPO, choose(null)), choose('a-first'), agent)
    assert.equal(usualTarget(both, REPO, null), null, agent)
    assert.equal(ownAccount(both, 'studio'), 'a-first', agent)
  }
})

test('beside Grok Build, the only Claude Code or Codex account is chosen by itself as before', () => {
  for (const agent of ['claude', 'codex']) {
    const both = facts([GROK, account('a-first', agent)])
    assert.deepEqual(usualTarget(both, REPO, null), choose('a-first'), agent)
    assert.equal(ownAccount(both, 'studio'), 'a-first', agent)
  }
})

test('another computer that has only Grok Build leaves the account open', () => {
  const two = facts([account('a-grok', 'grok', 'desk')], { computers: [computer('studio', 'Studio Mac'), computer('desk', 'Workstation')] })
  assert.deepEqual(picked(two, REPO, choose(null), { machine: 'desk' }), choose(null, 'desk'))
  assert.equal(ownAccount(two, 'desk'), null)
  assert.equal(ownAccount(two, 'studio'), null)
})

test('Grok Build chosen for one work order is not the choice for the next one', () => {
  assert.deepEqual(usualChoice(facts([GROK]), REPO, choose('a-grok')), choose(null))
  assert.deepEqual(usualChoice(facts([GROK, account('a-claude', 'claude')]), REPO, choose('a-grok')), choose('a-claude'))
})

test('Grok Build stays where the person chose it, for builds or for this work order', () => {
  const chosen = facts([GROK, account('a-claude', 'claude')], { usual: choose('a-grok') })
  assert.deepEqual(usualChoice(chosen, REPO, null), choose('a-grok'))
  assert.deepEqual(picked(chosen, REPO, choose(null), { account: 'a-grok' }), choose('a-grok'))
  assert.equal(readTarget(chosen, REPO, choose('a-grok')).account?.account.id, 'a-grok')
  assert.equal(ownAccount(chosen, 'studio'), 'a-grok')
})

test('work that waits for this choice names the agent and the computer', () => {
  assert.equal(explain('agent_by_choice' as TargetReason, { agent: 'grok' as AgentId, accountComputer: 'Studio Mac' }).says, 'Grok Build is ready on Studio Mac. Choose it as your default agent to use it for this work.')
})
