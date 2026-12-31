import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, Computer, Hub, HubAccount, HubCaller, HubUse, SourceSetting } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { settingOf } from './savedRoutes.ts'
import { WORK_ROWS, accountOf, inUse, lineOf, optionsFor } from './workRoutes.ts'

const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], ...more,
})
const LAPTOP = computer('laptop', 'Laptop')
const DESKTOP = computer('desktop', 'Desktop')
const STUDIO = computer('studio', 'Studio')
const ALL = [LAPTOP, DESKTOP, STUDIO]
const KEY: HubAccount = { id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }
const LOCAL: HubAccount = { ...KEY, id: 'local', label: 'Qwen 3', kind: 'local' }
const joined = (machine: string, more: Partial<HubCaller> = {}): HubCaller => ({ join: `j-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null, ...more })
const hub = (more: Partial<Hub> = {}): Hub => ({ id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [KEY], callers: [joined('laptop')], ...more })
const SIGN_IN: AgentAccount = {
  id: 'one', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-24T10:00:00.000Z', expiresAt: null,
}
const row = (kind: string) => WORK_ROWS.find(one => one.kind === kind)!
const [CHAT, BUILD] = [row('chat'), row('build')]
const ROUTE: SourceSetting = { agent: 'claude', source: 'claude/hub/desktop', model: null }
const listOf = (computers: Computer[], agentAccounts: AgentAccount[], hubs: Hub[], hubUses: HubUse[] = []) => accountsOf({ computers, agentAccounts, hubs, hubUses })
const names = (hubs: Hub[], route: SourceSetting | null = null, computers = ALL) => optionsFor(CHAT, route, listOf(computers, [SIGN_IN], hubs), 'claude').slice(1).map(one => one.label)
const line = (more: Partial<Hub>, computers = ALL, at = CHAT) => lineOf(at, ROUTE, listOf(computers, [], [hub(more)]))

test('a hub is one choice, however many computers use it, and is saved under its own key', () => {
  const choices = listOf(ALL, [SIGN_IN], [hub({ callers: [joined('laptop'), joined('studio')] })])
  assert.deepEqual(optionsFor(CHAT, null, choices, 'claude').slice(1).map(({ value, label }) => [value, label]), [['claude/mark/one', 'Claude Code, t•••@k•••.com'], ['claude/hub/desktop', 'Claude Code, through the hub on Desktop']])
  assert.deepEqual(settingOf(choices[1]!, null), ROUTE)
})

test('a hub is offered only when a Mac or a Linux computer uses it and it has an account that an agent can use', () => {
  const away: Partial<Hub>[] = [
    { callers: [] }, { callers: [joined('laptop', { state: 'offered' })] }, { callers: [joined('laptop', { refusal: { by: 'hub', reason: 'tagged' } })] },
    { accounts: [] }, { accounts: [{ ...KEY, on: false }] }, { accounts: [{ ...KEY, form: 'chat' }] },
  ]
  for (const more of away) assert.deepEqual(listOf(ALL, [], [hub(more)]).filter(one => one.offered), [], JSON.stringify(more))
  assert.deepEqual(listOf([{ ...LAPTOP, os: 'Windows 11' }, DESKTOP], [], [hub()]).filter(one => one.offered), [])
  assert.deepEqual(names([]), ['Claude Code, t•••@k•••.com'])
  assert.deepEqual(names([hub({ accounts: [{ ...KEY, form: 'responses' }] })]).slice(1), ['Codex, through the hub on Desktop'])
  assert.deepEqual(names([hub({ accounts: [KEY, { ...LOCAL, form: 'responses' }] })]).slice(1), ['Claude Code, through the hub on Desktop', 'Codex, through the hub on Desktop'])
})

test('two hubs on computers with one name are told apart by a computer that uses each', () => {
  const twin = computer('twin', 'Desktop')
  assert.deepEqual(names([hub(), hub({ id: 'twin', machine: 'twin', callers: [joined('studio')] })], null, [...ALL, twin]).slice(1), ['Claude Code, through the hub on Desktop, used by Laptop', 'Claude Code, through the hub on Desktop, used by Studio'])
})

test('a chosen hub that can’t work says why, and what happens to the work', () => {
  assert.equal(line({ on: false }), 'The hub on Desktop is off. New work waits for this hub. Charged per use.')
  assert.equal(line({ on: false, accounts: [LOCAL] }), 'The hub on Desktop is off. New work waits for this hub.')
  assert.equal(line({ on: false }, ALL, BUILD), 'The hub on Desktop is off. Builds can’t start with this hub.')
  assert.equal(line({}, [LAPTOP, { ...DESKTOP, status: 'offline' }]), 'The hub on Desktop is offline. New work waits for this hub. Charged per use.')
  assert.equal(line({}, [{ ...LAPTOP, os: 'Windows 11' }, DESKTOP]), line({ callers: [] }))
  assert.equal(line({ callers: [] }), 'No Mac or Linux computer uses the hub on Desktop. New work waits for this hub.')
  assert.equal(line({ accounts: [{ ...KEY, form: 'responses' }] }), 'The hub on Desktop has no account for Claude Code. New work waits for this hub.')
  for (const more of [{ status: 'offline' }, { pausedAt: '2026-12-24T09:00:00.000Z' }, { agents: [] }] as Partial<Computer>[]) {
    assert.equal(line({}, [{ ...LAPTOP, ...more }, DESKTOP]), 'No computer that uses the hub on Desktop is ready. New work waits for this hub. Charged per use.')
  }
})

test('a computer that is signed out can use a hub', () => {
  assert.equal(line({ accounts: [LOCAL] }, [{ ...LAPTOP, agents: [{ ...LAPTOP.agents[0]!, problem: 'signed_out' }] }, DESKTOP]), 'The hub on Desktop uses a local model.')
})

test('a hub that is no longer offered stays shown where it is chosen, and a hub that is gone asks for another account', () => {
  assert.deepEqual(names([hub({ callers: [] })], ROUTE), ['Claude Code, t•••@k•••.com', 'Claude Code, through the hub on Desktop'])
  assert.deepEqual(names([], ROUTE), ['Claude Code, t•••@k•••.com', 'Account not found'])
  assert.equal(accountOf(ROUTE, listOf(ALL, [SIGN_IN], [])), null)
})

test('the price follows the accounts on the hub', () => {
  const cost = (accounts: HubAccount[]) => optionsFor(CHAT, null, listOf(ALL, [], [hub({ accounts })]), 'claude')[1]!.description
  assert.deepEqual([[KEY], [LOCAL], [KEY, LOCAL], [LOCAL, { ...KEY, on: false }]].map(cost), ['Charged per use', undefined, 'May be charged per use', undefined])
  assert.equal(line({}), 'The hub on Desktop uses an API key, so your provider charges per use.')
  assert.equal(line({ accounts: [LOCAL] }), 'The hub on Desktop uses a local model.')
})

test('in the list a hub that can’t work says so in two or three words, and still what it will cost', () => {
  const said = (more: Partial<Hub>, computers = ALL) => optionsFor(CHAT, ROUTE, listOf(computers, [], [hub(more)]), 'claude')[1]!.description
  assert.deepEqual([said({ on: false }), said({}, [LAPTOP, { ...DESKTOP, status: 'offline' }]), said({ callers: [] }), said({ accounts: [] }), said({}, [{ ...LAPTOP, agents: [] }, DESKTOP])], ['Hub is off. Charged per use', 'Hub is offline. Charged per use', 'Not used', 'No account', 'No computer ready. Charged per use'])
  assert.equal(said({ on: false, accounts: [LOCAL] }), 'Hub is off')
})

const used = (more: Partial<HubUse> = {}): HubUse => ({ id: 'laptop', machine: 'laptop', mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }], ...more })
const OF_MIRA: SourceSetting = { agent: 'claude', source: 'claude/hub/guest_1', model: null }

test('the hub of another person is a choice for the agent that it has an account for, and says that its owner pays', () => {
  const CODEX = { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'codex' as const, name: 'Codex', version: '0.156.0', model: null }] }
  const at = (more: Partial<HubUse> = {}) => optionsFor(CHAT, null, listOf([CODEX, DESKTOP, STUDIO], [], [], [used(more)]), 'claude').slice(1).map(({ label, description }) => [label, description])
  assert.deepEqual(at(), [['Claude Code, through Mira’s hub', 'Its owner pays']])
  assert.deepEqual(at({ forms: [{ form: 'anthropic', kind: 'local' }] }), [['Claude Code, through Mira’s hub', undefined]])
  assert.deepEqual(at({ forms: [{ form: 'responses', kind: 'key' }, { form: 'chat', kind: 'local' }] }), [['Codex, through Mira’s hub', 'Its owner pays']])
  assert.deepEqual([at({ forms: [{ form: 'chat', kind: 'local' }] }), at({ state: 'refused' })], [[], []])
})

test('a chosen hub of another person that can’t work says why', () => {
  const says = (more: Partial<HubUse>) => lineOf(CHAT, OF_MIRA, listOf(ALL, [], [], [used(more)]))
  assert.equal(says({}), 'Mira’s hub uses an API key, so its owner pays for your use.')
  assert.equal(says({ state: 'silent' }), 'Mira’s hub doesn’t answer. New work waits for this hub. Its owner pays.')
  assert.match(says({ limited: { until: '2999-01-01T12:00:00.000Z' } })!, /^Your limit on Mira’s hub is reached until Jan 1, 2999, .+\. You can ask its owner for a higher one\. New work waits for this hub\. Its owner pays\.$/)
  assert.equal(says({ limited: { until: '2020-01-01T12:00:00.000Z' } }), says({}))
  assert.equal(says({ forms: [] }), 'Mira’s hub has no account for Claude Code. New work waits for this hub.')
})

test('one teammate’s hub on two computers is two choices, each with its computer, and a refused one is none', () => {
  const uses = (state: HubUse['state']) => [used({ state }), used({ id: 'studio', machine: 'studio', mark: 'guest_2' })]
  const labels = (state: HubUse['state'], route: SourceSetting | null) => optionsFor(CHAT, inUse(route, listOf(ALL, [], [], uses(state))), listOf(ALL, [], [], uses(state)), 'claude').slice(1).map(({ label }) => label)
  const both = ['Claude Code, through Mira’s hub, used by Laptop', 'Claude Code, through Mira’s hub, used by Studio']
  assert.deepEqual([labels('answers', null), labels('refused', OF_MIRA), labels('refused', null)], [both, ['Claude Code, through Mira’s hub'], ['Claude Code, through Mira’s hub']])
})

test('a hub of another person counts as chosen only while it lets the computer in, and the saved choice is kept', () => {
  const chosen = (uses: HubUse[], route: SourceSetting = OF_MIRA) => inUse(route, listOf(ALL, [], [], uses))
  assert.deepEqual([chosen([used()]), chosen([used({ state: 'silent' })])], [OF_MIRA, OF_MIRA])
  assert.deepEqual([chosen([used({ state: 'refused' })]), chosen([]), chosen([used({ mark: 'guest_2' })])], [null, null, null])
  assert.deepEqual(chosen([], ROUTE), ROUTE)
})
