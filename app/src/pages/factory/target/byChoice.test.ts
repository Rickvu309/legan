import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, AiSource, Computer, WorkTargets } from '../../../../../shared/index.ts'
import { ownAccount } from '../settings/ownAccount.ts'
import { readySays } from '../settings/readySays.ts'
import { readinessOf } from './readiness.ts'
import { accountOptions, addressOptions, filledIn, readTarget, usualChoice, usualTarget, type Choice, type Facts } from './target.ts'

const REPO = 'github.com/acme/app'
const FINE = { block: null, warning: null }
const STUDIO: Computer = {
  id: 'studio', name: 'Studio Mac', os: 'macOS 26.1', status: 'online', lastSeenAt: null, agents: [], repos: [], proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
}
const account = (id: string, agent: AgentId): AgentAccount => ({
  id, machine: 'studio', agent, method: 'subscription', plan: null, label: 'a…n@example.com', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null,
})
const FIRST = account('a-first', 'claude')
const OTHER = account('a-other', 'codex')
const GROK = account('a-grok', 'grok')
const choose = (accountId: string | null): Choice => ({ machine: 'studio', account: accountId, model: null })

function facts(accounts: AgentAccount[], addresses: AiSource[] = []): Facts {
  const found: WorkTargets['accounts'] = Object.fromEntries([...accounts, ...addresses].map(({ id }) => [id, FINE]))
  return { computers: [STUDIO], accounts, addresses, failed: false, answer: { repository: REPO, computers: [{ id: 'studio', ...FINE, accounts: found }], accounts: found, usual: null } }
}

test('two agents that Legan may pick stay with the person, and one alone is filled in', () => {
  assert.deepEqual(filledIn(facts([FIRST, OTHER]), REPO, choose(null)), choose(null))
  assert.deepEqual(filledIn(facts([OTHER]), REPO, choose(null)), choose('a-other'))
})

test('a ready Grok Build account is never filled in, also when it is the only one', () => {
  const only = facts([GROK])
  assert.deepEqual(filledIn(only, REPO, choose(null)), choose(null))
  assert.deepEqual(usualChoice(only, REPO, choose('a-grok')), choose(null))
  assert.equal(usualTarget(only, REPO, null), null)
  assert.equal(ownAccount(only, 'studio'), null)
  assert.equal(readTarget(only, REPO, choose(null)).blocked?.reason, 'no_usable_account')
  assert.deepEqual(filledIn(facts([GROK, FIRST]), REPO, choose(null)), choose('a-first'))
  assert.equal(ownAccount(facts([GROK, FIRST]), 'studio'), 'a-first')
})

test('an account or address whose agent can’t build is never chosen by itself, and says which accounts can build', () => {
  const address: AiSource = { id: 'asrc_one', machine: 'studio', agent: 'grok', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
  const both = facts([GROK, FIRST], [address])
  assert.deepEqual([...accountOptions(both, 'studio'), ...addressOptions(both, 'studio')].map(one => [one.account.id, one.blocked?.reason ?? null]), [['a-first', null], ['a-grok', 'agent_cant_build'], ['asrc_one', 'agent_cant_build']])
  assert.deepEqual(usualTarget(both, REPO, null), choose('a-first'))
  for (const id of ['a-grok', 'asrc_one']) {
    const { blocked } = readTarget(both, REPO, choose(id))
    assert.deepEqual([blocked?.says, blocked?.short], ['Grok Build can’t build work orders yet. Choose Claude Code or Codex.', 'Can’t build work orders yet.'], id)
    assert.deepEqual(blocked?.fix, { text: '', action: { does: 'choose_account', label: 'Choose account' } }, id)
  }
})

test('what a build needs names it as a thing to fix, and leads to another account', () => {
  const both = facts([GROK, FIRST])
  const choice = choose('a-grok')
  const row = readinessOf({ facts: both, repository: REPO, choice, state: readTarget(both, REPO, choice) }, true, false).rows.find(({ id }) => id === 'account')
  assert.deepEqual(row, { id: 'account', label: 'Agent account', state: 'fix', value: 'Can’t build work orders yet', fix: { verb: 'Choose another', does: 'choose_account', machine: 'studio', at: undefined } })
})

test('the computer’s page says that Grok Build doesn’t work in the Factory yet, from the list', () => {
  for (const builds of [true, false]) assert.equal(readySays('grok', builds), 'Doesn’t work in the Factory yet. Use Claude Code or Codex.')
})
