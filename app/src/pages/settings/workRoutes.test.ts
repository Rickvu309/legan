import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { AgentAccount, Computer, SourceSetting } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { settingOf, withRoute } from './savedRoutes.ts'
import { WORK_ROWS, accountOf, choosable, defaultChoices, lineOf, optionsFor, routeOf, valueOf } from './workRoutes.ts'

const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.2.42', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const DESKTOP: Computer = { ...LAPTOP, id: 'desktop', name: 'Desktop' }
const claude: AgentAccount = {
  id: 'one', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: '2026-12-24T10:00:00.000Z', expiresAt: null,
}
const codex: AgentAccount = { ...claude, id: 'two', agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'd•••@s•••.com', source: 'codex/mark/one' }
const row = (kind: string) => WORK_ROWS.find(one => one.kind === kind)!
const [CHAT, DRAFTING, BUILD] = [row('chat'), row('factory_chat'), row('build')]
const to = (account: AgentAccount): SourceSetting => ({ agent: account.agent, source: account.source!, model: null })
const line = (account: AgentAccount, on: Partial<Computer> = {}, at = CHAT) => lineOf(at, to(claude), choosable([{ ...LAPTOP, ...on }], [account]))

test('both programs on one computer are two accounts, and one account on two computers is one', () => {
  assert.deepEqual(choosable([LAPTOP], [claude, codex]).map(one => one.source), ['claude/mark/one', 'codex/mark/one'])
  assert.deepEqual(choosable([LAPTOP, DESKTOP], [claude, { ...claude, id: 'three', machine: 'desktop' }]).map(one => one.held.length), [2])
})

test('an account without a mark from the server, or only on Windows, is not offered', () => {
  const { source: _, ...unmarked } = claude
  assert.deepEqual(choosable([LAPTOP], [unmarked]), [])
  assert.deepEqual(choosable([{ ...LAPTOP, os: 'Windows 11' }], [claude]), [])
  assert.equal(choosable([{ ...LAPTOP, os: 'Windows 11' }, DESKTOP], [claude, { ...claude, id: 'three', machine: 'desktop' }]).length, 1)
})

test('the default names its program, and drafting offers only Claude Code', () => {
  const accounts = choosable([LAPTOP], [claude, codex])
  assert.deepEqual(optionsFor(CHAT, null, accounts, 'codex').map(one => one.label), ['Default (Codex)', 'Claude Code, t•••@k•••.com', 'Codex, d•••@s•••.com'])
  assert.deepEqual(optionsFor(DRAFTING, null, accounts, 'codex').map(one => one.label), ['Default (Claude Code)', 'Claude Code, t•••@k•••.com'])
  assert.equal(routeOf(DRAFTING, { factory_chat: to(codex) }), null)
})

test('the conversation has its row after mail and Telegram, only while the server says that it is on', () => {
  const settings = {} as AppState['settings']
  const kinds = (conversation?: boolean) => WORK_ROWS.filter(one => one.shown?.({ settings, ...(conversation !== undefined && { conversation }) }) ?? true).map(one => one.kind)
  assert.deepEqual(kinds(true).slice(2, 4), ['message', 'thread'])
  assert.deepEqual([kinds(false).includes('thread'), kinds().includes('thread')], [false, false])
  assert.deepEqual(optionsFor(row('thread'), null, choosable([LAPTOP], [claude, codex]), 'codex').map(one => one.label), ['Default (Claude Code)', 'Claude Code, t•••@k•••.com'])
})

test('two accounts that look alike are told apart by their computer', () => {
  const accounts = choosable([LAPTOP, DESKTOP], [claude, { ...claude, id: 'three', machine: 'desktop', source: 'claude/mark/two' }])
  assert.deepEqual(optionsFor(CHAT, null, accounts, 'claude').slice(1).map(one => one.label), ['Claude Code, t•••@k•••.com on Laptop', 'Claude Code, t•••@k•••.com on Desktop'])
})

test('an account that is off or asks shows its state and can’t be picked, and one that is only away can', () => {
  const option = (changes: Partial<AgentAccount>, on: Partial<Computer> = {}, route: SourceSetting | null = null) => {
    const { description, disabled } = optionsFor(CHAT, route, choosable([{ ...LAPTOP, ...on }], [{ ...claude, ...changes }]), 'claude')[1]!
    return [description, disabled]
  }
  assert.deepEqual(option({}), [undefined, false])
  assert.deepEqual(option({ state: 'disconnected' }), ['Disconnected', true])
  assert.deepEqual(option({ state: 'changed' }), ['Different sign-in', true])
  assert.deepEqual(option({ state: 'changed' }, {}, to(claude)), ['Different sign-in', false])
  assert.deepEqual(option({ state: 'unknown' }, { status: 'offline' }), ['Computer is offline', false])
  assert.deepEqual(option({}, { pausedAt: '2026-12-24T09:00:00.000Z' }), ['Its computer is paused', false])
  assert.deepEqual(option({ method: 'api_key', label: 'API key', plan: null }), ['Charged per use', false])
})

test('a chosen account that can’t work says what happens to the work', () => {
  assert.equal(line(claude), null)
  assert.equal(line({ ...claude, state: 'signed_out' }), 'Signed out. New work waits for this account.')
  assert.equal(line({ ...claude, state: 'expired' }), 'Sign-in expired. New work may wait for this account.')
  assert.equal(line({ ...claude, state: 'unknown' }, { status: 'offline' }), 'Computer is offline. New work waits for this account.')
  assert.equal(line(claude, { pausedAt: '2026-12-24T09:00:00.000Z' }), 'Its computer is paused. New work waits for this account.')
  assert.equal(line({ ...claude, state: 'signed_out' }, {}, BUILD), 'Signed out. Builds can’t start with this account.')
  assert.equal(line({ ...claude, method: 'api_key', label: 'API key', plan: null }), 'Your provider charges per use.')
})

test('a chosen account that is gone stays shown and asks for another', () => {
  const accounts = choosable([LAPTOP], [codex])
  assert.equal(accountOf(to(claude), accounts), null)
  assert.equal(lineOf(CHAT, to(claude), accounts), 'This account is no longer on your computers. New work waits until you choose another.')
  assert.equal(lineOf(BUILD, to(claude), accounts), 'This account is no longer on your computers. Builds can’t start until you choose another.')
  assert.deepEqual(optionsFor(CHAT, to(claude), accounts, 'claude').at(-1), { value: valueOf(to(claude)), label: 'Account not found', disabled: true })
})

test('a Windows computer that is the default can be changed, and is not offered otherwise', () => {
  const windows: Computer = { ...LAPTOP, id: 'front', name: 'Front desk', os: 'Windows 11' }
  const ids = (machine: string | undefined, list: Computer[]) => {
    const found = defaultChoices({ ...(machine && { machine }) }, list)
    return found && [found.chosen, ...found.computers.map(one => one.id)]
  }
  assert.deepEqual(ids('front', [windows, LAPTOP]), ['front', 'front', 'laptop'])
  assert.deepEqual(ids('laptop', [windows, LAPTOP, DESKTOP]), ['laptop', 'laptop', 'desktop'])
  assert.equal(ids('laptop', [windows, LAPTOP]), null)
  assert.equal(ids(undefined, [windows, LAPTOP]), null)
  assert.equal(ids(undefined, [LAPTOP]), null)
})

test('one account that works on any of its computers works', () => {
  const both = choosable([{ ...LAPTOP, status: 'offline' }, DESKTOP], [{ ...claude, state: 'unknown' }, { ...claude, id: 'three', machine: 'desktop' }])
  assert.equal(lineOf(CHAT, settingOf(both[0]!, null), both), null)
})

test('what the page saves is the record the server’s own test reads', () => {
  const recorded = JSON.parse(readFileSync(new URL('../../../../server/src/modules/runs/testing/saved-routes.json', import.meta.url), 'utf8')) as unknown
  const mine = { agent: 'codex', source: 'codex/mark/one' } as const
  const chat = withRoute(undefined, 'chat', settingOf(mine, 'gpt-6.3-astra'))
  const message = withRoute(chat, 'message', settingOf(mine, 'default'))
  const all = withRoute(message, 'factory_chat', settingOf({ agent: 'claude', source: 'agac_1/3' }, 'sonnet'))
  assert.deepEqual(all, recorded)
  assert.deepEqual(withRoute(all, 'chat', null), { message: all.message, factory_chat: all.factory_chat })
  assert.equal(settingOf(mine, undefined).model, null)
})
