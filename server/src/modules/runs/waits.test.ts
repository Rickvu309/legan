import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { AgentId, WorkKind } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { newId } from '../../platform/index.ts'
import type { WaitsFor } from './rule.ts'
import { waitingFor } from './store.ts'
import reasons from './testing/waitingReasons.json' with { type: 'json' }
import { COMPUTERS_PAGES, computersPage, onlyWith, saysWaiting } from './waits.ts'

const asked = { kind: 'message' as WorkKind, agent: 'codex' as const, source: 'codex/mark/1', computers: [{ state: 'ready' as const }] }
const NAMED: WaitsFor['state'][] = ['offline', 'paused', 'agent_missing', 'agent_not_ready', 'agent_outdated', 'runner_outdated', 'windows', 'signed_out', 'expired', 'changed', 'disconnected', 'hub_off', 'hub_limit', 'source_removed', 'source_off', 'key_refused', 'no_repository', 'not_shared']

test('every wait on a computer names the computer and ends with what makes the work begin', () => {
  for (const state of NAMED) {
    const { text } = saysWaiting({ state, computer: 'Desk' }, asked)
    assert.match(text, /“Desk”/, state)
    assert.match(text, state === 'changed' ? /waits for the one it was sent to/ : /the work begins\.$/, state)
    assert.doesNotMatch(saysWaiting({ state, computer: null }, asked).text, /null|undefined|“”/, state)
  }
  assert.equal(new Set(NAMED.map(state => saysWaiting({ state, computer: 'Desk' }, asked).text)).size, NAMED.length)
})

test('an offline computer is started again where it is, and never sent to a command that connects it as a new one', () => {
  for (const kind of ['message', 'build'] as const) {
    const one = saysWaiting({ state: 'offline', computer: 'Desk' }, { ...asked, kind }).text
    const all = saysWaiting({ state: 'no_place', computer: null }, { ...asked, kind, source: null, computers: [{ state: 'offline' }] }).text
    assert.equal(one, '“Desk” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.')
    assert.equal(all, 'None of your computers is online. Wake one up. If one is on already, start Legan again there, and the work begins.')
  }
})

const saysOlder = (needsCommand?: true) => saysWaiting({ state: 'runner_outdated', computer: 'Desk', ...(needsCommand && { needsCommand }) }, asked)

test('work that waits for a newer Legan never says that it begins by itself when the update needs a command', () => {
  assert.deepEqual(saysOlder(), { cause: 'chosen_not_ready', text: 'Legan on “Desk” is too old. It updates itself when it is idle, and the work begins.' })
  assert.deepEqual(saysOlder(true), { cause: 'chosen_not_ready', text: 'Legan on “Desk” is too old. The computer’s page in Legan shows the command for the update. Run it on that computer, and the work begins.' })
})

test('with more than one account and nothing that names one, a build asks on the work order and other work asks for a default computer', () => {
  const choose = { state: 'choose', computer: null } as const
  assert.deepEqual(saysWaiting(choose, { ...asked, kind: 'build', source: null }), { cause: 'sign_in', text: 'You have more than one Codex account. Choose the one for this build on the work order, then build again.' })
  assert.deepEqual(saysWaiting(choose, { ...asked, source: null }), { cause: 'sign_in', text: 'You have more than one Codex account. Choose your default computer in Router, and the work begins.' })
})

const saysUnnamed = (unnamed: NonNullable<WaitsFor['unnamed']>, unchecked?: true) => saysWaiting({ state: 'agent_not_ready', computer: 'Desk', unnamed, ...(unchecked && { unchecked }) }, { ...asked, agent: 'grok' })

test('an account that didn’t say its name waits for the check while its agent is still being checked, and an answer that is known stays', () => {
  assert.deepEqual(saysUnnamed('account', true), { cause: 'chosen_not_ready', text: 'Grok Build on “Desk” isn’t ready yet. Legan is still checking it there, and then the work begins.' })
  assert.match(saysUnnamed('account').text, /^Grok Build on “Desk” doesn’t say which account it uses/)
  for (const known of ['key', 'team', 'organization', 'unclear'] as const) assert.deepEqual(saysUnnamed(known, true), saysUnnamed(known), known)
})

const gone = (page: string) => `The Codex account this work was sent to isn’t on any of your computers now. Sign in to it and connect it in ${page}, or`

test('with no place, the wait says whether a computer, the picked account or a program is missing', () => {
  const wait = { state: 'no_place', computer: null } as const
  assert.equal(saysWaiting(wait, { ...asked, computers: [] }).cause, 'no_computer')
  assert.deepEqual(saysWaiting(wait, asked), { cause: 'source_gone', text: `${gone('Router')} send this to another account.` })
  assert.deepEqual(saysWaiting(wait, { ...asked, kind: 'build' }), { cause: 'source_gone', text: `${gone('Settings, Computers')} choose another account, then build again.` })
  const address = { ...wait, name: 'My gateway' }
  const theirs = { ...asked, source: `${newId('asrc', 0)}/1` }
  const missing = '“My gateway” isn’t on a computer that can do this work now.'
  assert.equal(saysWaiting(address, theirs).text, `${missing} Add it there again, or send this to another account.`)
  assert.equal(saysWaiting(address, { ...theirs, kind: 'build' }).text, `${missing} Choose another AI, then build again.`)
  assert.equal(saysWaiting(wait, { ...asked, source: null }).cause, 'agent_not_ready')
  assert.equal(saysWaiting(wait, { ...asked, source: null, computers: [{ state: 'offline' }] }).cause, 'all_offline')
  assert.equal(saysWaiting(wait, { ...asked, source: null, computers: [{ state: 'offline' }, { state: 'paused' }] }).cause, 'all_paused')
  for (const kind of ['thread', 'factory_chat'] as const) assert.match(saysWaiting(wait, { ...asked, kind, agent: 'claude', source: null }).text, /^This works with Claude Code only/)
})

test('a refusal of work for one agent names it, and of work for several says to choose one of them', () => {
  assert.equal(onlyWith('Claude Code'), 'This works with Claude Code only. Choose Claude Code, then send it again.')
  assert.equal(onlyWith('Claude Code or Codex'), 'This works only with Claude Code or Codex. Choose one of them, then send it again.')
  assert.equal(onlyWith('Claude Code or Codex', 'A Factory chat'), 'A Factory chat works only with Claude Code or Codex. Choose one of them, then send it again.')
})

test('work that several agents can do names only the one it was sent to, and work of one agent says that it takes no other', t => {
  const wait = { state: 'no_place', computer: null } as const
  const sent = (kind: WorkKind, agent: AgentId) => saysWaiting(wait, { ...asked, kind, agent, source: null }).text
  assert.equal(sent('factory_chat', 'claude'), 'This works with Claude Code only, and none of your computers has it ready. Install it on one and sign in, and the work begins.')
  const { factoryChat } = AGENTS.codex.can
  t.after(() => Object.assign(AGENTS.codex.can, { factoryChat }))
  Object.assign(AGENTS.codex.can, { factoryChat: true })
  assert.equal(sent('factory_chat', 'codex'), 'This was sent to Codex, and none of your computers has it ready. Install it on one and sign in, and the work begins.')
  assert.equal(sent('thread', 'claude'), 'This works with Claude Code only, and none of your computers has it ready. Install it on one and sign in, and the work begins.')
})

const HUB = 'claude/hub/hub-1'

const everyWait = (kind: WorkKind): string[] => [
  ...[...NAMED, 'choose' as const].map(state => saysWaiting({ state, computer: 'Desk' }, { ...asked, kind }).text),
  ...[[], [{ state: 'offline' as const }], [{ state: 'paused' as const }]].map(computers => saysWaiting({ state: 'no_place', computer: null }, { ...asked, kind, source: null, computers }).text),
  saysWaiting({ state: 'no_place', computer: null }, { ...asked, kind }).text,
  saysWaiting({ state: 'offline', computer: 'Desk', hub: 'Studio' }, { ...asked, kind }).text,
  ...(['claude', 'codex'] as const).map(agent => saysWaiting({ state: 'no_place', computer: null }, { ...asked, kind, agent, source: HUB }).text),
  ...(['company_settings', 'only_by_choice'] as const).map(state => saysWaiting({ state, computer: 'Desk', name: 'My gateway', costs: true }, { ...asked, kind }).text),
  ...[false, true].map(hubOff => saysWaiting({ state: 'only_by_choice', computer: 'Desk', name: 'the hub on Studio', asks: true, ...(hubOff && { hubOff }) }, { ...asked, kind }).text),
  saysWaiting({ state: 'no_place', computer: null, name: 'My gateway' }, { ...asked, kind, source: `${newId('asrc', 0)}/1` }).text,
  ...[false, true].map(unsent => saysWaiting({ state: 'windows', computer: 'Desk' }, { ...asked, kind, picked: true, unsent }).text),
  ...[false, true].map(unsent => saysWaiting({ state: 'windows', computer: 'Desk', name: 'My gateway' }, { ...asked, kind, source: `${newId('asrc', 0)}/1`, unsent }).text),
]

test('work of the Task app and the chats is sent to Router, never to Settings, Computers', () => {
  for (const kind of ['chat', 'document', 'message', 'thread'] as const) {
    const texts = everyWait(kind)
    assert.equal(texts.filter(text => text.includes('Router')).length, 11, kind)
    assert.doesNotMatch(texts.join('\n'), /Settings/, kind)
  }
})

test('work of the Factory is sent to its own Settings, Computers, never to Router', () => {
  for (const kind of ['factory_chat', 'build', 'test', 'delivery', 'checks'] as const) {
    const texts = everyWait(kind)
    assert.ok(texts.filter(text => text.includes('Settings, Computers')).length >= 7, kind)
    assert.doesNotMatch(texts.join('\n'), /Router/, kind)
  }
})

const STATES = {
  ready: true, offline: true, paused: true, agent_missing: true, agent_not_ready: true, agent_outdated: true, runner_outdated: true, windows: true, signed_out: true, expired: true, changed: true, disconnected: true,
  hub_off: true, hub_limit: true, source_removed: true, sources_off: true, source_off: true, key_refused: true, company_settings: true, no_repository: true, not_shared: true, choose: true, only_by_choice: true, no_place: true, rests: true, not_in_order: true, no_model: true,
  personal_plan: true,
} satisfies Record<WaitsFor['state'], true>

const NOT_IN_ORDER = [['Desk', 'My gateway'], ['Desk', undefined], [null, undefined]] as const

const everyReason = (kind: WorkKind): string[] => {
  const said = (Object.keys(STATES) as WaitsFor['state'][]).map(state => saysWaiting({ state, computer: 'Desk', name: 'My gateway', ...(state === 'no_model' && { model: 'GPT-6 Luna' }) }, { ...asked, kind }).text)
  for (const several of [undefined, true as const]) said.push(saysWaiting({ state: 'rests', computer: null, model: 'GPT-6 Luna', ...(several && { several }) }, { ...asked, kind }).text)
  said.push(saysWaiting({ state: 'runner_outdated', computer: 'Desk', needsCommand: true }, { ...asked, kind }).text)
  for (const computer of [null, 'Desk']) said.push(saysWaiting({ state: 'not_in_order', computer }, { ...asked, kind }).text)
  said.push(saysWaiting({ state: 'not_in_order', computer: 'Desk', hub: 'the hub on Studio' }, { ...asked, kind }).text)
  for (const [computer, name] of NOT_IN_ORDER) said.push(saysWaiting({ state: 'not_in_order', computer, ...(name && { name }) }, { ...asked, kind, refused: true }).text)
  type Computers = Parameters<typeof waitingFor>[0]
  type SignIns = Parameters<typeof waitingFor>[1]
  const desk = { id: 'desk', name: 'Desk', status: 'online', pausedAt: null, agents: [{ id: 'codex' }] }
  const wait = (computers: object[], refusal: string | null = null, chosen: string | null = null) =>
    waitingFor(computers as unknown as Computers, [{ machine: 'desk', agent: 'codex', refusal }] as unknown as SignIns, 'codex', computersPage(kind), chosen as Parameters<typeof waitingFor>[4])?.text ?? ''
  const offline = { ...desk, status: 'offline' }
  const paused = { ...desk, pausedAt: '2026-12-25T10:00:00.000Z' }
  const stored = [
    wait([]), wait([offline]), wait([paused]), wait([{ ...desk, agents: [] }]), wait([{ ...desk, agents: [{ id: 'codex', problem: 'outdated', version: '0.1.0' }] }]),
    wait([offline], null, 'desk'), wait([paused], null, 'desk'), wait([{ ...desk, agents: [] }], null, 'desk'), wait([], null, 'desk'),
    ...['account_signed_out', 'account_expired', 'account_changed', 'account_disconnected'].map(refusal => wait([desk], refusal, 'desk')),
  ]
  assert.ok(stored.every(Boolean))
  return [...new Set([...everyWait(kind), ...said, ...stored])]
}

test('the reasons that the Router page’s test reads are the ones the server writes', () => {
  const factory = everyReason('factory_chat')
  const task = everyReason('thread')
  assert.equal(factory.length, task.length)
  assert.ok(!task.some(text => text.includes(COMPUTERS_PAGES.factory)))
  const written = { factoryAndTask: factory.map((text, i) => [text, task[i]]), builds: everyReason('build').filter(text => !factory.includes(text)) }
  assert.deepEqual(written, reasons, 'write the new reasons into testing/waitingReasons.json')
})

test('a build or a test that could use only a hub with an open question says what to choose, and never sends anybody to a question or says that it begins', () => {
  for (const [kind, end] of [['build', 'then build again'], ['test', 'then run the agent again']] as const) for (const refused of [false, true]) {
    const says = (waits: Parameters<typeof saysWaiting>[0]) => saysWaiting(waits, { ...asked, kind, refused }).text
    const texts = [says({ state: 'only_by_choice', computer: 'Desk', name: 'the hub on Studio', asks: true }), says({ state: 'not_in_order', computer: 'Desk', hub: 'the hub on Studio' })]
    assert.match(texts[0]!, new RegExp(`Choose “the hub on Studio” or another account, ${end}\\.$`))
    assert.match(texts[1]!, new RegExp(`To start it, choose an account, ${end}\\.$`))
    for (const text of texts) assert.doesNotMatch(text, /[Aa]nswer the question|the work begins/)
  }
})

test('a test that an agent can’t start for lack of a yes says to run the agent again: nothing waits, and there is no build to stop', () => {
  for (const [computer, name] of NOT_IN_ORDER) {
    const { text } = saysWaiting({ state: 'not_in_order', computer, ...(name && { name }) }, { ...asked, kind: 'test' })
    assert.match(text, /, then run the agent again\.$/)
    assert.doesNotMatch(text, /build|the work begins/)
  }
})

test('a build that is refused for lack of a yes says to build again, and only one that waits says that it begins or can be stopped', () => {
  for (const [computer, name] of NOT_IN_ORDER) {
    const said = (refused: boolean) => saysWaiting({ state: 'not_in_order', computer, ...(name && { name }) }, { ...asked, kind: 'build', refused }).text
    assert.match(said(true), / or choose an account, then build again\.$/)
    assert.doesNotMatch(said(true), /stop this build|the work begins/)
    assert.match(said(false), /, and the work begins, or /)
  }
})

test('no other file of runs writes the name of the Factory’s page by hand', () => {
  const named = readdirSync(import.meta.dirname).filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts') && readFileSync(join(import.meta.dirname, file), 'utf8').includes(COMPUTERS_PAGES.factory))
  assert.deepEqual(named, ['waits.ts'])
  assert.equal(readFileSync(join(import.meta.dirname, 'waits.ts'), 'utf8').split(COMPUTERS_PAGES.factory).length, 2)
})
