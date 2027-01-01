import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentRun, AiSource, Computer, OrderAccount } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { firstDestination, movePlaces } from './movePlaces.ts'

const computer = (id: string): Computer => ({
  id, name: id, os: 'Linux', status: 'online', lastSeenAt: null, runnerVersion: null, updateAvailable: false, agents: [{ id: 'claude', name: 'Claude Code', version: '1', model: null }],
})
const key: AgentAccount = { id: 'key', machine: 'office', agent: 'claude', label: 'Key', method: 'api_key', source: 'claude/mark/key', plan: null, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }
const local: AiSource = { id: 'local', machine: 'office', agent: 'claude', name: 'Local', source: 'asrc_local/1', kind: 'local', host: 'localhost', state: 'ready', model: 'local-model' }
const free = (source: string): OrderAccount => ({ source, agent: 'claude', label: 'Free', costs: false, restsUntil: null, computers: ['office'], state: 'ready' })
const works = { state: 'running', machine: 'studio', work: null } as unknown as AgentRun
const places = (facts: { agentAccounts?: AgentAccount[]; aiSources?: AiSource[] }, limits?: Parameters<typeof movePlaces>[3]) => {
  const known = { computers: [computer('studio'), computer('office')], agentAccounts: [], aiSources: [], ...facts }
  return movePlaces(works, accountsOf(known), known, limits)
}

test('only a fresh answer says that an account costs nothing', () => {
  const accounts = [free(key.source!)]
  for (const stale of [true, false]) {
    const options = places({ agentAccounts: [key] }, { accounts, at: new Date(), stale })
    assert.equal(firstDestination(options, null)?.source, stale ? null : key.source)
    assert.equal(options[0]!.accounts[0]!.notice, stale ? 'Charged per use.' : '')
  }
})

test('a model on the computer itself needs an answer before the dialog names its cost', () => {
  const shown = (accounts?: OrderAccount[]) => places({ aiSources: [local] }, accounts && { accounts, at: new Date() })[0]!.accounts[0]!
  assert.equal(shown().notice, 'Legan can’t see whether it costs money per use.')
  assert.equal(shown([{ ...free(local.source), costs: true }]).notice, 'Legan can’t see whether it costs money per use.')
  assert.equal(shown([free(local.source)]).notice, '')
})
