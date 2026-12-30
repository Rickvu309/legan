import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import type { AiKind, HeldAccount, MachineRepository, SourceRoutes } from '../../../../shared/index.ts'
import { WORK_ROWS } from '../../lib/defaultAgent/workRows.ts'
import { buildsNote, choiceOf, elsewhereText, isSet, kindsHere, kindsToAsk, linesOf, markOf, mayAsk, onAnswer, questionOf, noteAnswer, signInsIn, titleOf, type SignIn } from './hubHeld.ts'

const NOW = new Date(2026, 11, 24, 13, 20)
const SOURCE = 'claude/mark/one'
const account = (more: Partial<HeldAccount> = {}): SignIn => ({
  id: 'one', kind: 'subscription', agent: 'claude', name: 'Claude', who: 'm•••@e•••.com', plan: 'max', source: SOURCE, alsoOn: [], renews: 'sign_in', state: 'ready', windows: [], ...more,
} as SignIn)
const repo = (key: string): MachineRepository => ({ key, name: key, defaultBranch: 'main', host: 'github', checks: [] })
const DESKTOP = { id: 'desktop', name: 'Desktop', repos: [repo('app')] }
const LAPTOP = { id: 'laptop', name: 'Laptop', repos: [repo('app'), repo('site')] }
const ALONE = { rows: WORK_ROWS, routes: {}, computers: [DESKTOP], shares: false }
const all = (kinds: readonly { kind: AiKind }[]) => new Set(kinds.map(({ kind }) => kind))
const kept = new Map<string, string>()

beforeEach(() => {
  kept.clear()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) } } })
})

test('a subscription says who it is, who may use it, what is left and when that was reported', () => {
  const at = (hour: number) => new Date(2026, 11, 24, hour).toISOString()
  const held = account({ alsoOn: ['Laptop'], windows: [{ name: 'five_hour', leftPercent: 62, resetsAt: at(16), reportedAt: at(13) }] })
  assert.equal(titleOf(held), 'Claude Max')
  assert.deepEqual(linesOf(held, 'Desktop', NOW), [
    'm•••@e•••.com. Only you can use it.',
    'Also signed in on Laptop. It’s one account, and Legan can use it on each computer.',
    '62% of the five-hour window left. Resets at 4:00 PM. As of 1:00 PM.',
  ])
  assert.deepEqual(linesOf(account(), 'Desktop', NOW).at(-1), 'What is left: not reported.')
})

test('a sign-in that ended and a program that is missing say what to do, and nothing about limits that are not known', () => {
  assert.deepEqual([markOf(account({ state: 'ended' })).label, linesOf(account({ state: 'ended' }), 'Desktop', NOW)[1]], ['Signed out', 'Sign in again on Desktop. Legan never asks for the password here.'])
  assert.deepEqual([markOf(account({ state: 'missing' })).label, linesOf(account({ state: 'missing' }), 'Desktop', NOW).slice(1)], ['Not installed', ['Claude Code isn’t installed on Desktop.']])
  assert.match(elsewhereText('claude', 'Desktop'), /your own terminal on another computer can’t use it, and needs its own sign-in there/)
})

test('the hub’s own keys are not counted among the sign-ins', () => {
  assert.deepEqual(signInsIn([account(), account({ id: 'key' }), account({ id: 'chat', agent: null })], new Set(['key'])).map(({ id }) => id), ['one'])
})

test('the question names the work, and a yes sets each kind to the account on the hub', () => {
  const kinds = kindsToAsk(account(), DESKTOP, ALONE)
  assert.deepEqual(kinds.map(({ kind, on, note }) => [kind, on, note]), WORK_ROWS.map(({ kind }) => [kind, true, null]))
  assert.equal(questionOf(account(), 'Desktop', kinds.filter(({ kind }) => ['document', 'chat', 'build'].includes(kind))), 'Use Claude on Desktop for your documents, chats, and builds?')
  assert.equal(questionOf(account(), 'Desktop', [{ kind: 'thread' }]), 'Use Claude on Desktop for your work?')
  assert.deepEqual(choiceOf(account(), 'desktop', all(kinds), {}), Object.fromEntries(WORK_ROWS.map(({ kind }) => [kind, { agent: 'claude', source: SOURCE, model: null, machine: 'desktop' }])))
})

test('a yes to some of the work leaves the rest as it was', () => {
  const other = { agent: 'codex', source: 'codex/mark/two', model: 'big' } as const
  assert.deepEqual(choiceOf(account(), 'desktop', new Set(['document']), { chat: other, document: { agent: 'claude', source: 'claude/mark/old', model: 'opus' } }), {
    chat: other, document: { agent: 'claude', source: SOURCE, model: 'opus', machine: 'desktop' },
  })
})

test('a paused hub, an expired sign-in and an expired key each have their own words', () => {
  const words = (more: Partial<HeldAccount>) => [markOf(account(more)).label, linesOf(account(more), 'Desktop', NOW)[1]]
  assert.deepEqual(words({ state: 'paused' }), ['Paused', 'Desktop is paused, so it starts no new work. Resume it in Router.'])
  assert.deepEqual(words({ state: 'expired' }), ['Sign-in expired', 'Sign in again on Desktop. Legan never asks for the password here.'])
  assert.deepEqual(words({ state: 'expired', kind: 'key', renews: 'key' }), ['Sign-in expired', 'Replace the key or token on Desktop. Legan never asks for it here.'])
  assert.equal(mayAsk('desktop', account({ state: 'paused' }), {}), false)
})

test('work that is set to another account, and builds of repositories the hub does not have, are not chosen beforehand', () => {
  const kinds = kindsToAsk(account(), DESKTOP, { ...ALONE, computers: [DESKTOP, LAPTOP], routes: { chat: { agent: 'codex', source: 'codex/mark/two', model: null } } })
  assert.deepEqual(kinds.filter(({ on }) => !on).map(({ kind }) => kind), ['chat', 'build'])
  assert.equal(kinds.find(({ kind }) => kind === 'chat')?.note, 'Set to another account now.')
})

test('the note about builds says what each side can do', () => {
  const both = [DESKTOP, LAPTOP]
  assert.equal(buildsNote('claude', DESKTOP, [DESKTOP, { ...LAPTOP, repos: [repo('app')] }], false), null)
  assert.match(buildsNote('claude', DESKTOP, both, false) ?? '', /choose Laptop in the build\. First let Desktop share its accounts: on Desktop, run ~\/\.legan\/bin\/legan proxy on\.$/)
  assert.match(buildsNote('claude', DESKTOP, both, true) ?? '', /choose Laptop in the build\. Claude Code can edit files there but can’t run commands\. Legan still runs your checks there\.$/)
  assert.doesNotMatch(buildsNote('codex', DESKTOP, both, true) ?? '', /can’t run commands/)
})

test('a no is remembered for that account on that hub, and is not asked again', () => {
  let heard = 0
  const stop = onAnswer(() => { heard += 1 })
  assert.equal(mayAsk('desktop', account(), {}), true)
  noteAnswer('desktop', account())
  stop()
  assert.equal(heard, 1)
  assert.equal(mayAsk('desktop', account(), {}), false)
  assert.equal(mayAsk('studio', account(), {}), true)
  assert.equal(mayAsk('desktop', account({ source: 'claude/mark/two' }), {}), true)
})

test('a no still counts when the browser keeps nothing', () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: () => { throw new Error('full') } } })
  const held = account({ source: 'claude/mark/unstored' })
  noteAnswer('desktop', held)
  assert.equal(mayAsk('desktop', held, {}), false)
})

const CLAUDE = { agent: 'claude', source: SOURCE, model: null } as const

test('the question comes only for an account that works and that no work uses on this hub yet', () => {
  assert.equal(mayAsk('desktop', account({ state: 'ended' }), {}), false)
  assert.equal(mayAsk('desktop', account({ source: null }), {}), false)
  const asks = (alsoOn: string[], machine?: string) => mayAsk('desktop', account({ alsoOn }), { document: { ...CLAUDE, machine } })
  assert.deepEqual([asks([]), asks(['Laptop'], 'desktop')], [false, false])
  assert.deepEqual([asks(['Laptop']), asks(['Studio'], 'studio'), asks([], 'studio')], [true, true, true])
  assert.equal(isSet('desktop', account({ source: null }), { chat: { ...CLAUDE, source: null } }), false)
  assert.equal(isSet('desktop', account(), { chat: { agent: 'codex', source: 'codex/mark/two', model: null, machine: 'desktop' } }), false)
})

const ON_TWO = account({ alsoOn: ['Laptop'] })
const MIXED = { document: { ...CLAUDE, machine: 'desktop' }, chat: { ...CLAUDE, machine: 'laptop' }, message: CLAUDE, build: { agent: 'codex', source: 'codex/mark/two', model: null } } as const

test('the first question leaves work alone that was set to this account on another computer', () => {
  const kinds = kindsToAsk(ON_TWO, DESKTOP, { ...ALONE, routes: MIXED })
  assert.deepEqual(kinds.filter(({ on }) => !on).map(({ kind }) => kind), ['chat', 'build'])
  assert.equal(kinds.find(({ kind }) => kind === 'chat')?.note, 'Uses Claude already, but not always on Desktop.')
  assert.equal(kinds.find(({ kind }) => kind === 'document')?.note, null)
})

test('choosing work again starts from what goes to this hub today, also after a no', () => {
  const ticked = (held: SignIn, routes: SourceRoutes) => kindsToAsk(held, DESKTOP, { ...ALONE, routes, today: true }).filter(({ on }) => on).map(({ kind }) => kind)
  noteAnswer('desktop', account())
  assert.deepEqual(ticked(account(), {}), [])
  assert.deepEqual(ticked(ON_TWO, MIXED), ['document'])
  assert.deepEqual(ticked(account(), { message: CLAUDE }), ['message'])
})

test('an account names only the work that goes to it on this hub', () => {
  assert.equal(kindsHere('desktop', ON_TWO, MIXED), 'Documents and decks')
  assert.equal(kindsHere('laptop', ON_TWO, MIXED), 'Issues, chats and tools')
  assert.equal(kindsHere('desktop', account(), { message: CLAUDE }), 'Mail and Telegram')
  assert.equal(kindsHere('desktop', account({ source: null }), { chat: { ...CLAUDE, source: null } }), '')
})

test('work that names another computer stays its own while that computer is off', () => {
  const kinds = kindsToAsk(account(), DESKTOP, { ...ALONE, routes: { chat: MIXED.chat }, today: true })
  assert.equal(kinds.find(({ kind }) => kind === 'chat')?.on, false)
  assert.equal(isSet('desktop', account(), { chat: MIXED.chat }), false)
})

test('work can be taken away from an account that does not work now, and none can be given to it', () => {
  const kinds = kindsToAsk({ ...ON_TWO, state: 'ended' }, DESKTOP, { ...ALONE, routes: MIXED, today: true })
  assert.deepEqual(kinds.map(({ kind, on }) => [kind, on]), [['document', true]])
})

test('work that is unticked goes back to the default, and only work that goes to this hub', () => {
  const { document: _, ...rest } = MIXED
  assert.deepEqual(choiceOf(ON_TWO, 'desktop', new Set(), MIXED, new Set(['document', 'chat', 'build'])), rest)
  assert.deepEqual(choiceOf(ON_TWO, 'desktop', new Set(['thread']), MIXED), { ...MIXED, thread: { ...CLAUDE, machine: 'desktop' } })
})
