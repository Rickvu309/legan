import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, AiSource, Computer, ListedAgent, WorkTargets } from '../../../../../shared/index.ts'
import { AGENTS as LIST } from '../../../lib/agent/agentList.ts'
import { readySays } from '../settings/readySays.ts'
import { readinessOf } from './readiness.ts'
import { accountOptions, addressOptions, filledIn, readTarget, usualTarget, type Choice, type Facts } from './target.ts'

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
const choose = (accountId: string | null): Choice => ({ machine: 'studio', account: accountId, model: null })

function facts(accounts: AgentAccount[], addresses: AiSource[] = []): Facts {
  const found: WorkTargets['accounts'] = Object.fromEntries([...accounts, ...addresses].map(({ id }) => [id, FINE]))
  return { computers: [STUDIO], accounts, addresses, failed: false, answer: { repository: REPO, computers: [{ id: 'studio', ...FINE, accounts: found }], accounts: found, usual: null } }
}

function withCodex(change: { builds?: boolean; factoryChat?: boolean }, look: () => void) {
  const { codex }: { codex: ListedAgent } = LIST
  const before = { ...codex.can }
  Object.assign(codex.can, change)
  try { look() } finally { Object.assign(codex.can, before) }
}
const cantBuild = (name: string, look: () => void) => test(name, () => withCodex({ builds: false }, look))

test('two agents that Legan may pick stay with the person, and one alone is filled in', () => {
  assert.deepEqual(filledIn(facts([FIRST, OTHER]), REPO, choose(null)), choose(null))
  assert.deepEqual(filledIn(facts([OTHER]), REPO, choose(null)), choose('a-other'))
})

cantBuild('an account or address whose agent can’t build is never chosen by itself, and says which accounts can build', () => {
  const address: AiSource = { id: 'asrc_one', machine: 'studio', agent: 'codex', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
  const both = facts([OTHER, FIRST], [address])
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
