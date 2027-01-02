import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AiSource, Computer, Hub, WorkKind } from '../../../../shared/index.ts'
import { accountsOf, choicesFor, namesApart, readyWithoutSignIn } from './accounts.ts'

const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.2.58', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const DESKTOP: Computer = { ...LAPTOP, id: 'desktop', name: 'Desktop' }
const claude: AgentAccount = {
  id: 'one', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-24T10:00:00.000Z', expiresAt: null,
}
const gateway: AiSource = { id: 'asrc_one', machine: 'laptop', agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
const listOf = (aiSources: AiSource[], computers = [LAPTOP, DESKTOP]) => accountsOf({ computers, agentAccounts: [claude], aiSources })
const choice = (changes: Partial<AiSource>, on: Partial<Computer> = {}, kept: string | null = null) => {
  const { label, description, disabled } = choicesFor('chat', listOf([{ ...gateway, ...changes }], [{ ...LAPTOP, ...on }]), kept)[1]!
  return [label, description, disabled]
}

test('an address stands after the sign-ins by its own name, and says who pays', () => {
  assert.deepEqual(choicesFor('chat', listOf([gateway])).map(one => one.value), ['claude/mark/one', 'asrc_one/1'])
  assert.deepEqual(choice({}), ['Claude Code, Team gateway', 'May be charged per use', false])
  assert.deepEqual(choice({ kind: 'local', agent: 'codex', name: 'Small model' }), ['Codex, Small model', 'Runs on Laptop', false])
})

test('an address that is off or blocked shows it and can’t be picked, unless it is the one that is chosen now', () => {
  assert.deepEqual(choice({ state: 'off' }).slice(1), ['Off', true])
  assert.deepEqual(choice({ state: 'off' }, {}, gateway.source).slice(1), ['Off', false])
  assert.deepEqual(choice({ state: 'company_settings' }).slice(1), ['Blocked by company settings', true])
  assert.deepEqual(choice({ state: 'key_refused' }).slice(1), ['Key refused. May be charged per use', false])
})

test('an address follows its computer, and needs the program there but not its sign-in', () => {
  const without = (problem: string) => ({ agents: LAPTOP.agents.map(agent => ({ ...agent, problem })) })
  assert.deepEqual(choice({}, { status: 'offline' }).slice(1), ['Computer is offline. May be charged per use', false])
  assert.deepEqual(choice({}, { pausedAt: '2026-12-24T09:00:00.000Z' }).slice(1), ['Its computer is paused. May be charged per use', false])
  assert.deepEqual(choice({}, { agents: [] }).slice(1), ['Not installed. May be charged per use', false])
  assert.deepEqual(choice({}, without('outdated')).slice(1), ['Needs an update. May be charged per use', false])
  assert.deepEqual(choice({ kind: 'local' }, { status: 'offline' }).slice(1), ['Computer is offline', false])
  assert.deepEqual(choice({}, without('signed_out')).slice(1), ['May be charged per use', false])
})

test('two addresses with one name are told apart by their computer, and one on Windows or on a computer that left is not listed', () => {
  const second = { ...gateway, id: 'asrc_two', machine: 'desktop', source: 'asrc_two/1' }
  const labels = (computers: Computer[]) => choicesFor('chat', listOf([gateway, second], computers)).map(one => one.label)
  assert.deepEqual(labels([LAPTOP, DESKTOP]), ['Claude Code, t•••@k•••.com', 'Claude Code, Team gateway on Laptop', 'Claude Code, Team gateway on Desktop'])
  assert.deepEqual(labels([LAPTOP]), ['Claude Code, t•••@k•••.com', 'Claude Code, Team gateway'])
  assert.deepEqual(labels([LAPTOP, { ...DESKTOP, os: 'Windows 11' }]), ['Claude Code, t•••@k•••.com', 'Claude Code, Team gateway'])
})

test('two addresses with one name on computers with one name are told apart by the system of their computer', () => {
  const second = { ...gateway, id: 'asrc_two', machine: 'desktop', source: 'asrc_two/1' }
  const labels = choicesFor('chat', listOf([gateway, second], [LAPTOP, { ...DESKTOP, name: 'Laptop', os: 'Ubuntu 24.04' }])).map(one => one.label)
  assert.deepEqual(labels.slice(1), ['Claude Code, Team gateway on Laptop, macOS 16.2', 'Claude Code, Team gateway on Laptop, Ubuntu 24.04'])
})

test('computers with one name are told apart by what differs: the system, when Legan last heard from them, the programs, and last a number', () => {
  const now = new Date('2026-12-24T10:05:00.000Z')
  const says = (...computers: Partial<Computer>[]) => [...namesApart(computers.map((changes, i) => ({ ...LAPTOP, id: `c${i}`, ...changes })), { now }).values()]
  const off = { status: 'offline' } as const
  assert.deepEqual(says({}, { name: 'Desktop' }), ['Laptop', 'Desktop'])
  assert.deepEqual(says({}, { os: 'Ubuntu 24.04' }, { name: 'Desktop' }), ['Laptop, macOS 16.2', 'Laptop, Ubuntu 24.04', 'Desktop'])
  assert.deepEqual(says({}, { ...off, lastSeenAt: '2026-12-24T07:00:00.000Z' }, { os: 'Ubuntu 24.04' }), ['Laptop, macOS 16.2, online', 'Laptop, macOS 16.2, last seen 3 hours ago', 'Laptop, Ubuntu 24.04'])
  assert.deepEqual(says({ ...off, lastSeenAt: null }, { ...off, lastSeenAt: '2026-12-20T12:00:00.000Z' }), ['Laptop, not connected yet', 'Laptop, last seen Dec 20'])
  assert.deepEqual(says({}, { agents: [LAPTOP.agents[0]!] }), ['Laptop, Claude Code and Codex', 'Laptop, Claude Code'])
  assert.deepEqual(says({}, { name: 'Desktop' }, { lastSeenAt: '2026-12-24T10:04:00.000Z' }), ['Laptop (1)', 'Desktop', 'Laptop (2)'])
})

test('a computer whose programs can’t be read keeps its name, and so does the other one of that name', () => {
  for (const agents of [null, 'claude', { claude: true }] as unknown as Computer['agents'][]) {
    const list = [LAPTOP, { ...LAPTOP, id: 'unread', agents }]
    assert.deepEqual([...namesApart(list)], [['laptop', 'Laptop, Claude Code and Codex'], ['unread', 'Laptop']], JSON.stringify(agents))
  }
})

test('the number of a computer is the same where its last contact is left out', () => {
  const list = [{ ...LAPTOP, status: 'offline' as const }, LAPTOP, LAPTOP].map((one, i) => ({ ...one, id: `c${i}` }))
  assert.deepEqual([...namesApart(list, { now: new Date('2026-12-24T13:00:00.000Z') }).values()], ['Laptop, last seen 3 hours ago', 'Laptop, online (2)', 'Laptop, online (3)'])
  assert.deepEqual([...namesApart(list, { seen: false }).values()], ['Laptop (1)', 'Laptop (2)', 'Laptop (3)'])
})

test('the same accounts say how long ago a computer was last seen at the moment the choices are made', () => {
  const list = [LAPTOP, { ...DESKTOP, name: 'Laptop', lastSeenAt: '2026-12-24T07:00:00.000Z' }].map(one => ({ ...one, status: 'offline' as const }))
  const accounts = listOf([gateway, { ...gateway, id: 'asrc_two', machine: 'desktop', source: 'asrc_two/1' }], list)
  const labels = (now: string) => choicesFor('chat', accounts, null, new Date(now)).slice(1).map(one => one.label)
  assert.deepEqual(labels('2026-12-24T10:05:00.000Z'), ['Claude Code, Team gateway on Laptop, last seen 5 minutes ago', 'Claude Code, Team gateway on Laptop, last seen 3 hours ago'])
  assert.deepEqual(labels('2026-12-24T12:00:00.000Z'), ['Claude Code, Team gateway on Laptop, last seen 2 hours ago', 'Claude Code, Team gateway on Laptop, last seen 5 hours ago'])
})

test('each kind of work lists only what it can use', () => {
  const listed = (kind: WorkKind) => choicesFor(kind, listOf([gateway, { ...gateway, id: 'asrc_two', agent: 'codex', source: 'asrc_two/1' }])).map(one => one.value)
  assert.deepEqual(listed('message'), ['claude/mark/one', 'asrc_one/1', 'asrc_two/1'])
  assert.deepEqual(listed('build'), listed('message'))
  assert.deepEqual(listed('factory_chat'), ['claude/mark/one', 'asrc_one/1'])
  assert.deepEqual(listed('thread'), ['claude/mark/one', 'asrc_one/1'])
})

test('what works without a sign-in is asked for anywhere, on one computer or for one program, a hub first', () => {
  const hub: Hub = {
    id: 'desk', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }],
    callers: [{ join: 'j1', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null }],
  }
  const list = accountsOf({ computers: [LAPTOP, DESKTOP], agentAccounts: [claude], aiSources: [gateway], hubs: [hub] })
  const names = (where?: Parameters<typeof readyWithoutSignIn>[1]) => readyWithoutSignIn(list, where).map(one => one.own!.name)
  assert.deepEqual(names(), ['the hub on Desktop', 'Team gateway'])
  assert.deepEqual(names({ machine: 'laptop', agent: 'claude' }), ['the hub on Desktop', 'Team gateway'])
  assert.deepEqual([names({ machine: 'desktop' }), names({ agent: 'codex' })], [[], []])
  assert.deepEqual(readyWithoutSignIn(accountsOf({ computers: [LAPTOP], agentAccounts: [claude] })), [])
})
