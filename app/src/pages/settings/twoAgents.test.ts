import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, Computer } from '../../../../shared/index.ts'
import { noAccountView } from '../../lib/accounts/accountStates.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { AGENTS, anyAgent, demoComputer, demoState, emptyComputer } from '../../lib/agent/computer.ts'
import { getState, update } from '../../lib/store.ts'
import { agentsShown, computerLine } from './computerFacts.ts'
import { givenAgents, givenDefaults, givenHere } from './givenAgents.ts'
import { setEnabled } from './setAgent.ts'
import { WORK_ROWS, optionsFor } from './workRoutes.ts'

const TWO: AgentId[] = ['claude', 'codex']
const reports = (name: string, ids: readonly AgentId[]): Computer => ({
  id: name, name, os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: ids.map(id => ({ id, name: AGENTS[id].label, version: AGENTS[id].version, model: null })),
})
const COMPUTERS = [reports('Desk', TWO), reports('Laptop', ['claude']), reports('Studio', [])]
const ACCOUNTS: AgentAccount[] = TWO.map(agent => ({ id: agent, machine: 'Desk', agent, method: 'oauth', plan: null, label: 'Work', source: `${agent}/mark/one`, state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }))

test('with computers that report only Claude Code and Codex, no setting, default or sentence names a third agent', () => {
  update({ computers: COMPUTERS })
  assert.deepEqual([givenAgents(COMPUTERS), agentsShown({}), ...COMPUTERS.map(agentsShown)], Array(5).fill(TWO))
  const accounts = accountsOf({ computers: COMPUTERS, agentAccounts: ACCOUNTS })
  const words = [
    givenDefaults('claude', COMPUTERS), givenDefaults('codex', COMPUTERS),
    TWO.flatMap(usual => WORK_ROWS.map(row => optionsFor(row, null, accounts, usual))),
    COMPUTERS.flatMap(computer => [false, true].map(builds => computerLine(computer, { seen: 'today', builds, accounts: ACCOUNTS }))),
    COMPUTERS.map(computer => noAccountView(computer, agentsShown(computer))),
    (['documents', 'builds', 'factoryChat'] as const).map(anyAgent),
  ]
  assert.doesNotMatch(JSON.stringify(words), /grok|xai/i)
})

test('this computer names no third agent before it is checked, and none takes over from an agent that is turned off', () => {
  assert.deepEqual([givenHere(emptyComputer()), givenHere(demoComputer())], [TWO, TWO])
  assert.deepEqual(givenHere({ agents: { grok: { version: '1.0.121', state: 'ready' } } }), [...TWO, 'grok'])
  update({ computer: emptyComputer() })
  demoState('online')
  assert.deepEqual(givenHere(getState().computer), TWO)
  update({ computer: { ...demoComputer(), agent: 'claude', enabled: { claude: true, codex: false } } })
  setEnabled('claude', false)
  assert.equal(getState().computer.agent, 'claude')
})
