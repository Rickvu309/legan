import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { transformWithOxc } from 'vite'
import type { Issue } from '../../../../shared/index.ts'

const SOURCE = new URL('../../', import.meta.url)
const screens = readdirSync(SOURCE, { recursive: true }).map(String).filter(name => name.endsWith('.tsx') && !name.endsWith('.stories.tsx') && !name.includes('/docs/Overview'))
const compiled = new Map(await Promise.all(screens.map(async name => {
  const url = new URL(name, SOURCE)
  const { code } = await transformWithOxc(readFileSync(url, 'utf8'), url.pathname, { jsx: { runtime: 'automatic', development: false } })
  return [url.href, code] as const
})))

class PageNode extends EventTarget {
  isContentEditable = false
  isConnected = true
  nodeType = 1
  dataset: Record<string, string> = {}
  closest() { return null }
  contains() { return false }
  querySelector() { return null }
  querySelectorAll() { return [] }
  focus() {}
  scrollIntoView() {}
}
const body = new PageNode()
const page = Object.assign(new PageNode(), { body, activeElement: body, documentElement: body, hidden: false, visibilityState: 'visible', createElement: () => new PageNode(), getElementById: () => null })
const windowEvents = new EventTarget()
let hash = '#/'
const address = {
  get hash() { return hash },
  set hash(to: string) { hash = to.startsWith('#') ? to : '#' + to; windowEvents.dispatchEvent(new Event('hashchange')) },
  pathname: '/', search: '', origin: 'http://page.test', href: 'http://page.test/',
}
const moveTo = (_state: unknown, _title: string, to?: string) => { if (to) hash = to.slice(to.indexOf('#')) }
const kept = new Map<string, string>()
const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) }, removeItem: (key: string) => { kept.delete(key) } }
const globals = {
  Node: PageNode, Element: PageNode, HTMLElement: PageNode, document: page, location: address, localStorage: storage, sessionStorage: storage,
  history: { state: null, length: 1, pushState: moveTo, replaceState: moveTo, back() {} },
  addEventListener: windowEvents.addEventListener.bind(windowEvents), removeEventListener: windowEvents.removeEventListener.bind(windowEvents), dispatchEvent: windowEvents.dispatchEvent.bind(windowEvents),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout, innerWidth: 1440, innerHeight: 900,
  CSS: { escape: (text: string) => text },
}
for (const [name, value] of Object.entries({ ...globals, window: globalThis })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

type Slot = { value?: unknown; deps?: readonly unknown[] | undefined; ref?: { current: unknown }; clean?: (() => void) | void }
type Instance = { slots: Slot[]; at: number }
type Component = (props: object) => unknown
type Item = { children?: unknown; type?: unknown; key?: string | null; props?: Record<string, unknown> }

let instance: Instance
let dirty = false
let effects: (() => void)[] = []
const slot = () => instance.slots[instance.at++] ??= {}
const same = (a?: readonly unknown[], b?: readonly unknown[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
const hooks = {
  useState(first: unknown) {
    const own = slot()
    if (!('value' in own)) own.value = typeof first === 'function' ? first() : first
    return [own.value, (next: unknown) => {
      const value = typeof next === 'function' ? next(own.value) : next
      if (Object.is(value, own.value)) return
      own.value = value
      dirty = true
    }]
  },
  useRef(first: unknown) { return slot().ref ??= { current: first } },
  useMemo(make: () => unknown, deps?: readonly unknown[]) {
    const own = slot()
    if (!same(own.deps, deps)) Object.assign(own, { value: make(), deps })
    return own.value
  },
  useCallback(run: unknown, deps?: readonly unknown[]) { return hooks.useMemo(() => run, deps) },
  useEffect(run: () => (() => void) | void, deps?: readonly unknown[]) {
    const own = slot()
    if (same(own.deps, deps)) return
    own.deps = deps
    effects.push(() => { own.clean?.(); own.clean = run() })
  },
  useLayoutEffect(run: () => (() => void) | void, deps?: readonly unknown[]) { hooks.useEffect(run, deps) },
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useEffectEvent: (run: unknown) => run,
  useId: () => 'id',
  useContext: (context: { _currentValue: unknown }) => context._currentValue,
}
Object.assign(globalThis, { drivenHooks: hooks })
const REACT = `export * from 'react'\nexport const { ${Object.keys(hooks).join(', ')} } = globalThis.drivenHooks`

registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== 'react' || !context.parentURL?.startsWith(SOURCE.href) || context.parentURL.endsWith('/react.driven.js')) return next(specifier, context)
    return { url: new URL('react.driven.js', import.meta.url).href, format: 'module', shortCircuit: true }
  },
  load(url, context, next) {
    const source = url.endsWith('/react.driven.js') ? REACT : url.endsWith('.css') ? '' : compiled.get(url)
    return source === undefined ? next(url, context) : { format: 'module', shortCircuit: true, source }
  },
})

const isItem = (node: unknown): node is Item => typeof node === 'object' && node !== null && 'props' in node

function* items(node: unknown): Generator<Item> {
  if (Array.isArray(node)) { for (const one of node) yield* items(one); return }
  if (typeof node === 'object' && node !== null && 'containerInfo' in node) { yield* items((node as Item).children); return }
  if (!isItem(node)) return
  yield node
  yield* items(node.props?.['children'])
}

const opened: (() => void)[] = []
after(() => { for (const leave of opened) leave() })

function drive<P extends object>(component: (props: P) => unknown, props: P, inside: readonly string[] = []) {
  const instances = new Map<string, Instance>()
  const draw = (type: Component, given: object, path: string): unknown => {
    const own = instances.get(path) ?? { slots: [], at: 0 }
    instances.set(path, own)
    own.at = 0
    instance = own
    const drawn = type(given)
    if (isItem(drawn) && typeof drawn.type === 'function' && inside.includes(drawn.type.name)) return draw(drawn.type as Component, drawn.props ?? {}, `${path}/${drawn.type.name}`)
    return drawn
  }
  const settle = () => {
    let drawn: unknown
    for (let round = 0; round < 30; round++) {
      dirty = false
      effects = []
      drawn = draw(component as Component, props, component.name)
      for (const run of effects) run()
      if (!dirty) return drawn
    }
    throw new Error('The page keeps drawing itself again')
  }
  const leave = () => {
    for (const { slots } of instances.values()) for (const own of slots) { own.clean?.(); own.clean = undefined }
  }
  opened.push(leave)
  settle()
  return {
    shown: settle,
    leave,
    press(key: string, more: object = {}) {
      settle()
      dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, code: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, ...more }))
      return settle()
    },
  }
}

const { freshState, getState, startStore, update } = await import('../../lib/store.ts')
const areas = await Promise.all(['assist', 'issue', 'issues-list', 'org', 'reviews', 'settings', 'workspace'].map(area => import(new URL(`pages/${area}/data.ts`, SOURCE).href)))

function emptyWorkspace(): { team: string; me: string } {
  startStore(areas)
  const state = freshState({ name: 'Nguyễn Thị Ánh', workspace: 'Xưởng Mộc', email: 'anh@xuongmoc.example' })
  update(state)
  return { team: state.teams[0]!.id, me: state.session.me }
}

const { getRoute, navigate } = await import('../../lib/router.ts')
const { STATUSES } = await import('../../design-system/index.ts')
const { CommandMenu: Palette } = await import('../../design-system/index.ts')
const { CommandMenu } = await import('./CommandMenu.tsx')
const { ProjectSearch } = await import('./ProjectSearch.tsx')

type Press = (event: object) => void
const issues = Array.from({ length: 800 }, (_, i): Issue => ({ id: `FIN-${i + 1}`, team: 'fin', title: `Đặt hàng: bàn ghế ${i + 1}`, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p' }))
const later = () => new Promise(resolve => setTimeout(resolve, 5))

function openMenu(page = drive(CommandMenu, { onClose() {} }, ['WorkspaceMenu', 'CommandMenu'])) {
  const all = () => [...items(page.shown())]
  const find = (role: string) => all().find(item => item.props?.['role'] === role)?.props ?? {}
  const options = () => all().filter(item => item.props?.['role'] === 'option')
  return {
    all, options,
    marked: () => options().flatMap((item, i) => item.props?.['aria-selected'] ? [i] : []),
    chosen: () => all().map(item => item.props?.['activeKey']).find(Boolean),
    type: (value: string) => { (find('combobox')['onChange'] as Press)({ target: { value } }); page.shown() },
    press: (key: string) => { (find('dialog')['onKeyDown'] as Press)({ key, nativeEvent: { isComposing: false }, preventDefault() {}, stopPropagation() {} }); page.shown() },
    point: (i: number) => { (options()[i]!.props!['onMouseMove'] as Press)({}); page.shown() },
  }
}

function menuOf(first: string[], fallback = false) {
  const ran: string[] = []
  let ids = first
  const menu = openMenu(drive(function Shown() {
    return Palette({
      inline: true, open: true, onClose() {},
      items: ids.map(id => ({ id: id.split(' ')[0]!, label: `Kế hoạch ${id}`, onSelect: () => { ran.push(id) } })),
      ...(fallback && { fallback: () => ({ label: 'No results', onSelect: () => { ran.push('Go to Search') } }) }),
    })
  }, {}))
  return { ...menu, ran, becomes: (next: string[]) => { ids = next } }
}

beforeEach(() => {
  navigate('/issues')
  emptyWorkspace()
  update({ issues })
})

test('Enter in the command menu opens the chosen issue also when another issue changes meanwhile', async () => {
  const menu = openMenu()
  menu.type('Open issue')
  menu.press('Enter')
  for (let i = 0; i < 11; i++) menu.press('ArrowDown')
  assert.equal(menu.chosen(), 'FIN-12')
  update(s => ({ issues: s.issues.map(i => i.id === 'FIN-700' ? { ...i, status: 'done' } : i) }))
  menu.press('Enter')
  await later()
  assert.equal(getRoute().path, '/issue/FIN-12')
})

test('Enter in the command menu sets the chosen status also when another issue changes meanwhile', async () => {
  const third = STATUSES[2]!.id
  const statusOf = (id: string) => getState().issues.find(i => i.id === id)?.status
  const choose = async (id: string, meanwhile: () => void) => {
    navigate('/issue/' + id)
    const menu = openMenu()
    menu.type('Change status')
    menu.press('Enter')
    menu.press('ArrowDown')
    menu.press('ArrowDown')
    meanwhile()
    menu.press('Enter')
    await later()
  }
  await choose('FIN-11', () => {})
  assert.equal(statusOf('FIN-11'), third)
  await choose('FIN-12', () => update(s => ({ issues: s.issues.map(i => i.id === 'FIN-700' ? { ...i, status: 'done' } : i) })))
  assert.equal(statusOf('FIN-12'), third)
})

test('the chosen row stays chosen when it moves to another place or its text changes', () => {
  const menu = menuOf(['a', 'b', 'c'])
  menu.press('ArrowDown')
  menu.becomes(['new', 'a', 'c', 'b ✓'])
  assert.deepEqual(menu.marked(), [3])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['b ✓'])
})

test('a row chosen with the pointer stays chosen, also the one that was marked already', () => {
  const menu = menuOf(['a', 'b', 'c'])
  menu.point(0)
  menu.becomes(['new', 'a', 'b', 'c'])
  assert.deepEqual(menu.marked(), [1])
  menu.point(3)
  menu.becomes(['c', 'a'])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['c'])
})

test('when the chosen row goes away, no row is marked and Enter does nothing until the person chooses again', () => {
  for (const [key, first] of [['ArrowDown', 'a'], ['ArrowUp', 'd']] as const) {
    const menu = menuOf(['a', 'b', 'c', 'd'])
    menu.press('ArrowDown')
    menu.becomes(['a', 'c', 'd'])
    assert.deepEqual(menu.marked(), [])
    menu.press('Enter')
    assert.deepEqual(menu.ran, [])
    menu.press(key)
    menu.press('Enter')
    assert.deepEqual(menu.ran, [first])
  }
  const menu = menuOf(['a', 'b', 'c'])
  menu.press('ArrowDown')
  menu.becomes(['a', 'c'])
  menu.type('Kế hoạch c')
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['c'])
})

test('when the chosen row was the last one, Enter does not go to Search until the person chooses it', () => {
  const menu = menuOf(['a', 'b'], true)
  menu.type('Kế hoạch b')
  menu.press('ArrowDown')
  menu.becomes(['a'])
  assert.deepEqual(menu.marked(), [])
  menu.press('Enter')
  assert.deepEqual(menu.ran, [])
  menu.press('ArrowDown')
  assert.deepEqual(menu.marked(), [0])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['Go to Search'])
})

test('of two rows with the same id only one is marked, and none when one of them goes away', () => {
  const menu = menuOf(['a', 'b one', 'b two', 'c'])
  menu.press('ArrowDown')
  menu.press('ArrowDown')
  assert.deepEqual(menu.marked(), [2])
  menu.becomes(['a', 'b two', 'c'])
  assert.deepEqual(menu.marked(), [])
  menu.press('Enter')
  assert.deepEqual(menu.ran, [])
})

test('with nothing chosen, the best match is marked also when it arrives late', () => {
  const menu = menuOf(['do'])
  menu.type('đo')
  assert.deepEqual(menu.marked(), [0])
  menu.becomes(['do', 'đo'])
  assert.deepEqual(menu.marked(), [1])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['đo'])
})

test('the chosen record in the search of a Factory project stays chosen while the kind changes', async () => {
  const record = (key: string, kind: string) => ({ id: key, key, kind, title: `Đặt hàng ${key}`, to: `/${key}`, icon: 'file', words: () => '', lines: () => [], when: () => '', project: 'p', place: 'Xưởng mới', done: false, lead: null, created: '2026-12-01', updated: '2026-12-01' })
  const found = { inside: true, project: 'p', results: null, recent: [], commands: [], shortcuts: [], records: [record('REQ-1', 'Requirement'), record('WO-1', 'Work order'), record('WO-2', 'Work order')] }
  const search = () => openMenu(drive(ProjectSearch, { found: found as unknown as Parameters<typeof ProjectSearch>[0]['found'], onClose() {} }, ['CommandMenu']))
  const pick = (menu: ReturnType<typeof search>, kind: string) => (menu.all().find(item => item.props?.['tabs'])!.props!['onChange'] as (kind: string) => void)(kind)
  navigate('/factory')
  const gone = search()
  gone.press('ArrowDown')
  pick(gone, 'Requirement')
  assert.deepEqual(gone.marked(), [])
  gone.press('Enter')
  await later()
  assert.equal(getRoute().path, '/factory')
  const kept = search()
  kept.press('ArrowDown')
  pick(kept, 'Work order')
  assert.deepEqual(kept.marked(), [0])
  kept.press('Enter')
  await later()
  assert.equal(getRoute().path, '/WO-1')
})
