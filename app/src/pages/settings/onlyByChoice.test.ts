import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, Computer } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { demoComputer } from '../../lib/agent/computer.ts'
import { getState, update } from '../../lib/store.ts'
import { givenAgents, givenDefaults } from './givenAgents.ts'
import { setEnabled } from './setAgent.ts'
import { WORK_ROWS, optionsFor, routeOf, valueOf } from './workRoutes.ts'

const DESK: Computer = {
  id: 'desk', name: 'Desk', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }],
}
const ACCOUNT: AgentAccount = {
  id: 'one', machine: 'desk', agent: 'grok', method: 'grok.com', plan: null, label: 't•••@k•••.com', person: 'p1', source: 'grok/mark/one', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-24T10:00:00.000Z', expiresAt: null,
}

test('What goes where offers the only account, one of Grok Build, and sends no work to it until it is chosen', () => {
  const accounts = accountsOf({ computers: [DESK], agentAccounts: [ACCOUNT] })
  for (const kind of ['chat', 'document'] as const) {
    const row = WORK_ROWS.find(one => one.kind === kind)!
    const route = routeOf(row, {})
    assert.equal(valueOf(route), 'default', kind)
    assert.deepEqual(optionsFor(row, route, accounts, 'claude').map(({ value }) => value), ['default', 'grok/mark/one'], kind)
    assert.equal(optionsFor(row, route, accounts, 'claude')[0]!.label, 'Default (Claude Code)', kind)
    assert.equal(optionsFor(row, route, accounts, 'grok')[0]!.label, 'Default (Grok Build)', kind)
  }
})

test('turning off the default agent does not make Grok Build the default', () => {
  for (const [codex, next] of [[false, 'claude'], [true, 'codex']] as const) {
    update({ computer: { ...demoComputer(), agent: 'claude', enabled: { claude: true, codex, grok: true } } })
    setEnabled('claude', false)
    assert.equal(getState().computer.agent, next)
  }
})

test('the default agent and the models list Grok Build only when a computer from the server has it', () => {
  const other = { ...DESK, agents: [{ id: 'claude' as const, name: 'Claude Code', version: '2.1.347', model: null }] }
  const offered = (saved: AgentId, list: Computer[]) => givenDefaults(saved, list).map(({ value, disabled }) => [value, !!disabled])
  assert.deepEqual([givenAgents([other]), givenAgents([]), givenAgents([other, DESK])], [['claude', 'codex'], ['claude', 'codex'], ['claude', 'codex', 'grok']])
  assert.deepEqual(offered('claude', [other]), [['claude', false], ['codex', false]])
  assert.deepEqual(offered('claude', [other, DESK]), [['claude', false], ['codex', false], ['grok', false]])
  assert.deepEqual(offered('grok', [other]), [['claude', false], ['codex', false], ['grok', true]])
})

test('a saved Grok Build default stays visible and disabled until a computer supports it', () => {
  const mac = { ...DESK, agents: [{ ...DESK.agents[0]!, problem: 'not_on_mac' }] }
  const linux = { ...DESK, id: 'linux', os: 'Debian' }
  assert.deepEqual(givenDefaults('grok', [mac]).at(-1), { value: 'grok', label: 'Grok Build', disabled: true })
  assert.deepEqual(givenDefaults('grok', [mac, linux]).at(-1), { value: 'grok', label: 'Grok Build' })
})
