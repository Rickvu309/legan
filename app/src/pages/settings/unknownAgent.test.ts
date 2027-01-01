import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, Computer, PlansLeft, SourceSetting } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { sourcesOf } from '../../lib/accounts/accountStates.ts'
import { arrives, type Arriving } from '../../lib/remote/testing/arrives.test.ts'
import { getState } from '../../lib/store.ts'
import { computerLine, computerMark } from './computerFacts.ts'
import { leftLines } from '../../lib/planWindows/planLeft.ts'
import { givenDefaults } from './givenAgents.ts'
import { settingOf, withRoute } from './savedRoutes.ts'
import { WORK_ROWS, accountOf, lineOf, optionsFor, routeOf, valueOf } from './workRoutes.ts'

const QUILL = 'quill' as AgentId
const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const SENT = { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'quill', name: 'Quill', version: '1.0.0', model: null }] }
const CLAUDE: AgentAccount = {
  id: 'one', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-24T10:00:00.000Z', expiresAt: null,
}
const OTHER: AgentAccount = { ...CLAUDE, id: 'two', agent: QUILL, method: 'quill_sign_in', source: 'quill/mark/one' }
const CHAT = WORK_ROWS.find(row => row.kind === 'chat')!
const computer = (data: Computer): Arriving => ({ collection: 'computers', id: data.id, data })
const account = (data: AgentAccount): Arriving => ({ collection: 'agentAccounts', id: data.id, data })
const saved = (agent: AgentId, route: SourceSetting | null): Arriving => ({ collection: 'storeValues', id: 'computer', data: { value: { agent, models: { claude: 'opus' }, routes: { ...(route && { chat: route }), document: settingOf({ agent: 'claude', source: 'claude/mark/one' }, null) } } } })
const BEFORE = [computer(LAPTOP), account(CLAUDE), saved('claude', null)]

test('the row of a computer says the same with another agent on it as without', async () => {
  await arrives({ before: BEFORE, now: [computer(SENT), account(OTHER)] }, how => {
    const [now] = getState().computers!
    const accounts = accountsOf(getState())
    assert.equal(computerLine(now!, { seen: 'now', builds: false, list: accounts }), 'macOS 16.2, Claude Code and Codex ready', how)
    assert.deepEqual(computerMark(now!, accounts), computerMark(LAPTOP, []), how)
  })
})

test('What goes where shows a saved account of another agent as it is, and saving another row keeps it', async () => {
  const route = settingOf({ agent: QUILL, source: OTHER.source! }, 'quill-large')
  await arrives({ before: BEFORE, now: [computer(SENT), account(OTHER), saved('claude', route)] }, how => {
    const { computer: setting } = getState()
    const accounts = accountsOf(getState())
    const shown = routeOf(CHAT, setting.routes)
    assert.equal(valueOf(shown), 'quill/mark/one', how)
    assert.equal(accountOf(shown, accounts)?.name, 'Quill, Another sign-in method', how)
    assert.deepEqual(optionsFor(CHAT, shown, accounts, 'claude').map(({ label, disabled }) => [label, !!disabled]), [['Default (Claude Code)', false], ['Claude Code, t•••@k•••.com', false], ['Quill, Another sign-in method', false]], how)
    assert.deepEqual(optionsFor(CHAT, null, accounts, 'claude').map(({ label }) => label), ['Default (Claude Code)', 'Claude Code, t•••@k•••.com'], how)
    assert.deepEqual(withRoute(setting.routes, 'document', null), { chat: route }, how)
  })
})

test('a saved route to another agent whose account is gone says so, and isn’t shown as the default', async () => {
  await arrives({ before: BEFORE, now: [saved('claude', settingOf({ agent: QUILL, source: OTHER.source! }, null))] }, how => {
    const shown = routeOf(CHAT, getState().computer.routes)
    assert.equal(valueOf(shown), 'quill/mark/one', how)
    assert.deepEqual(optionsFor(CHAT, shown, accountsOf(getState()), 'claude').at(-1), { value: 'quill/mark/one', label: 'Account not found', disabled: true }, how)
    assert.equal(lineOf(CHAT, shown, accountsOf(getState())), 'This account is no longer on your computers. New work waits until you choose another.', how)
  })
})

test('the default agent stays the saved one, shown by its name and not offered anew', async () => {
  const offered = () => givenDefaults(getState().computer.agent, getState().computers!).map(({ value, label, disabled }) => [value, label, !!disabled])
  await arrives({ before: BEFORE, now: [computer(SENT), saved(QUILL, null)] }, how => assert.deepEqual(offered(), [['claude', 'Claude Code', false], ['codex', 'Codex', false], ['quill', 'Quill', true]], how))
  await arrives({ before: BEFORE, now: [computer(SENT)] }, how => assert.deepEqual(offered(), [['claude', 'Claude Code', false], ['codex', 'Codex', false]], how))
})

test('what is left of another agent’s plan is read by its account, not by its name', async () => {
  const left = { plans: [{ source: 'quill/mark/one', windows: [{ window: 'a_new_window', used: 40, resetsAt: null, reportedAt: '2026-12-24T10:00:00.000Z' }] }] } as unknown as PlansLeft
  await arrives({ before: BEFORE, now: [computer(SENT), account(OTHER)] }, how => {
    const source = sourcesOf(getState().computers!, getState().agentAccounts!).find(one => one.agent === QUILL)
    assert.match(leftLines(left, source!.source, new Date('2026-12-24T11:00:00.000Z'))[0]!, /^60% of another window left\./, how)
  })
})
