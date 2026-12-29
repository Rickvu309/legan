import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, AiSource, Computer, ListedAgent, WorkTargets } from '../../../../../shared/index.ts'
import { AGENTS as LIST } from '../../../lib/agent/agentList.ts'
import { ownAccount } from '../settings/ownAccount.ts'
import { readySays } from '../settings/readySays.ts'
import { readinessOf } from './readiness.ts'
import { accountOptions, addressOptions, filledIn, picked, readTarget, usualChoice, usualTarget, type Choice, type Facts } from './target.ts'

const REPO = 'github.com/acme/app'
const FINE = { block: null, warning: null }
const signedOut = { block: { reason: 'account_signed_out', about: 'account', text: 'No.' }, warning: null } as const
const computer = (id: string, name: string): Computer => ({
  id, name, os: 'macOS 26.1', status: 'online', lastSeenAt: null, agents: [], repos: [], proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
})
const account = (id: string, agent: AgentId, machine = 'studio'): AgentAccount => ({
  id, machine, agent, method: 'subscription', plan: null, label: 'a…n@example.com', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null,
})
const FIRST = account('a-first', 'claude')
const OTHER = account('a-other', 'codex')
const choose = (accountId: string | null, machine: string | null = 'studio'): Choice => ({ machine, account: accountId, model: null })

function facts(accounts: AgentAccount[], { stopped = [], usual = null, computers = [computer('studio', 'Studio Mac')], addresses = [] }: { stopped?: string[]; usual?: Choice | null; computers?: Computer[]; addresses?: AiSource[] } = {}): Facts {
  const found: WorkTargets['accounts'] = Object.fromEntries([...accounts, ...addresses].map(({ id }) => [id, stopped.includes(id) ? signedOut : FINE]))
  return { computers, accounts, addresses, failed: false, answer: { repository: REPO, computers: computers.map(({ id }) => ({ id, ...FINE, accounts: found })), accounts: found, usual } }
}

function withCodex(change: { byChoice?: boolean; builds?: boolean; factoryChat?: boolean }, look: () => void) {
  const { codex }: { codex: ListedAgent } = LIST
  const before = { byChoice: codex.byChoice, can: { ...codex.can } }
  const { byChoice = before.byChoice, ...can } = change
  codex.byChoice = byChoice
  Object.assign(codex.can, can)
  try { look() } finally {
    codex.byChoice = before.byChoice
    Object.assign(codex.can, before.can)
  }
}
const onlyByChoice = (name: string, look: () => void) => test(name, () => withCodex({ byChoice: true }, look))
const cantBuild = (name: string, look: () => void) => test(name, () => withCodex({ builds: false }, look))

test('two agents that Legan may pick stay with the person, and one alone is filled in', () => {
  assert.deepEqual(filledIn(facts([FIRST, OTHER]), REPO, choose(null)), choose(null))
  assert.deepEqual(filledIn(facts([OTHER]), REPO, choose(null)), choose('a-other'))
})

onlyByChoice('an agent only the person may choose isn’t filled in when it is the only one, and the page leads to the choice', () => {
  const only = facts([OTHER])
  assert.deepEqual(filledIn(only, REPO, choose(null, null)), choose(null))
  assert.deepEqual(usualChoice(only, REPO, null), choose(null))
  assert.equal(usualTarget(only, REPO, null), null)
  assert.equal(ownAccount(only, 'studio'), null)
  assert.deepEqual(readTarget(only, REPO, choose(null)).blocked, {
    reason: 'agent_not_chosen', says: 'Codex is ready on Studio Mac. Choose it as your default agent to use it for this work.', short: 'Codex is ready on Studio Mac. Choose it as your default agent to use it for this work.',
    fix: { text: '', action: { does: 'open_computers', label: 'Choose default agent', at: 'default-agent' }, also: { does: 'choose_account', label: 'Choose account' } },
  })
})

onlyByChoice('a sign-in that ended on the first agent doesn’t lead to one only the person may choose', () => {
  const both = facts([OTHER, FIRST], { stopped: ['a-first'] })
  assert.deepEqual(filledIn(both, REPO, choose(null)), choose('a-first'))
  assert.equal(usualTarget(both, REPO, null), null)
  assert.equal(ownAccount(both, 'studio'), 'a-first')
})

onlyByChoice('beside it, the only other account is chosen by itself as before', () => {
  const both = facts([OTHER, FIRST])
  assert.deepEqual(usualTarget(both, REPO, null), choose('a-first'))
  assert.equal(ownAccount(both, 'studio'), 'a-first')
  assert.equal(readTarget(facts([OTHER, FIRST, account('a-second', 'claude')]), REPO, choose(null)).blocked?.reason, 'account_not_chosen')
})

onlyByChoice('a computer that has only such an agent leaves the account open', () => {
  const two = facts([account('a-other', 'codex', 'desk')], { computers: [computer('studio', 'Studio Mac'), computer('desk', 'Workstation')] })
  assert.deepEqual(picked(two, REPO, choose(null), { machine: 'desk' }), choose(null, 'desk'))
  assert.deepEqual([ownAccount(two, 'desk'), ownAccount(two, 'studio')], [null, null])
  assert.match(readTarget(two, REPO, choose(null)).blocked!.says, /^Codex is ready on Workstation\./)
})

onlyByChoice('chosen for one work order, it is not the choice for the next one', () => {
  assert.deepEqual(usualChoice(facts([OTHER]), REPO, choose('a-other')), choose(null))
  assert.deepEqual(usualChoice(facts([OTHER, FIRST]), REPO, choose('a-other')), choose('a-first'))
})

onlyByChoice('it stays where the person chose it, for builds or for this work order', () => {
  const chosen = facts([OTHER, FIRST], { usual: choose('a-other') })
  assert.deepEqual(usualChoice(chosen, REPO, null), choose('a-other'))
  assert.deepEqual(picked(chosen, REPO, choose(null), { account: 'a-other' }), choose('a-other'))
  assert.equal(readTarget(chosen, REPO, choose('a-other')).blocked, null)
  assert.equal(ownAccount(chosen, 'studio'), 'a-other')
})

onlyByChoice('an agent the server leaves out is in no list and in no sentence, though the page knows it', () => {
  const claudeOnly = facts([FIRST])
  assert.deepEqual([...accountOptions(claudeOnly, 'studio'), ...addressOptions(claudeOnly, 'studio')].map(one => one.account.agent), ['claude'])
  assert.deepEqual(usualTarget(claudeOnly, REPO, null), choose('a-first'))
  assert.equal(readTarget(facts([]), REPO, choose(null)).blocked?.says, 'No Claude Code account is connected yet.')
})

cantBuild('an account or address whose agent can’t build is never chosen by itself, and says which accounts can build', () => {
  const address: AiSource = { id: 'asrc_one', machine: 'studio', agent: 'codex', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
  const both = facts([OTHER, FIRST], { addresses: [address] })
  assert.deepEqual([...accountOptions(both, 'studio'), ...addressOptions(both, 'studio')].map(one => [one.account.id, one.blocked?.reason ?? null]), [['a-first', null], ['a-other', 'agent_cant_build'], ['asrc_one', 'agent_cant_build']])
  assert.deepEqual(usualTarget(both, REPO, null), choose('a-first'))
  for (const id of ['a-other', 'asrc_one']) {
    const { blocked } = readTarget(both, REPO, choose(id))
    assert.deepEqual([blocked?.says, blocked?.short], ['Codex can’t build work orders yet. Choose Claude Code.', 'Can’t build work orders yet.'], id)
    assert.deepEqual(blocked?.fix, { text: '', action: { does: 'choose_account', label: 'Choose account' } }, id)
  }
  assert.equal(usualTarget(facts([OTHER]), REPO, null), null)
})

cantBuild('what a build needs names it as a thing to fix, and leads to another account', () => {
  const only = facts([OTHER, FIRST])
  const choice = choose('a-other')
  const row = readinessOf({ facts: only, repository: REPO, choice, state: readTarget(only, REPO, choice) }).rows.find(({ id }) => id === 'account')
  assert.deepEqual(row, { id: 'account', label: 'Agent account', state: 'fix', value: 'Can’t build work orders yet', fix: { verb: 'Choose another', does: 'choose_account', machine: 'studio', at: undefined } })
})

test('the computer’s page says what each agent does in the Factory, from the list', () => {
  withCodex({ builds: false }, () => assert.equal(readySays('codex', true), 'Doesn’t work in the Factory yet. Use Claude Code.'))
  withCodex({ builds: false, factoryChat: true }, () => assert.equal(readySays('codex', true), 'Ready for chats.'))
})
