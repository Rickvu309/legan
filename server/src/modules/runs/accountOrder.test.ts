import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AiKind, OrderEntry, SourceComputer, SourcePlace, SourceSetting } from '../../../../shared/index.ts'
import { accountsToOrder, follow, mayWorkAt, nextAfter } from './accountOrder.ts'
import { accountNow, decide, type Bound, type RuleAsk, type RuleFacts } from './rule.ts'

const ME = 'acct_me'
const REPO = 'github.com/example/shop'
const WORK = 'claude/mark/work'
const HOME = 'claude/mark/home'
const CODEX = 'codex/mark/one'
const KEY = 'asrc_1/1'
const HUB = 'claude/hub/desktop'
const GONE = 'claude/mark/gone'
const FOUR = '2026-12-30T09:00:00.000Z'
const FIVE = '2026-12-30T10:00:00.000Z'
const PAID = '2026-12-01T00:00:00.000Z'

const place = (over: Partial<SourcePlace> = {}): SourcePlace => ({ source: WORK, own: 'agac_work/1', agent: 'claude', label: 'work', machine: 'laptop', machineName: 'Laptop', owner: ME, state: 'ready', on: true, shares: false, costs: false, ...over })
const work = (over: Partial<SourcePlace> = {}) => place(over)
const home = (over: Partial<SourcePlace> = {}) => place({ source: HOME, own: 'agac_home/1', label: 'home', machine: 'desktop', machineName: 'Desktop', ...over })
const codex = (over: Partial<SourcePlace> = {}) => place({ source: CODEX, own: 'agac_codex/1', agent: 'codex', label: 'codex', ...over })
const key = (over: Partial<SourcePlace> = {}) => place({ source: KEY, own: KEY, label: 'DeepSeek', custom: { kind: 'key', model: 'deepseek-chat' }, costs: true, ...over })
const hub = (over: Partial<SourcePlace> = {}) => place({ source: HUB, own: HUB, label: 'the hub on Desktop', hub: 'Desktop', ...over })
const onHub = (account: string, over: Partial<SourcePlace> = {}) => hub({ account, label: account, custom: { kind: 'key', model: null }, costs: true, ...over })
const guest = () => place({ source: 'claude/hub/guest_mira', own: 'claude/hub/guest_mira', label: 'Mira’s hub', hub: 'Mira', guest: true })
const all = [work(), home(), codex(), key()]

const computer = (id: string, name: string): SourceComputer => ({ id, name, owner: ME, state: 'ready', repositories: [REPO] })
const computers = [computer('desktop', 'Desktop'), computer('laptop', 'Laptop')]

type Entry = OrderEntry
type Given = { places?: SourcePlace[]; named?: SourcePlace[]; order?: Entry[]; rests?: Record<string, string>; ask?: Partial<RuleAsk>; starter?: string; kinds?: readonly AiKind[] }

const to = (source: string): SourceSetting => ({ agent: 'claude', source, model: 'opus' })
const listed = (...sources: string[]): Entry[] => sources.map(source => ({ source }))
const paid: Entry = { source: KEY, paid: { at: PAID } }
const KINDS: AiKind[] = ['chat', 'document', 'message', 'thread', 'factory_chat', 'build']
const CHATS: AiKind[] = ['chat', 'document', 'message']

test('the order takes the next usable account when the previous one is personal to somebody else', () => {
  const other = 'acct_other'
  const audience = { kind: 'workspace', workspace: other, team: null, roles: { [other]: 'Owner', [ME]: 'Member' } } as const
  const personal = work({ owner: other, audience })
  const local = home({ owner: other, audience, custom: { kind: 'local', model: null } })
  const facts = given({ places: [personal, local], order: listed(WORK, HOME) })
  assert.equal(nextAfter('claude', { source: null }, facts)?.source, HOME)
  assert.equal(follow('claude', { source: WORK }, facts)?.place.source, HOME)
  assert.equal(mayWorkAt('claude', { source: WORK, brought: true }, facts), false)
  assert.deepEqual(accountsToOrder(facts, new Map()), [])
})

function given({ places = all, named, order, rests = {}, starter = ME }: Given): RuleFacts {
  return { places, computers, home: 'laptop', starter, ...(order && { order: { claude: order } }), ...(named && { named }), rests: new Map(Object.entries(rests)) }
}

const asked = (kind: AiKind, over: Partial<RuleAsk> = {}): RuleAsk => ({ kind, setting: to(WORK), repository: kind === 'build' ? REPO : null, ...over })

function told({ ask, ...facts }: Given, kind: AiKind) {
  const decision = decide(asked(kind, ask), given(facts))
  if ('refused' in decision) return { refused: decision.refused }
  const { skipped = [], until = null } = decision.bound?.byOrder ?? {}
  return { source: decision.source, model: decision.model, waits: decision.waits?.state ?? null, until, account: decision.bound?.account ?? null, skipped: skipped.length ? skipped.map(one => [one.source, one.until]) : null }
}

type Told = { source: string | null; model?: string | null; waits?: string | null; until?: string | null; account?: string | null; skipped?: [string, string][] | null }
type Case = Given & { rule: string; name: string; gives: Told }

const earlier = (source: string) => ({ source, agent: 'claude' as const, model: 'opus', machine: null })
const DOWN = { [WORK]: FOUR }
const skipsWork: [string, string][] = [[WORK, FOUR]]

const NOBODY = { setting: { agent: 'claude' as const, source: null, model: 'sonnet' } }
const NOTHING = { ...NOBODY, setting: { ...NOBODY.setting, model: null } }
const WAITING = KINDS.filter(kind => kind !== 'build')
const BUILD: AiKind[] = ['build']
const FIRST = [WORK, HOME]

const CASES: Case[] = [
  { rule: 'a setting wins', name: 'the set account does the work while it does not rest, also when it stands lower in the list', order: listed(WORK, HOME), ask: { setting: to(HOME) }, gives: { source: HOME } },
  { rule: 'a setting wins', name: 'the set account does the work while it does not rest, also when the ones above it rest', order: listed(WORK, HOME), rests: DOWN, ask: { setting: to(HOME) }, gives: { source: HOME } },
  { rule: 'a setting wins', name: 'when the set account rests, the next one does the work, with the same model', order: listed(WORK, HOME), rests: DOWN, gives: { source: HOME, model: 'opus', skipped: skipsWork } },
  { rule: 'a setting wins', name: 'when a set account lower in the list rests, the first of the list does the work', order: listed(WORK, HOME), rests: { [HOME]: FIVE }, ask: { setting: to(HOME) }, gives: { source: WORK, skipped: [[HOME, FIVE]] } },
  { rule: 'a setting wins', name: 'when a set account lower in the list rests, an account above it that rests too is skipped', order: [...listed(WORK, HOME), paid], rests: { ...DOWN, [HOME]: FIVE }, ask: { setting: to(HOME) }, gives: { source: KEY, model: 'deepseek-chat', skipped: [[HOME, FIVE], [WORK, FOUR]] } },
  { rule: 'a setting wins', name: 'a set account that is not in the list stays, also when it rests', order: listed(HOME), rests: DOWN, gives: { source: WORK } },
  { rule: 'a setting wins', name: 'two that rest are both skipped, and both are recorded', order: [...listed(WORK, HOME), paid], rests: { ...DOWN, [HOME]: FIVE }, gives: { source: KEY, model: 'deepseek-chat', skipped: [[WORK, FOUR], [HOME, FIVE]] } },

  { rule: 'nothing is set', name: 'the first of the list does the work', order: listed(HOME, WORK), ask: NOBODY, gives: { source: HOME, model: 'sonnet' } },
  { rule: 'nothing is set', name: 'the first of the list that does not rest does the work', order: listed(WORK, HOME), rests: DOWN, ask: NOBODY, gives: { source: HOME, model: 'sonnet', skipped: skipsWork } },
  { rule: 'nothing is set', name: 'a list without a usable account changes nothing', order: listed(GONE, KEY), ask: NOBODY, gives: { source: WORK, model: 'sonnet' } },

  { rule: 'a pick', name: 'a pick of only the program follows the setting and the order', order: listed(WORK, HOME), rests: DOWN, ask: { pick: { agent: 'claude' } }, gives: { source: HOME, model: null, skipped: skipsWork } },
  { rule: 'a pick', name: 'an account that was picked is never moved', order: listed(WORK, HOME), rests: DOWN, ask: { pick: { source: WORK } }, gives: { source: WORK, model: null } },
  { rule: 'a pick', name: 'a computer that was picked is never left', order: listed(WORK, HOME), rests: DOWN, ask: { pick: { agent: 'claude', machine: 'laptop' } }, gives: { source: WORK, model: null } },
  { rule: 'a pick', name: 'work that was sent by hand is never moved', order: listed(WORK, HOME), rests: DOWN, ask: { pick: { source: WORK, model: 'opus' }, byHand: true }, gives: { source: WORK } },

  { rule: '1 only a resting account is skipped', name: 'never for a sign-in that ended', places: [work({ state: 'signed_out' }), home()], order: listed(...FIRST), gives: { source: WORK, waits: 'signed_out' } },
  { rule: '1 only a resting account is skipped', name: 'never for a sign-in that expired', places: [work({ state: 'expired' }), home()], order: listed(...FIRST), gives: { source: WORK, waits: 'expired' } },
  { rule: '1 only a resting account is skipped', name: 'never for a computer that is off', places: [work({ state: 'offline' }), home()], order: listed(...FIRST), gives: { source: WORK, waits: 'offline' } },
  { rule: '1 only a resting account is skipped', name: 'never for the first of the list that is signed out, when nothing is set', places: [work({ state: 'signed_out' }), home()], order: listed(...FIRST), ask: NOTHING, gives: { source: WORK, model: null, waits: 'signed_out' } },
  { rule: '1 only a resting account is skipped', name: 'never for a key that was refused', places: [key({ state: 'key_refused' }), work()], order: [paid, ...listed(WORK)], ask: { setting: to(KEY) }, gives: { source: KEY, waits: 'key_refused' } },
  { rule: '1 only a resting account is skipped', name: 'never past the next account when that one is signed out', places: [work(), home({ state: 'signed_out' }), key()], order: [...listed(WORK, HOME), paid], rests: DOWN, gives: { source: HOME, waits: 'signed_out', skipped: skipsWork } },
  { rule: '1 only a resting account is skipped', name: 'an account that is gone is skipped and not recorded', order: listed(GONE, WORK), ask: NOTHING, gives: { source: WORK, model: null } },

  ...([
    ['2 only the same program', 'never an account of another program, also when it stands in the list', { order: listed(WORK, CODEX) }],
    ['2 only the same program', 'never a teammate’s hub, also when it stands in the list', { places: [work(), guest()], order: listed(WORK, 'claude/hub/guest_mira') }],
    ['2 only the same program', 'never an account on the computer of another person', { places: [work(), home({ owner: 'acct_other' })], order: listed(WORK, HOME) }],
    ['3 a paid key only when it was put in the order', 'never a key that is not in the order', { order: listed(WORK) }],
    ['3 a paid key only when it was put in the order', 'never a key in the order without the yes to its cost', { order: listed(WORK, KEY) }],
    ['3 a paid key only when it was put in the order', 'never a key that is another one than the person said yes to', { places: [work(), key({ rev: 2 })], order: [...listed(WORK), { source: KEY, paid: { at: PAID, rev: 1 } }] }],
    ['3 a paid key only when it was put in the order', 'never an API key of the program itself without the yes', { places: [work(), home({ costs: true })], order: listed(WORK, HOME) }],
    ['3 a paid key only when it was put in the order', 'never a key of the hub without the yes', { places: [work(), hub()], named: [onHub('acc-1')], order: [...listed(WORK), { source: HUB, account: 'acc-1' }] }],
  ] as [string, string, Given][]).flatMap(([rule, name, facts]): Case[] => [
    { rule, name, ...facts, rests: DOWN, kinds: WAITING, gives: { source: WORK, waits: 'rests', skipped: skipsWork } },
    { rule, name: `${name} (build)`, ...facts, rests: DOWN, kinds: BUILD, gives: { source: WORK } },
  ]),
  { rule: '3 a paid key only when it was put in the order', name: 'a key with the yes does the work, with its own model', order: [...listed(WORK), paid], rests: DOWN, gives: { source: KEY, model: 'deepseek-chat', skipped: skipsWork } },
  { rule: '3 a paid key only when it was put in the order', name: 'a yes to exactly this key counts', places: [work(), key({ rev: 2 })], order: [...listed(WORK), { source: KEY, paid: { at: PAID, rev: 2 } }], rests: DOWN, gives: { source: KEY, model: 'deepseek-chat', skipped: skipsWork } },
  { rule: '3 a paid key only when it was put in the order', name: 'a local model costs nothing and needs no yes', places: [work(), key({ custom: { kind: 'local', model: 'qwen' }, costs: false })], order: listed(WORK, KEY), rests: DOWN, gives: { source: KEY, model: 'qwen', skipped: skipsWork } },
  { rule: '3 a paid key only when it was put in the order', name: 'an account of the hub with the yes does the work, and the job names it', places: [work(), hub()], named: [onHub('acc-0'), onHub('acc-1')], order: [...listed(WORK), { source: HUB, account: 'acc-1', paid: { at: PAID } }], rests: DOWN, gives: { source: HUB, model: null, account: 'acc-1', skipped: skipsWork } },
  { rule: '3 a paid key only when it was put in the order', name: 'an account of the hub that is off gets the work and keeps it waiting', places: [work(), hub()], named: [onHub('acc-1', { state: 'source_off' })], order: [...listed(WORK), { source: HUB, account: 'acc-1', paid: { at: PAID } }], rests: DOWN, gives: { source: HUB, model: null, account: 'acc-1', waits: 'source_off', skipped: skipsWork } },

  { rule: '5 back at the first', name: 'new work goes to the set account again', order: listed(WORK, HOME), rests: { [HOME]: FIVE }, gives: { source: WORK } },
  { rule: '5 back at the first', name: 'a conversation that moved stays on its new account', kinds: CHATS, order: listed(WORK, HOME), ask: { free: true, earlier: earlier(HOME) }, gives: { source: HOME } },
  { rule: '5 back at the first', name: 'a conversation moves when its account rests', kinds: CHATS, order: listed(WORK, HOME), rests: { [HOME]: FIVE }, ask: { free: true, earlier: earlier(HOME) }, gives: { source: WORK, skipped: [[HOME, FIVE]] } },
  { rule: '5 back at the first', name: 'a conversation whose account was picked by hand never moves', kinds: CHATS, order: listed(WORK, HOME), rests: { [HOME]: FIVE }, ask: { earlier: earlier(HOME) }, gives: { source: HOME } },
  { rule: '5 back at the first', name: 'a pick of only the program does not move a conversation whose account was picked by hand', kinds: CHATS, order: listed(WORK, HOME), rests: { [HOME]: FIVE }, ask: { pick: { agent: 'claude', model: 'opus' }, earlier: earlier(HOME) }, gives: { source: HOME } },
  { rule: '5 back at the first', name: 'a conversation keeps its account of the hub', kinds: CHATS, places: [work(), hub()], named: [onHub('acc-1')], order: listed(WORK), ask: { free: true, earlier: { ...earlier(HUB), account: 'acc-1', picked: { source: HUB, account: 'acc-1' } } }, gives: { source: HUB, account: 'acc-1' } },
  { rule: '5 back at the first', name: 'a conversation at an account of the hub that nobody picked begins again without a yes', kinds: CHATS, places: [work(), hub()], named: [onHub('acc-1')], order: listed(WORK), ask: { free: true, earlier: { ...earlier(HUB), account: 'acc-1', picked: { source: HUB } } }, gives: { source: WORK } },

  { rule: '6 all rest', name: 'work stays with its account and waits for the one that is back first', kinds: WAITING, order: listed(WORK, HOME), rests: { [WORK]: FIVE, [HOME]: FOUR }, gives: { source: WORK, waits: 'rests', until: FOUR, skipped: [[WORK, FIVE], [HOME, FOUR]] } },
  { rule: '6 all rest', name: 'work with nothing set waits at the first of the list', kinds: WAITING, order: listed(HOME, WORK), rests: { [WORK]: FOUR, [HOME]: FIVE }, ask: NOBODY, gives: { source: HOME, model: 'sonnet', waits: 'rests', until: FOUR, skipped: [[HOME, FIVE], [WORK, FOUR]] } },
  { rule: '6 all rest', name: 'a build starts at its account, as it does today', kinds: BUILD, order: listed(WORK, HOME), rests: { [WORK]: FIVE, [HOME]: FOUR }, gives: { source: WORK } },
]

for (const { rule, name, gives, kinds = KINDS, ...facts } of CASES) {
  test(`${rule}: ${name}`, () => {
    for (const kind of kinds) {
      const found = told(facts, kind)
      if (kind === 'build' && gives.waits) assert.deepEqual(found, { refused: 'cannot_start' }, kind)
      else assert.deepEqual(found, { waits: null, until: null, account: null, skipped: null, model: 'opus', ...gives, ...(gives.waits === 'rests' && !gives.until && { until: FOUR }) }, kind)
    }
  })
}

test('no order: every decision is the one of today, whoever rests', () => {
  const rests = { [WORK]: FOUR, [HOME]: FIVE, [KEY]: FIVE }
  for (const kind of KINDS) for (const ask of [{}, { setting: { agent: 'claude' as const, source: null, model: null } }, { pick: { agent: 'claude' as const } }, { pick: { source: HOME } }, { earlier: earlier(WORK) }]) {
    const today: RuleFacts = { places: all, computers, home: 'laptop', starter: ME }
    for (const order of [undefined, []]) assert.deepEqual(decide(asked(kind, ask), given({ rests, ...(order && { order }) })), decide(asked(kind, ask), today), kind)
  }
})

test('the test of a build never leaves the account of its own computer', () => {
  const ask: RuleAsk = { kind: 'test', setting: to(WORK), repository: REPO, machine: 'laptop' }
  assert.deepEqual(decide(ask, given({ order: [...listed(WORK, HOME), paid], rests: DOWN })), decide(ask, given({})))
})

const after = (entry: OrderEntry) => nextAfter('claude', { source: WORK }, given({ order: [...listed(WORK), entry] }))?.source

test('an account that costs per use is offered as the next one only with a yes to exactly its cost', () => {
  assert.deepEqual([after({ source: KEY }), after({ source: KEY, paid: { at: PAID, rev: 7 } }), after(paid)], [undefined, undefined, KEY])
})

test('an account of another person’s hub can’t stand in an order', () => {
  const named = [onHub('acc-1'), onHub('acc-2', { guest: true })]
  assert.deepEqual(accountsToOrder({ places: [], named, starter: ME }, new Map()).map(one => one.account), ['acc-1'])
  const entry = { source: HUB, account: 'acc-2', paid: { at: PAID } }
  assert.equal(told({ named, order: [...listed(WORK), entry], rests: DOWN }, 'chat').source, WORK)
})

test('work that is sent again by hand stays at its account, also when only the program was picked', () => {
  const ask = { pick: { agent: 'claude' as const }, earlier: earlier(WORK), free: true }
  const facts = { order: listed(WORK, HOME), rests: DOWN }
  assert.equal(told({ ...facts, ask: { ...ask, byHand: true } }, 'chat').source, WORK)
  assert.equal(told({ ...facts, ask }, 'chat').source, HOME)
})

test('a sign-in that two computers share needs a yes when it costs on one of them', () => {
  const places = [work(), home(), home({ machine: 'laptop', machineName: 'Laptop', costs: true })]
  assert.equal(told({ places, order: listed(WORK, HOME), rests: DOWN }, 'chat').source, WORK)
  assert.equal(told({ places, order: [...listed(WORK), { source: HOME, paid: { at: PAID } }], rests: DOWN }, 'chat').source, HOME)
})

const now = (bound: Bound, facts: Given) => accountNow('chat', { bound, picked: null }, null, given(facts), { moves: true, anew: agent => ({ agent, source: null, model: null }) })

test('work that goes back from the next account to its default does not use the default when that costs money by then', () => {
  const order = listed(WORK, HOME)
  const moved = now({ agent: 'claude', source: WORK, only: null, prefer: null, repository: null, lent: false }, { order, rests: DOWN })
  assert.equal(moved?.bound.source, HOME)
  assert.equal(now(moved.bound, { order })?.bound.source, WORK)
  assert.equal(now(moved.bound, { order, places: [work({ costs: true }), home()] })?.bound.source, HOME)
})

test('work that begins again at another account still prefers the computer that holds its code', () => {
  const again = now({ agent: 'claude', source: WORK, only: null, prefer: null, repository: null, lent: false, brought: true, code: 'studio' }, { order: listed(HOME), places: [work({ costs: true }), home()] })
  assert.deepEqual([again?.again, again?.bound.source, again?.bound.code], [true, HOME, 'studio'])
})

test('work that carries a mark waits at its account when the order does not allow it, and is not moved to another one', () => {
  const ask = { pick: { source: KEY }, mark: { brought: true as const } }
  assert.partialDeepStrictEqual(told({ order: [paid, ...listed(HOME)], ask }, 'chat'), { source: KEY, waits: null })
  assert.partialDeepStrictEqual(told({ order: listed(HOME), ask }, 'chat'), { source: KEY, waits: 'not_in_order' })
})

const may = (start: Parameters<typeof mayWorkAt>[1], facts: Given = {}) => mayWorkAt('claude', start, given({ places: [work({ costs: true }), key(), hub({ costs: true })], named: [onHub('acc-1'), onHub('acc-2', { costs: false }), onHub('acc-3')], order: listed(HOME), ...facts }))

test('a pick covers the one account that it names, and nothing else that costs money', () => {
  const picked = { source: HUB, account: 'acc-1' }
  assert.deepEqual([may({ ...picked, picked }), may({ source: HUB, account: 'acc-3', picked }), may({ source: HUB, picked }), may({ source: WORK, picked: { source: HOME } })], [true, false, false, false])
  assert.deepEqual([may({ ...picked, picked: { source: HUB } }), may({ source: HUB, picked: { source: HUB } }), may({ ...picked, picked: null }), may(picked)], [false, true, false, false])
})

test('an account of a hub is asked for its own cost, not for the cost of the hub', () => {
  assert.equal(may({ source: HUB, account: 'acc-2' }), true)
  assert.equal(may({ source: HUB, account: 'acc-1' }, { places: [hub({ costs: false })] }), false)
})

test('a pick still counts when the account got a new name on the same computer, and an account that the order brought needs its place in the order', () => {
  const own = 'mac_old/1'
  assert.equal(may({ source: WORK, picked: { source: own } }, { places: [work({ costs: true, own })] }), true)
  assert.equal(may({ source: WORK, brought: true, picked: { source: WORK } }), false)
})

test('a call that names an account without the mark waits there, unless the settings or the chat say that the person picked it', () => {
  const facts = { places: [work({ costs: true }), home()], order: listed(HOME) }
  const pick = { source: WORK }
  const at = (ask: Partial<RuleAsk>) => told({ ...facts, ask: { setting: { agent: 'claude', source: null, model: null }, ...ask } }, 'chat')
  assert.partialDeepStrictEqual(at({ pick }), { source: WORK, waits: 'not_in_order' })
  assert.partialDeepStrictEqual(at({ pick: { ...pick, pickedAccount: true } }), { source: WORK, waits: null })
  assert.partialDeepStrictEqual(at({ pick, setting: to(WORK) }), { source: WORK, waits: null })
  assert.partialDeepStrictEqual(at({ setting: to(WORK) }), { source: WORK, waits: null })
  assert.partialDeepStrictEqual(at({ pick, earlier: { ...earlier(WORK), picked: { source: WORK } } }), { source: WORK, waits: null })
  assert.partialDeepStrictEqual(at({ pick, earlier: earlier(WORK) }), { source: WORK, waits: 'not_in_order' })
  assert.partialDeepStrictEqual(at({ pick: { agent: 'claude', model: 'opus' }, earlier: { ...earlier(WORK), picked: { source: WORK } } }), { source: WORK, waits: null })
})

test('the test of a build is refused before it starts when its account costs money without a yes, and nobody picked the account', () => {
  const facts = { places: [work({ costs: true })], order: listed(HOME) }
  const start = (setting: SourceSetting) => decide({ kind: 'test', pick: { source: WORK, machine: 'laptop' }, setting, repository: REPO, machine: 'laptop' }, given(facts))
  assert.partialDeepStrictEqual(start({ agent: 'claude', source: null, model: null }), { refused: 'cannot_start', waits: { state: 'not_in_order' } })
  assert.partialDeepStrictEqual(start(to(WORK)), { source: WORK, waits: null })
})
