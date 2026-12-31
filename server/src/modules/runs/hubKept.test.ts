import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderEntry } from '../../../../shared/index.ts'
import { giveBack, leftAt, moveThere, readKept, settingsNeed, stillLeft, type Kept } from './hubKept.ts'

type Move = Parameters<typeof moveThere>[1]
const [A, B] = ['claude/hub/a', 'claude/hub/b']
const at = (n: number) => ({ at: `2026-12-0${n}T00:00:00.000Z` })
const NONE = { accountId: 'acct', plan: 'hpl', back: false, kept: null, accounts: {}, waiting: [], without: [], paid: [], lost: { work: [], accounts: [] }, rest: null, alike: [], only: [] }
const there = (more: object = {}) => ({ ...NONE, from: 'a', to: 'b', ...more }) as unknown as Move
const back = (more: object = {}) => ({ ...NONE, back: true, from: 'b', to: 'a', ...more }) as unknown as Move
const FREE = { one: { to: 'x', paid: null }, two: { to: 'x', paid: null } }
const order = (claude: OrderEntry[], more: object = {}) => ({ order: { claude }, ...more })
const go = (settings: object, move: Move, kept: Kept = readKept(null)) => {
  const moved = (move.back ? giveBack : moveThere)(settings, move, kept)
  return { settings: { ...settings, ...moved?.data } as { order: { claude: OrderEntry[] }; routes: Record<string, unknown> }, kept: moved?.kept ?? kept }
}

test('a name in the order moves only with its pair, with the yes of the pair and never with an older one', () => {
  const list: OrderEntry[] = [{ source: A, account: 'one', paid: at(1) }, { source: A, account: 'two', paid: at(1) }, { source: B, account: 'x' }]
  assert.equal(moveThere(order(list), there(), readKept(null)), null)
  assert.equal(moveThere(order(list), there({ accounts: { x: { to: 'one', paid: null } } }), readKept(null)), null)
  assert.deepEqual(go(order(list), there({ accounts: { one: { to: 'y', paid: null } } })).settings.order.claude[0], { source: B, account: 'y' })
  assert.deepEqual(go(order(list), there({ accounts: { one: { to: 'x', paid: at(2) } } })).settings.order.claude, [{ source: B, account: 'x', paid: at(2) }, list[1]])
})

test('there and back gives the same list, also in two steps, with one target for two, and with the target in the list before', () => {
  const lists: OrderEntry[][] = [
    [{ source: A, account: 'one', paid: at(1) }, { source: 'claude/mark/m' }, { source: A, account: 'two', paid: { ...at(2), rev: 3 } }],
    [{ source: A, account: 'one', paid: at(1) }, { source: B, account: 'x', paid: at(3) }, { source: A, account: 'two' }],
  ]
  for (const list of lists) for (const steps of [[FREE], [{ one: FREE.one }, FREE]]) {
    let now = { settings: order(list) as object, kept: readKept(null) }
    for (const accounts of steps) now = go(now.settings, there({ accounts }), now.kept)
    assert.equal((now.settings as ReturnType<typeof order>).order.claude.filter(({ account }) => account === 'x').length, 1)
    const last = go(now.settings, back(), now.kept)
    assert.deepEqual([last.settings.order.claude, last.kept], [list, readKept(null)])
    assert.equal(giveBack(last.settings, back(), last.kept), null)
  }
})

test('what the person changed since stays, and the rest comes back around it', () => {
  const list: OrderEntry[] = [{ source: A, account: 'one', paid: at(1) }, { source: A, account: 'two', paid: at(2) }]
  const moved = go(order(list), there({ accounts: { one: { to: 'x', paid: null }, two: { to: 'y', paid: null } } }))
  const [x, y] = moved.settings.order.claude as [OrderEntry, OrderEntry]
  const added = { source: 'claude/mark/new' }
  const returned = (now: OrderEntry[]) => go(order(now), back(), moved.kept).settings.order.claude
  assert.deepEqual(returned([y, added, x]), [list[1], added, list[0]])
  assert.deepEqual(returned([added, y]), [added, list[1]])
  assert.deepEqual(returned([added]), [added])
})

test('a list changed between two steps of the move comes back with that change', () => {
  const list: OrderEntry[] = [{ source: A, account: 'one' }, { source: A, account: 'two' }]
  const first = go(order(list), there({ accounts: { one: FREE.one } }))
  const added = { source: 'claude/mark/new' }
  const second = go(order([added, ...first.settings.order.claude]), there({ accounts: { one: FREE.one, two: { to: 'y', paid: null } } }), first.kept)
  assert.deepEqual(go(second.settings, back(), second.kept).settings.order.claude, [added, ...list])
})

test('an account that is gone stays where it moved and is kept for later', () => {
  const list: OrderEntry[] = [{ source: A, account: 'one', paid: at(1) }, { source: A, account: 'two', paid: at(2) }]
  const moved = go(order(list), there({ accounts: FREE }))
  const lost = go(moved.settings, back({ lost: { work: [], accounts: ['two'] } }), moved.kept)
  assert.deepEqual(lost.settings.order.claude, [list[0], { source: B, account: 'x' }])
  assert.equal(giveBack(lost.settings, back({ lost: { work: [], accounts: ['two'] } }), lost.kept), null)
  assert.deepEqual(go(lost.settings, back(), lost.kept).settings.order.claude, list)
})

const set = (source: string | null, model: string | null = null, machine?: string) => ({ agent: 'claude', source, model, ...(machine && { machine }) })

test('settings wait for their computer, keep a new model, and one that names the computer itself comes back too', () => {
  const settings = { machine: 'mini', routes: { chat: set(A), document: set(A, 'opus', 'laptop'), build: set('claude/mark/m', null, 'a'), thread: set(B), test: null } }
  const first = go(settings, there({ waiting: ['mini'], alike: ['claude/mark/m'] }))
  assert.deepEqual(first.settings.routes, { ...settings.routes, document: set(B, 'opus', 'laptop'), build: set('claude/mark/m', null, 'b') })
  assert.deepEqual(go(settings, there({ without: ['claude'] })).settings.routes, settings.routes)
  const all = go(first.settings, there(), first.kept)
  assert.deepEqual(go(all.settings, back(), all.kept).settings, settings)
  const changed = { ...all.settings, routes: { ...all.settings.routes, chat: set(B, 'haiku'), document: set('claude/mark/z') } }
  assert.deepEqual(go(changed, back(), all.kept).settings.routes, { ...settings.routes, chat: set(A, 'haiku'), document: set('claude/mark/z') })
  assert.deepEqual(go(all.settings, back({ lost: { work: [{ agent: 'claude', paid: false }], accounts: [] } }), all.kept).settings.routes, { ...all.settings.routes, build: settings.routes.build })
  assert.deepEqual(go(all.settings, back({ lost: { work: [{ agent: 'claude', paid: true }], accounts: [] } }), all.kept).settings, settings)
  assert.deepEqual(go(all.settings, back({ waiting: ['laptop'] }), all.kept).settings.routes, { ...settings.routes, document: set(B, 'opus', 'laptop') })
})

test('what is left at the end only gets shorter, and a new name of the old hub ends it', () => {
  const one = { source: A, account: 'one' }
  const settings = { order: { claude: [one, { source: B, account: 'x' }] }, routes: { chat: set(A), build: set('claude/mark/m', null, 'a'), thread: set(B), test: set('claude/mark/only') } }
  const left = leftAt(settings, 'a', ['claude/mark/only'])
  assert.deepEqual(left, { routes: { chat: { source: A }, build: { source: 'claude/mark/m', machine: 'a' }, test: { source: 'claude/mark/only' } }, order: { claude: ['one'] } })
  const next = (more: { order?: object; routes?: object }) => stillLeft(leftAt({ order: { ...settings.order, ...more.order }, routes: { ...settings.routes, ...more.routes } }, 'a', []), left, 'a')
  assert.deepEqual(next({}), { routes: { chat: left.routes['chat'], build: left.routes['build'] }, order: left.order })
  assert.deepEqual(next({ order: { claude: [] }, routes: { chat: set(B) } }), { routes: { build: left.routes['build'] }, order: {} })
  assert.deepEqual(next({ routes: { document: set('claude/mark/m', null, 'a') } }), next({}))
  for (const more of [{ routes: { document: set(A) } }, { routes: { chat: set(A, null, 'laptop') } }, { order: { claude: [one, { source: A, account: 'two' }] } }]) assert.equal(next(more), null)
  const late = { order: { claude: [one, { source: A, account: 'two' }] }, routes: { ...settings.routes, document: set(A), notes: set('claude/mark/m', null, 'a') } }
  const pairs = { one: FREE.one, two: { to: 'y', paid: null } }
  assert.deepEqual(moveThere(late, there({ accounts: pairs, alike: ['claude/mark/m'] }), readKept(null), left)?.data, {
    order: { claude: [{ source: B, account: 'x' }, late.order.claude[1]] },
    routes: { ...late.routes, chat: set(B), build: set('claude/mark/m', null, 'b') },
  })
  assert.deepEqual(settingsNeed(late, there(), readKept(null), left).map(({ by, account }) => [by, account]), [['setting', null], ['order', 'one']])
  const all = go(settings, there({ accounts: FREE }))
  assert.deepEqual(giveBack(all.settings, back(), all.kept, { routes: {}, order: {} })?.data.routes, undefined)
})
