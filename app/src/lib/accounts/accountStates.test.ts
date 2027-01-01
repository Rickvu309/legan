import assert from 'node:assert/strict'
import { withComputers } from '../testing/whenAble.test.ts'
import { test } from 'node:test'
import type { AgentAccount, AgentAccountState, AgentId, Computer } from '../../../../shared/index.ts'
import { accountRefusal, accountView, installedView, noAccountView, sourcesOf, keyExpired } from './accountStates.ts'

const BOTH: AgentId[] = ['claude', 'codex']
const computer: Computer = {
  id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-18T10:29:00.000Z', runnerVersion: '0.2.1', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const account: AgentAccount = {
  id: 'agac_1', machine: 'mach_studio', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-18T10:29:00.000Z', expiresAt: null,
}
const view = (changes: Partial<AgentAccount> | null, on: Partial<Computer> = {}) => accountView({ ...computer, ...on }, 'claude', changes && { ...account, ...changes })
const withProblem = (problem: string) => ({ agents: [{ ...computer.agents[0]!, problem }] })
const KEY = { method: 'api_key', label: 'API key', plan: null }

test('Grok Build account help distinguishes a Mac, a sandbox and an unknown problem', () => {
  for (const [problem, state, help] of [['not_on_mac', 'Linux only', null], ['sandbox', 'Can’t start', 'fix_agent'], ['new_problem', 'Not ready', null]] as const) {
    const on = { ...computer, agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null, problem }] }
    for (const own of [null, { ...account, agent: 'grok' as const, method: 'grok.com' }]) {
      const shown = accountView(on, 'grok', own)
      assert.deepEqual([shown.state, shown.help], [state, help])
    }
  }
})

test('each state has its word, its dot, its help and its one control', () => {
  const seen = (state: AgentAccountState, on: Partial<Computer> = {}) => {
    const v = view({ state }, on)
    return [v.tone, v.state, v.help, v.action]
  }
  assert.deepEqual(seen('ready'), ['review', 'Connected', null, 'disconnect'])
  assert.deepEqual(seen('expired'), ['error', 'Sign-in expired', 'sign_in', 'disconnect'])
  assert.deepEqual(seen('signed_out'), ['error', 'Signed out', 'sign_in', 'disconnect'])
  assert.deepEqual(seen('changed'), ['pending', 'Different sign-in', null, 'connect'])
  assert.deepEqual(seen('disconnected'), ['neutral', 'Disconnected', null, 'connect'])
  assert.deepEqual(seen('unknown', { status: 'offline' }), ['neutral', 'Computer is offline', null, 'disconnect'])
})

test('only a ready account that can run now is shown as connected', () => {
  const words = [
    view({}, { status: 'offline' }),
    view({}, withProblem('sandbox')),
    view({}, withProblem('outdated')),
    view({}, withProblem('own_folder')),
    view({}, withProblem('codex_folder')),
    view({}, { agents: [] }),
    view({ state: 'something_new' as AgentAccountState }),
  ].map(v => v.state)
  assert.deepEqual(words, ['Computer is offline', 'Can’t start', 'Needs an update', 'Wrong folder', 'Wrong folder', 'Not installed', 'Not checked yet'])
})

test('connecting needs the computer online', () => {
  assert.equal(view({ state: 'disconnected', connectedAt: null }).action, 'connect')
  assert.equal(view({ state: 'disconnected', connectedAt: null }, { status: 'offline' }).action, null)
})

test('a changed sign-in names the person only when the sign-in names one', () => {
  assert.deepEqual(view({ state: 'changed' }).lines, ['Now signed in as t•••@k•••.com. Connect it if Legan may use it.'])
  const key = view({ state: 'changed', ...KEY })
  assert.equal(key.state, 'Different sign-in')
  assert.deepEqual(key.lines, ['Now it uses this: API key. Connect it if Legan may use it.', 'If another one replaces it, Legan can’t see such a change.'])
})

test('a person shows the masked label and plan, and a key says Legan can’t see another one take its place', () => {
  const who = (changes: Partial<AgentAccount>) => {
    const v = view(changes)
    return [v.plan, ...v.lines]
  }
  assert.deepEqual(who({}), ['Max', 't•••@k•••.com'])
  assert.deepEqual(who({ method: 'chatgpt', plan: 'business_plus' }), ['Business Plus', 't•••@k•••.com'])
  assert.deepEqual(who(KEY), [null, 'API key', 'If another one replaces it, Legan can’t see such a change.'])
  assert.deepEqual(who({ method: 'unread', label: 'unread', plan: null }), [null, 'Account Legan can’t read', 'If another one replaces it, Legan can’t see such a change.'])
  assert.deepEqual(who({ method: 'device_grant_v2', label: 'device_grant_v2', plan: null }), [null, 'Another sign-in method', 'If another one replaces it, Legan can’t see such a change.'])
})

test('a program that sends its requests to an address of the person’s own says so, and says who can read them', () => {
  const custom = 'Legan sends this program’s requests to an address that you or your company set. Whoever runs that address can read them. Legan can’t see a plan behind it.'
  const token = { method: 'oauth_token', label: 'Custom address', plan: null, address: { host: 'ai.example.net', custom: true } }
  assert.deepEqual(view(token).lines, ['Custom address ai.example.net', custom])
  assert.deepEqual(view({ ...token, state: 'changed' }).lines, ['Now it uses this: Custom address ai.example.net. Connect it if Legan may use it.', custom])
  const through = view({ address: { host: 'ai.example.net', custom: false } })
  assert.deepEqual([through.plan, ...through.lines], ['Max', 't•••@k•••.com', 'This sign-in goes through an address that you or your company set. Whoever runs that address can read the requests and any key or token sent with them.'])
  assert.deepEqual(view({ address: null }).lines, ['t•••@k•••.com'])
})

test('Codex with a provider of its own says who can read the requests, and names no sign-in there', () => {
  const own = { method: 'own_provider', label: 'own_provider', plan: null, address: { host: 'ai.example.net', custom: false } }
  const said = 'Codex sends its requests to an address that you or your company set. Whoever runs that address can read them.'
  assert.equal(view(own).lines.at(-1), said)
  assert.equal(rows([held('b', { machine: 'desktop', agent: 'codex', source: 'codex/own_provider/desktop', ...own })])[0]!.at(-1), `On Desktop, ${said}`)
})

test('an expired key asks for a new key, because signing in would not replace it', () => {
  const v = view({ state: 'expired', ...KEY })
  assert.equal(v.help, null)
  assert.equal(v.lines.at(-1), 'Replace the key or token on Studio Mac. Legan never asks for it here.')
  assert.equal(view({ state: 'expired' }).lines.at(-1), 'Sign in again on Studio Mac. Legan never asks for the password here.')
})

test('the agent’s row never says more than its account allows', () => {
  const row = (changes: Partial<AgentAccount> | null, on: Partial<Computer> = {}, places = { builds: true, buildsHere: true }) => {
    const v = installedView({ ...computer, ...on }, 'claude', changes && { ...account, ...changes }, places)
    return [v.tone, v.state, v.note]
  }
  const works = 'Version 2.1.347. Ready for documents and chats.'
  const needs = `${works} Work orders need an account, below.`
  const fails = 'Version 2.1.347. Its sign-in doesn’t work now. See Accounts, below.'
  assert.deepEqual(row({}), ['neutral', 'Installed', works])
  assert.deepEqual(row(null), ['neutral', 'Installed', needs])
  assert.deepEqual(row(null, { updateAvailable: true }), ['neutral', 'Installed', needs])
  const off = 'Version 2.1.347. You disconnected its account, so Legan doesn’t use it. See Accounts, below.'
  const asks = 'Version 2.1.347. Another account is signed in, so Legan doesn’t use it yet. See Accounts, below.'
  for (const builds of [true, false]) {
    assert.deepEqual(row({ state: 'disconnected' }, {}, { builds, buildsHere: true }), ['neutral', 'Installed', off])
    assert.deepEqual(row({ state: 'changed' }, {}, { builds, buildsHere: true }), ['neutral', 'Installed', asks])
    assert.deepEqual(row({ state: 'signed_out' }, {}, { builds, buildsHere: true }), ['neutral', 'Installed', fails])
  }
  assert.deepEqual(row({ state: 'expired' }), ['neutral', 'Installed', fails])
  assert.deepEqual(row({ state: 'disconnected', expiresAt: '2020-01-01T00:00:00.000Z' }), ['neutral', 'Installed', fails])
  assert.deepEqual(row({ state: 'unknown' }, { status: 'offline' }), ['neutral', 'Was installed', 'Version 2.1.347.'])
  assert.deepEqual(row(null, {}, { builds: true, buildsHere: false }), ['neutral', 'Installed', works])
  const wide = { agents: [{ ...computer.agents[0]!, settings: 'too_wide' as const }] }
  const stops = 'Version 2.1.347. Documents and chats don’t start, because its own settings add a folder. To see which, run ~/.legan/bin/legan status there.'
  assert.deepEqual([row({}, wide), row(null, wide, { builds: false, buildsHere: true })], [['neutral', 'Installed', stops], ['neutral', 'Installed', stops]])
  assert.deepEqual(row({}, { ...wide, status: 'offline' }), ['neutral', 'Was installed', 'Version 2.1.347.'])
  assert.deepEqual(row(null, {}, { builds: false, buildsHere: true }), ['review', 'Ready', 'Version 2.1.347'])
})

test('with no account at all, the computer says what to do next', () => {
  const none = (on: Partial<Computer> = {}) => {
    const { line, agents } = noAccountView({ ...computer, ...on }, BOTH)
    return [line, ...agents.map(a => a.help)]
  }
  assert.deepEqual(none(), ['Sign in on Studio Mac, and it shows here within a minute.', 'sign_in', 'sign_in'])
  assert.deepEqual(none(withProblem('signed_out')), ['Sign in on Studio Mac, and it shows here within a minute.', 'sign_in', 'fix_agent'])
  assert.deepEqual(none({ agents: [] }), ['Get Claude Code or Codex working on Studio Mac, then sign in there.', 'fix_agent', 'fix_agent'])
  assert.match(String(none({ status: 'offline' })[0]), /is offline\. Wake it/)
  assert.match(String(none({ status: 'offline', lastSeenAt: null, agents: [] })[0]), /hasn’t connected to Legan yet/)
  assert.equal(none({ updateAvailable: true })[0], 'Legan on Studio Mac is out of date. It updates by itself when it isn’t working, then its accounts show here.')
  assert.match(String(none({ updateAvailable: true, notTaken: { version: '0.2.2', why: 'not_started' } })[0]), /out of date\. It updates by itself/)
  assert.equal(none({ updateAvailable: true, notTaken: { version: '9.0.0', why: 'needs_command' }, updateCommand: 'update' })[0], 'Legan on Studio Mac is out of date. The computer’s page shows the command for the update. Run it on that computer, then its accounts show here.')
})

test('on the page of a computer whose update needs a command, nobody is sent to that page', () => {
  const old: Computer = { ...computer, updateAvailable: true }
  const needs: Computer = { ...old, notTaken: { version: '0.2.2', why: 'needs_command' }, updateCommand: 'update' }
  const said = (on: Computer & { onItsPage?: true }) => [noAccountView(on, BOTH).line, ...accountView(on, 'claude', null).lines]
  const twice = (text: string) => [text, text]
  assert.deepEqual(said({ ...needs, onItsPage: true }), twice('Legan on Studio Mac is out of date. Run the command for the update on that computer, then its accounts show here.'))
  assert.deepEqual(said(needs), twice('Legan on Studio Mac is out of date. The computer’s page shows the command for the update. Run it on that computer, then its accounts show here.'))
  assert.deepEqual(said({ ...old, onItsPage: true }), said(old))
})

test('a refusal says what happened, where, and what to do, never a code', () => {
  assert.match(accountRefusal.connect({ code: 'account_moved', message: 'x' }, 'Studio Mac'), /sign-in on Studio Mac changed/)
  assert.match(accountRefusal.connect({ code: 'computer_offline', message: 'x' }, 'Studio Mac'), /Studio Mac is offline\. Wake it/)
  assert.match(accountRefusal.connect({ code: 'network', network: true }, 'Studio Mac'), /can’t be reached/)
  assert.equal(accountRefusal.connect({ code: 'http_500', message: 'The shared sentence.', wordless: true }, 'Studio Mac'), 'Legan couldn’t connect this account. Try again.')
  assert.equal(accountRefusal.disconnect({ code: 'http_500', message: 'The shared sentence.', wordless: true }), 'Legan couldn’t disconnect this account. Try again.')
})

const LAPTOP: Computer = { id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T03:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }] }
const DESKTOP: Computer = { ...LAPTOP, id: 'desktop', name: 'Desktop' }
const held = (id: string, changes: Partial<AgentAccount> = {}): AgentAccount => ({
  id, machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', state: 'ready', connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: null, expiresAt: null, source: 'claude/mark/one', ...changes,
})
const rows = (accounts: AgentAccount[], computers: Computer[] = [LAPTOP, DESKTOP]) => sourcesOf(computers, accounts).map(({ label, state, lines }) => [label, state, ...lines])
const ids = (among: readonly { account: AgentAccount }[]) => among.map(({ account }) => account.id)

test('accounts with an equal source are one row that names its computers, and an equal mask alone joins nothing', () => {
  assert.deepEqual(rows([held('a'), held('b', { machine: 'desktop' })]), [['Claude Code', 'Connected', 't•••@k•••.com on Laptop and Desktop. Only you. Included in your Max plan.']])
  assert.deepEqual(rows([held('a'), held('b', { machine: 'desktop', source: 'claude/mark/two' })]), [
    ['Claude Code', 'Connected', 't•••@k•••.com on Laptop. Only you. Included in your Max plan.'],
    ['Claude Code', 'Connected', 't•••@k•••.com on Desktop. Only you. Included in your Max plan.'],
  ])
  const { source: _, ...old } = held('a')
  assert.equal(rows([old, { ...old, id: 'b', machine: 'desktop' }]).length, 2)
  assert.deepEqual(rows([held('a', { machine: 'gone' })]), [])
})

test('a replaced sign-in is a row of its own that names the new account', () => {
  const other = { machine: 'desktop', label: 'd•••@s•••.com', source: 'claude/mark/two' }
  const both = sourcesOf([LAPTOP, DESKTOP], [held('a'), held('b', { ...other, state: 'changed' })])
  assert.deepEqual(both.map(({ state, lines }) => [state, ...lines]), [
    ['Connected', 't•••@k•••.com on Laptop. Only you. Included in your Max plan.'],
    ['Different sign-in', 'd•••@s•••.com on Desktop. Only you. Included in your Max plan.', 'Connect it if Legan may use it.'],
  ])
  assert.deepEqual(both.map(({ connect, connectHere }) => [connect?.account.id ?? null, ids(connectHere)]), [[null, []], ['b', []]])
  assert.equal(sourcesOf([LAPTOP, DESKTOP], [held('a'), held('b', { ...other, source: 'claude/mark/one', state: 'changed' })]).length, 2, 'another name never joins')
  const [same] = sourcesOf([LAPTOP, DESKTOP], [held('a'), held('b', { machine: 'desktop', state: 'changed' })])
  assert.deepEqual([same!.state, same!.lines.at(-1), same!.connect, ids(same!.connectHere)], ['Connected', 'Different sign-in on Desktop.', null, ['b']], 'the same account, new on one computer')
  assert.deepEqual(rows([held('a'), held('b', { ...other, state: 'disconnected' })]).map(row => row.slice(1, 3)), [
    ['Connected', 't•••@k•••.com on Laptop. Only you. Included in your Max plan.'],
    ['Disconnected', 'd•••@s•••.com on Desktop. Only you. Included in your Max plan.'],
  ])
})

test('one Connect never covers two computers, because an equal mask can hide another account', () => {
  const off = { state: 'disconnected' } as const
  const [both] = sourcesOf([LAPTOP, DESKTOP], [held('a', off), held('b', { ...off, machine: 'desktop' })])
  assert.deepEqual([both!.connect, ids(both!.connectHere)], [null, ['a', 'b']])
})

test('a source that differs between computers says where, and offers each choice for its own computer', () => {
  const [mixed] = sourcesOf([LAPTOP, DESKTOP], [held('a', { state: 'disconnected' }), held('b', { machine: 'desktop' })])
  assert.deepEqual([mixed!.state, ...mixed!.lines], ['Connected', 't•••@k•••.com on Desktop. Only you. Included in your Max plan.', 'Disconnected on Laptop.'])
  assert.deepEqual([mixed!.connect, ids(mixed!.connectHere), ids(mixed!.disconnect)], [null, ['a'], ['b']])
  const [asks] = sourcesOf([LAPTOP], [held('a', { state: 'changed' })])
  assert.deepEqual([asks!.state, asks!.lines[1], asks!.connect?.account.id], ['Different sign-in', 'Connect it if Legan may use it.', 'a'])
})

test('a source is offline only when every computer that has it is', () => {
  const off: Computer = { ...LAPTOP, status: 'offline' }
  assert.equal(rows([held('a')], [off])[0]![1], 'Computer is offline')
  assert.deepEqual(rows([held('a'), held('b', { machine: 'desktop' })], [off, DESKTOP])[0]!.slice(1), ['Connected', 't•••@k•••.com on Laptop and Desktop. Only you. Included in your Max plan.'])
})

test('a source says what it costs only where Legan can know', () => {
  const line = (changes: Partial<AgentAccount>) => rows([held('a', changes)])[0]!.slice(2)
  assert.deepEqual(line({ method: 'api_key', plan: null }), ['API key on Laptop. Only you. Your provider charges per use.'])
  assert.deepEqual(line({ method: 'oauth_token', plan: null }), ['Token set on Laptop. Only you. Legan can’t see whether it costs money per use.'])
  assert.deepEqual(line({ plan: null }), ['t•••@k•••.com on Laptop. Only you. Included in your plan.'])
  const [custom] = rows([held('a', { method: 'oauth_token', plan: null, address: { host: 'models.example.com', custom: true } })])
  assert.deepEqual(custom!.slice(0, 3), ['Custom address models.example.com', 'Connected', 'Claude Code on Laptop. Only you.'])
  assert.match(custom![3]!, /can’t see a plan behind it\.$/)
})

test('an account on a Windows computer is not shown as able to work there', () => {
  const PC: Computer = { ...DESKTOP, name: 'Office PC', os: 'Windows 11' }
  const there = held('b', { machine: 'desktop' })
  assert.deepEqual(rows([there], [PC])[0]!.slice(1), ['Takes no work yet', 't•••@k•••.com on Office PC. Only you. Included in your Max plan.'])
  assert.deepEqual(rows([held('a'), there], [LAPTOP, PC])[0]!.slice(1), ['Connected', 't•••@k•••.com on Laptop. Only you. Included in your Max plan.', 'Takes no work yet on Office PC.'])
})

test('two different accounts with equal masks are two rows, and each Connect names its own', () => {
  const both = sourcesOf([LAPTOP, DESKTOP], [held('a', { state: 'changed' }), held('b', { machine: 'desktop', state: 'changed', source: 'claude/mark/two' })])
  assert.deepEqual(both.map(({ connect, connectHere }) => [connect?.account.id, connect?.computer.name, connectHere.length]), [['a', 'Laptop', 0], ['b', 'Desktop', 0]])
})

test('an address that someone else may read is named for every computer that uses it, also before a Connect', () => {
  const through = { address: { host: 'gate.example.com', custom: false } }
  const warned = 'On Desktop, this sign-in goes through an address that you or your company set. Whoever runs that address can read the requests and any key or token sent with them.'
  assert.equal(rows([held('a'), held('b', { machine: 'desktop', ...through })])[0]!.at(-1), warned)
  assert.equal(rows([held('a'), held('b', { machine: 'desktop', state: 'disconnected', ...through })])[0]!.at(-1), warned)
  assert.equal(rows([held('a', through), held('b', { machine: 'desktop', ...through })])[0]!.filter(line => line.includes('Whoever runs')).length, 1)
})

test('an offline computer reads as offline, as the server sends it', () => {
  const off: Computer = { ...DESKTOP, status: 'offline' }
  assert.equal(rows([held('b', { machine: 'desktop', state: 'unknown' })], [off])[0]![1], 'Computer is offline')
  assert.deepEqual(rows([held('a'), held('b', { machine: 'desktop', state: 'unknown' })], [LAPTOP, off])[0]!.slice(1), ['Connected', 't•••@k•••.com on Laptop. Only you. Included in your Max plan.', 'Desktop is offline.'])
  assert.equal(rows([held('a', { state: 'unknown' })])[0]![1], 'Not checked yet')
})

test('an expired key asks for a new key, and only a person’s sign-in asks to sign in', () => {
  const [key] = sourcesOf([LAPTOP], [held('a', { method: 'api_key', plan: null, label: 'API key', state: 'expired' })])
  assert.deepEqual([key!.signIn, key!.lines.at(-1)], [false, 'Replace the key or token on Laptop. Legan never asks for it here.'])
  const [person] = sourcesOf([LAPTOP], [held('a', { state: 'expired' })])
  assert.deepEqual([person!.signIn, person!.lines.length], [true, 1])
  assert.equal(keyExpired([held('a', { method: 'api_key', state: 'expired' })], LAPTOP, 'claude'), true)
  assert.equal(keyExpired([held('a', { state: 'expired' })], LAPTOP, 'claude'), false)
})

test('an account that is signed out says that its program can work without it, where it can', () => {
  const lines = (state: AgentAccount['state'], through: string | null) => accountView(computer, 'claude', { ...account, state }, through).lines.at(-1)
  for (const state of ['signed_out', 'expired'] as const) {
    assert.equal(lines(state, 'the hub on Desktop'), 'Claude Code can use the hub on Desktop, and needs no sign-in for it. To use this account again, sign in on Studio Mac.')
    assert.equal(lines(state, null), 'Sign in again on Studio Mac. Legan never asks for the password here.')
  }
})

test('a sign-in of Grok Build is named, asks to sign in again, and promises no plan', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const there = { ...computer, agents: [...computer.agents, grok] }
  const own: AgentAccount = { ...account, agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account' }
  const seen = (state: AgentAccountState) => accountView(there, 'grok', { ...own, state })
  assert.deepEqual([seen('ready').state, seen('ready').lines], ['Connected', ['grok.com account']])
  assert.deepEqual([seen('expired').help, seen('expired').lines], ['sign_in', ['grok.com account', 'Sign in again on Studio Mac. Legan never asks for the password here.']])
  assert.equal(sourcesOf([there], [own])[0]!.price, 'Legan can’t see whether it costs money per use.')
})

test('an agent whose sign-in was not checked is not said to have no account', () => {
  const agents = [...computer.agents, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null, problem: 'unchecked' }]
  const { state, tone, help, lines, byItself } = accountView({ ...computer, agents }, 'grok', null)
  assert.deepEqual([state, tone, help, lines, byItself], ['Not checked yet', 'neutral', null, [], 'Legan checks the sign-in on Studio Mac on its own.'])
  assert.equal(accountView({ ...computer, agents }, 'claude', null).byItself, null)
})

test('an account that was signed out before is not called signed out while its own agent couldn’t be checked', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const own: AgentAccount = { ...account, agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account', state: 'signed_out' }
  const seen = (one: AgentAccount, problem?: string) => { const { state, help } = accountView({ ...computer, agents: [...computer.agents, { ...grok, ...(problem && { problem }) }] }, one.agent, one); return [state, help] }
  assert.deepEqual(seen(own, 'unchecked'), ['Not checked yet', null])
  assert.deepEqual(seen(own, 'signed_out'), ['Signed out', 'sign_in'])
  assert.deepEqual(seen({ ...account, state: 'signed_out' }, 'unchecked'), ['Signed out', 'sign_in'])
})

test('a sign-in of the person’s own that expired is not called expired while its own agent couldn’t be checked', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const own: AgentAccount = { ...account, agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account', state: 'expired' }
  const seen = (one: AgentAccount, problem?: string) => { const { state, help, lines } = accountView({ ...computer, agents: [...computer.agents, { ...grok, ...(problem && { problem }) }] }, one.agent, one); return [state, help, lines.some(line => line.startsWith('Sign in again'))] }
  assert.deepEqual(seen(own, 'unchecked'), ['Not checked yet', null, false])
  assert.deepEqual(seen(own), ['Sign-in expired', 'sign_in', true])
  assert.deepEqual(seen({ ...account, state: 'expired' }, 'unchecked'), ['Sign-in expired', 'sign_in', true])
})

test('a key or a token that expired stays expired while its agent couldn’t be checked', () => {
  const agents = computer.agents.map(agent => (agent.id === 'claude' ? { ...agent, problem: 'unchecked' } : agent))
  for (const method of ['api_key', 'oauth_token']) {
    const { state, help, lines } = accountView({ ...computer, agents }, 'claude', { ...account, agent: 'claude', method, state: 'expired' })
    assert.deepEqual([state, help, lines.at(-1)], ['Sign-in expired', null, 'Replace the key or token on Studio Mac. Legan never asks for it here.'], method)
  }
})

test('a Mac names two agents even when an older report lists Grok Build as missing', () => {
  const line = (agents: Computer['agents']) => noAccountView({ ...computer, agents }, BOTH).line
  assert.equal(line([]), 'Get Claude Code or Codex working on Studio Mac, then sign in there.')
  assert.equal(line([{ id: 'grok', name: 'Grok Build', version: '', model: null, problem: 'missing' }]), 'Get Claude Code or Codex working on Studio Mac, then sign in there.')
})

test('where no agent works, every agent the sentence names has its way to install it', () => {
  const missing = { id: 'grok', name: 'Grok Build', version: '', model: null, problem: 'missing' }
  const shown = (on: Partial<Computer>, ids = BOTH) => noAccountView({ ...computer, os: 'Ubuntu 24.04', ...on }, ids).agents.map(({ id, help }) => `${id} ${help}`)
  assert.deepEqual(shown({ agents: [missing] }), ['claude fix_agent', 'codex fix_agent', 'grok fix_agent'])
  assert.deepEqual(shown({ agents: [] }), ['claude fix_agent', 'codex fix_agent'], 'a computer that says nothing about Grok Build')
  for (const os of ['macOS 16.2', 'Darwin 24', 'Windows 11']) assert.deepEqual(shown({ os, agents: [missing] }), ['claude fix_agent', 'codex fix_agent'], os)
  assert.deepEqual(shown({ agents: [computer.agents[0]!, missing] }), ['claude sign_in', 'codex fix_agent'], 'an agent works already')
  assert.deepEqual(shown({ agents: [{ ...missing, problem: 'sandbox' }] }, [...BOTH, 'grok']), ['claude fix_agent', 'codex fix_agent', 'grok fix_agent'])
  withComputers((_, documents) => assert.equal(shown({ agents: [missing] }).includes('grok fix_agent'), documents))
})

test('a sign-in that doesn’t say which account it is can’t be used, and an API key says why', () => {
  const grok = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
  const there = { ...computer, agents: [...computer.agents, grok] }
  const own: AgentAccount = { ...account, agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account', state: 'unknown' }
  const key: AgentAccount = { ...own, method: 'api_key', label: 'API key' }
  const why = 'Legan uses Grok Build only with a grok.com account.'
  const seen = (one: AgentAccount, on: Partial<Computer> = {}) => { const { state, help, lines } = accountView({ ...there, ...on }, one.agent, one); return [state, help, lines] }
  assert.deepEqual(seen(key), ['Can’t be used', 'sign_in', ['API key', why]])
  assert.deepEqual(seen(own), ['Can’t be used', 'sign_in', ['grok.com account', 'Grok Build on Studio Mac doesn’t say which account it uses, so Legan can’t use it. Check the sign-in there.']])
  for (const state of ['changed', 'ready', 'expired', 'disconnected'] as const) assert.deepEqual(seen({ ...key, state }), seen(key), state)
  for (const state of ['changed', 'disconnected'] as const) assert.notEqual(accountView(there, 'grok', { ...key, state }).action, 'connect', state)
  assert.equal(seen({ ...own, method: 'unread', label: 'Account Legan can’t read' })[0], 'Can’t be used')
  for (const one of [key, own]) assert.equal(seen(one, { status: 'offline' })[0], 'Computer is offline')
  assert.equal(seen(own, { agents: [{ ...grok, problem: 'unchecked' }] })[0], 'Not checked yet')
  assert.equal(seen({ ...account, state: 'unknown' })[0], 'Not checked yet')
  const [source] = sourcesOf([there], [key])
  assert.deepEqual([source!.state, source!.takesWork, source!.lines.includes(why)], ['Can’t be used', false, true])
  const { state, note } = installedView(there, 'grok', key, { builds: false, buildsHere: false })
  assert.deepEqual([state, note], ['Installed', 'Version 1.0.121. Legan can’t use its sign-in. See Accounts, below.'])
})

test('an account of Claude Code or Codex that Legan can’t check says so, whatever its program reports', () => {
  for (const agent of ['claude', 'codex'] as const) for (const problem of ['missing', 'outdated', 'sandbox', 'own_folder', undefined]) {
    const agents = [{ id: agent, name: agent, version: '2.1.347', model: null, ...(problem && { problem }) }]
    const { state, tone, help } = accountView({ ...computer, agents }, agent, { ...account, agent, state: 'unknown' })
    assert.deepEqual([state, tone, help], ['Not checked yet', 'neutral', null], `${agent} ${problem}`)
  }
  const [grok, old] = [{ id: 'grok', name: 'Grok Build', version: '1.0.99', model: null }, { problem: 'outdated' }]
  assert.equal(accountView({ ...computer, agents: [{ ...grok, ...old }] }, 'grok', { ...account, agent: 'grok', method: 'grok.com', state: 'unknown' }).state, 'Needs an update')
})

test('the computer explains when Grok Build needs a personal sign-in', () => {
  const there = { ...computer, agents: [...computer.agents, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }
  const own: AgentAccount = { ...account, agent: 'grok', method: 'grok.com', state: 'unknown' }
  const why = (one: AgentAccount) => accountView(there, one.agent, one).why
  const unnamed = 'Grok Build on Studio Mac doesn’t say which account it uses, so Legan can’t use it. Check the sign-in there.'
  assert.equal(why(own), unnamed)
  assert.equal(why(Object.assign({}, own, { whose: 'other' })), unnamed)
  for (const agent of BOTH) assert.equal(why({ ...own, agent, whose: 'team' }), null)
  for (const whose of ['team', 'organization'] as const) assert.equal(why({ ...own, whose }), 'Grok Build on this computer is signed in as a team or an organization. Legan doesn’t support that yet. Sign in with your own account, or choose another agent.')
  assert.equal(why({ ...own, whose: 'unclear' }), 'Legan can’t tell if Grok Build on this computer is signed in with your own account, or as a team or an organization. Sign in again with your own account, or choose another agent.')
})

test('one Grok Build sign-in on two computers names both in the account list', () => {
  const agents = [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }]
  const computers = [LAPTOP, DESKTOP].map(one => ({ ...one, agents }))
  const line = (whose: NonNullable<AgentAccount['whose']>) => {
    const accounts = computers.map(({ id }) => held(id, { machine: id, agent: 'grok', method: 'grok.com', label: 'grok.com account', source: 'grok/mark/one', state: 'unknown', whose }))
    return sourcesOf(computers, accounts)[0]?.lines[1]
  }
  for (const whose of ['team', 'organization'] as const) assert.equal(line(whose), 'Grok Build on Laptop and Desktop is signed in as a team or an organization. Legan doesn’t support that yet. Sign in there with your own account, or choose another agent.')
  assert.equal(line('unclear'), 'Legan can’t tell if Grok Build on Laptop and Desktop is signed in with your own account, or as a team or an organization. Sign in there again with your own account, or choose another agent.')
})

test('account setup names only the agents for the computer being fixed', () => {
  withComputers((list, enabled) => {
    const line = (here: Computer) => noAccountView(here, BOTH).line
    assert.deepEqual(list.map(line), list.map(here => {
      const names = !enabled ? 'an agent' : here.id === 'desk' ? 'Claude Code, Codex or Grok Build' : 'Claude Code or Codex'
      return `Get ${names} working on ${here.name}, then sign in there.`
    }))
    assert.equal(line({ ...computer, agents: [] }), 'Get Claude Code or Codex working on Studio Mac, then sign in there.')
  })
})
