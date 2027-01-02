import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderAccount, OrderEntry } from '../../../../shared/index.ts'
import { heldAt, needsYes, nextFor, notIn, pickOf, rowsOf, waitsForYes, withAccount, withMoved, without } from './order.ts'
import { allRestLine, atLimitLine, costLine, goesInOrder, goesOnLine, staysLine, kindLine, movedLine, namesOf, noteOf, skippedLine, stateLine, waitsLine, yesTo } from './orderWords.ts'

const NOW = new Date(2027, 0, 5, 12, 0)
const at = (hour: number, day = 5) => new Date(2027, 0, day, hour, 0).toISOString()
const PAID = { at: '2027-01-01T00:00:00.000Z' }
const one = (source: string, more: Partial<OrderAccount> = {}): OrderAccount => ({ source, agent: 'claude', label: source, computers: ['Desktop'], state: 'ready', costs: false, restsUntil: null, ...more })
const HOME = one('home', { label: 'Claude' })
const WORK = one('work', { label: 'Claude (work)' })
const KEY = one('claude/hub/desktop', { account: 'deepseek', label: 'DeepSeek', costs: true, rev: 2 })
const ALL = [HOME, WORK, KEY, one('codex', { agent: 'codex' })]
const PAID_KEY: OrderEntry = { source: KEY.source, account: 'deepseek', paid: { ...PAID, rev: 2 } }
const LIST: OrderEntry[] = [{ source: 'home' }, { source: 'work' }, PAID_KEY]
const NAMES = namesOf(ALL)

test('an account moves to a place in the order, stays inside its ends, and leaves the order', () => {
  const sources = (list: readonly OrderEntry[]) => list.map(({ source }) => source)
  assert.deepEqual(sources(withMoved(LIST, 'home', 1)), ['work', 'home', KEY.source])
  assert.deepEqual(sources(withMoved(LIST, 'home', -1)), sources(LIST))
  assert.deepEqual(sources(withMoved(LIST, 'work', 9)), ['home', KEY.source, 'work'])
  assert.deepEqual(withMoved(LIST, 'gone', 0), LIST)
  assert.deepEqual(sources(without(LIST, `${KEY.source} deepseek`)), ['home', 'work'])
  assert.deepEqual(notIn(LIST.slice(0, 1), 'claude', ALL), [WORK, KEY])
})

test('a yes to the cost is written only for the account it was given for, with the key as it is now', () => {
  assert.deepEqual(withAccount([{ source: 'home' }], WORK, NOW), [{ source: 'home' }, { source: 'work' }])
  const other = { source: 'asrc_1', paid: { ...PAID, rev: 1 } }
  const old = { ...PAID_KEY, paid: { ...PAID, rev: 1 } }
  assert.equal(needsYes(KEY, old), true)
  const next = withAccount([old, other], KEY, NOW)
  assert.deepEqual(next, [{ source: KEY.source, account: 'deepseek', paid: { at: NOW.toISOString(), rev: 2 } }, other])
  assert.equal(needsYes(KEY, next[0]!), false)
  assert.equal(needsYes(KEY, null), true)
  assert.equal(needsYes(HOME, null), false)
})

test('the next account is the first one that doesn’t rest and has its yes', () => {
  assert.equal(nextFor(HOME, LIST, ALL, NOW), WORK)
  const resting = [HOME, { ...WORK, restsUntil: at(16) }, KEY]
  assert.equal(nextFor(HOME, LIST, resting, NOW), KEY)
  assert.equal(nextFor(HOME, LIST, resting, new Date(at(17)))?.source, 'work')
  assert.equal(nextFor(HOME, [LIST[0]!, LIST[1]!, { ...PAID_KEY, paid: PAID }], resting, NOW), null)
  assert.equal(nextFor(HOME, LIST, [HOME], NOW), null)
})

test('a wait asks for the order only when a yes or a place in it lets the work begin', () => {
  const none = { claude: [{ source: 'home' }] }
  assert.equal(waitsForYes({ cause: 'agent_not_ready', agent: 'claude', source: null }, none, ALL), true)
  assert.equal(waitsForYes({ cause: 'agent_not_ready', agent: 'claude', source: null }, { claude: LIST }, ALL), false)
  assert.equal(waitsForYes({ cause: 'agent_not_ready', agent: 'claude', source: null }, {}, ALL), false)
  assert.equal(waitsForYes({ cause: 'agent_not_ready', agent: 'codex', source: null }, none, ALL), false)
  assert.equal(waitsForYes({ cause: 'source_gone', agent: 'claude', source: KEY.source }, {}, ALL), true)
  assert.equal(waitsForYes({ cause: 'source_gone', agent: 'claude', source: KEY.source }, { claude: LIST }, ALL), false)
  assert.equal(waitsForYes({ cause: 'source_gone', agent: 'claude', source: 'removed' }, none, ALL), false)
  assert.equal(waitsForYes({ cause: 'sign_in', agent: 'claude', source: null }, none, ALL), false)
})

test('a job that waits for a yes can use the account it is at: the one of its hub by its name, and the hub when its name says no more', () => {
  const none = { claude: [{ source: 'home' }] }
  const twin = { ...KEY, account: 'router', label: 'OpenRouter' }
  const at = (label: string | null, accounts = ALL, order: Parameters<typeof heldAt>[1] = none, source: string | null = KEY.source) => heldAt({ agent: 'claude', source, label }, order, accounts)
  assert.equal(at('DeepSeek'), KEY)
  assert.equal(at('OpenRouter', [...ALL, twin]), twin)
  assert.deepEqual(at('the hub on Desktop', [...ALL, twin]), { source: KEY.source, label: 'the hub on Desktop', costs: true, state: 'ready' })
  const away = [{ ...KEY, state: 'hub_off' as const }, { ...twin, state: 'hub_off' as const }]
  assert.equal(at('the hub on Desktop', away)?.state, 'hub_off')
  assert.equal(at('the hub on Desktop', [away[0]!, twin])?.state, 'ready')
  assert.equal(at('DeepSeek', ALL, { claude: LIST }), null)
  assert.equal(at('DeepSeek', ALL, { claude: [{ ...PAID_KEY, paid: PAID }] }), KEY)
  for (const source of [null, 'removed']) assert.equal(at('DeepSeek', ALL, none, source), null)
})

test('a row says what kind of account it is, where it is, and how long it rests', () => {
  assert.equal(kindLine(HOME, null), 'Account on Desktop')
  assert.equal(kindLine(KEY, 'Desktop'), 'Key in the hub on Desktop')
  assert.equal(kindLine(one('asrc_1', { computers: ['Desktop', 'Laptop'] }), null), 'Own address on Desktop and Laptop')
  assert.equal(kindLine(one('api', { costs: true }), null), 'Sign-in that costs money for each use on Desktop')
  assert.equal(stateLine({ ...HOME, restsUntil: at(16) }, NOW), 'Rests until 4:00 PM')
  assert.equal(stateLine({ ...HOME, restsUntil: at(9, 6) }, NOW), 'Rests until tomorrow at 9:00 AM')
  assert.equal(stateLine({ ...HOME, restsUntil: at(9) }, NOW), null)
  assert.equal(stateLine({ ...HOME, state: 'offline' }, NOW), 'Its computer is offline. Its work waits until it’s ready.')
})

test('accounts with one name are told apart by their computers, or by number', () => {
  const twins = [one('a', { label: 'Claude' }), one('b', { label: 'Claude', computers: ['Laptop'] }), one('c', { label: 'Key' }), one('d', { label: 'Key' })]
  assert.deepEqual([...namesOf(twins).values()], ['Claude on Desktop', 'Claude on Laptop', 'Key (1)', 'Key (2)'])
})

test('a key asks for its yes again after a change, and says what it does to the accounts after it', () => {
  const [row] = rowsOf([PAID_KEY], ALL)
  const note = (change: object, last = true) => noteOf({ ...row!, ...change }, { last, name: 'DeepSeek' })
  assert.equal(note({}), null)
  assert.deepEqual(note({}, false), { text: 'DeepSeek has no limit that Legan knows of, so the accounts after it are used only if it’s removed.', asks: false })
  assert.deepEqual(note({ entry: { ...PAID_KEY, paid: PAID } }), { text: 'The key was changed. Legan skips it until you say yes to the cost again.', asks: true })
  assert.deepEqual(note({ entry: { source: KEY.source } }), { text: 'You haven’t said yes to its cost. Legan skips it until you say yes to the cost.', asks: true })
  assert.equal(note({ account: null })?.asks, false)
  assert.deepEqual(yesTo('DeepSeek'), {
    title: 'Use DeepSeek when others are at their limit?',
    body: 'DeepSeek costs money for each use. Legan uses it without asking again when the accounts before it have reached their limits.',
  })
  assert.equal(costLine('the hub on Desktop'), 'The hub on Desktop costs money for each use.')
  assert.equal(movedLine('DeepSeek', 1, 3), 'DeepSeek is now 2 of 3.')
})

test('the pane of an account says where new work goes', () => {
  const line = (more: object) => atLimitLine('claude', { name: 'Claude', rests: true, costs: false, inOrder: true, skipped: null, any: true, next: null, ...more })
  assert.equal(line({ any: false, inOrder: false }), 'New work waits until Claude is back.')
  assert.equal(line({ next: { name: 'DeepSeek', state: 'ready' } }), 'New work for Claude Code goes to DeepSeek until Claude is back.')
  assert.equal(line({ inOrder: false }), 'Claude isn’t in your order, so its work waits here.')
  assert.equal(line({}), 'No other account in your order can take new work now, so it waits until the first one is back.')
  assert.equal(line({ rests: false, next: { name: 'DeepSeek', state: 'ready' } }), 'When Claude reaches its limit, new work for Claude Code goes to DeepSeek until it’s back.')
  assert.equal(line({ rests: false, any: false, inOrder: false }), 'When Claude reaches its limit, new work waits until it’s back.')
  assert.equal(line({ costs: true, inOrder: false }), 'Claude isn’t in your order, so Legan doesn’t use it when another account reaches its limit.')
})

test('work that goes on to an account that can’t work now waits there, and the page says for what', () => {
  const next = { name: 'Claude (work)', state: 'offline' as const }
  const line = (rests: boolean) => atLimitLine('claude', { name: 'Claude', rests, costs: false, inOrder: true, skipped: null, any: true, next })
  assert.equal(line(true), 'New work for Claude Code goes to Claude (work) until Claude is back. The computer of Claude (work) is offline, so work waits there until it’s on again.')
  assert.equal(line(false), 'When Claude reaches its limit, new work for Claude Code goes to Claude (work) until it’s back. The computer of Claude (work) is offline, so work waits there until it’s on again.')
  assert.equal(waitsLine('Claude', 'ready'), null)
  assert.equal(waitsLine('the hub on Desktop', 'hub_off'), 'The hub on Desktop is off, so work waits there until it’s on again.')
  assert.equal(staysLine('DeepSeek'), 'This conversation goes on at DeepSeek, also with its next messages. Your order doesn’t change.')
  assert.equal(waitsLine('Claude', 'expired'), 'Claude is signed out, so work waits there until you sign in again.')
  assert.equal(waitsLine('Claude', 'agent_missing'), 'Claude isn’t ready, so work waits there until it is.')
})

test('a key that Legan skips now is never said to be used', () => {
  const rows = rowsOf([...LIST.filter(({ source }) => source !== KEY.source), { ...PAID_KEY, paid: PAID }], ALL)
  assert.equal(goesInOrder(rows, namesOf(ALL)), 'Claude, then Claude (work). Legan skips DeepSeek until you say yes to the cost.')
  assert.equal(goesInOrder(rowsOf([PAID_KEY], ALL), namesOf(ALL)), 'DeepSeek.')
  assert.equal(goesInOrder([], namesOf(ALL)), null)
  const skipped = 'The key was changed. Legan skips it until you say yes to the cost again.'
  assert.equal(atLimitLine('claude', { name: 'DeepSeek', rests: false, costs: true, inOrder: true, skipped, any: true, next: null }), skipped)
})

test('a pick has the mark of a click only when the click named that account exactly', () => {
  const shown = { source: 'hub', account: 'deepseek' }
  assert.deepEqual(pickOf(shown, { ...shown }), { ...shown, pickedAccount: true })
  for (const other of [null, { source: 'hub' }, { source: 'hub', account: 'router' }, { source: 'home', account: 'deepseek' }]) assert.deepEqual(pickOf(shown, other), shown)
})

test('a job is not sent to the order when the order can’t help it', () => {
  const at = (cause: string, state: OrderAccount['state'], order: Parameters<typeof waitsForYes>[1]) => waitsForYes({ cause, agent: 'claude', source: KEY.source }, order, [HOME, { ...KEY, state }])
  assert.deepEqual([at('source_gone', 'source_off', {}), at('source_gone', 'source_removed', {}), at('source_gone', 'ready', {})], [false, false, true])
  const order = { claude: [{ source: 'home' }] }
  assert.deepEqual([at('agent_not_ready', 'agent_missing', order), at('agent_not_ready', 'ready', order), at('agent_not_ready', 'offline', order)], [false, true, true])
})

test('a job says which accounts were skipped, until when, and which one was next', () => {
  const skipped = [{ source: 'home', until: at(16) }, { source: 'work', until: at(18) }]
  assert.equal(skippedLine({ skipped: skipped.slice(0, 1) }, 'DeepSeek', NAMES, NOW), 'Claude rests until 4:00 PM, and DeepSeek is next in your order.')
  assert.equal(skippedLine({ skipped }, 'DeepSeek', NAMES, NOW), 'Claude rests until 4:00 PM and Claude (work) until 6:00 PM, and DeepSeek is next in your order.')
  assert.equal(skippedLine({ skipped: skipped.slice(0, 1) }, 'DeepSeek', NAMES, new Date(at(17))), 'Claude had reached its limit until 4:00 PM, and DeepSeek was next in your order.')
  assert.equal(skippedLine({ skipped: [{ source: 'gone', until: at(16) }] }, 'DeepSeek', NAMES, NOW), 'An account that you removed rests until 4:00 PM, and DeepSeek is next in your order.')
  assert.equal(skippedLine({ skipped: [] }, 'DeepSeek', NAMES, NOW), null)
  assert.equal(allRestLine('Claude Code', at(16), NOW), 'Every account in your order for Claude Code has reached its limit. The work begins when the first one is back, at 4:00 PM.')
  assert.match(allRestLine('Codex', at(16), NOW, 'GPT-6 Luna'), /^No other account in your order has GPT-6 Luna\. The work begins when this account is back from its limit, .+\. Edit the message to choose another model\.$/)
  assert.match(allRestLine('Codex', at(16), NOW, 'GPT-6 Luna', { several: true }), /^Every account in your order with GPT-6 Luna has reached its limit\. The work begins when the first one is back, .+\. Edit the message to choose another model\.$/)
  for (const several of [false, true]) assert.match(allRestLine('Codex', at(16), NOW, 'GPT-6 Luna', { several, unpaid: 'API key' }), new RegExp(`^“API key” in your order has GPT-6 Luna, but you haven’t said yes to its cost\\. The work begins when you say yes to it, or when ${several ? 'the first account with this model' : 'this account'} is back from its limit, .+\\. Edit the message to choose another model\\.$`))
  assert.match(allRestLine('Codex', at(16), NOW, 'GPT-6 Luna', { others: true }), /^This account has reached its limit\. The work begins when it is back, .+\. Edit the message to choose another model\.$/)
  assert.match(allRestLine('Codex', at(16), NOW, 'GPT-6 Luna', { several: true, others: true }), /^These accounts have reached their limits\. The work begins when the first one is back, .+\. Edit the message to choose another model\.$/)
  assert.equal(allRestLine('Claude Code', at(9, 9), NOW), 'Every account in your order for Claude Code has reached its limit. The work begins when the first one is back, on Jan 9 at 9:00 AM.')
  assert.equal(goesOnLine('claude', 'DeepSeek'), 'This conversation goes on at DeepSeek. The text of your messages and Legan’s answers went along. What Claude Code had read and done in between did not.')
})
