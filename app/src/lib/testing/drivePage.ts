import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after } from 'node:test'
import { transformWithOxc } from 'vite'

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
    if (specifier !== 'react' || !context.parentURL?.startsWith(SOURCE.href) || context.parentURL.includes('/testing/')) return next(specifier, context)
    return { url: new URL('testing/react.driven.js', import.meta.url).href, format: 'module', shortCircuit: true }
  },
  load(url, context, next) {
    const source = url.endsWith('/react.driven.js') ? REACT : url.endsWith('.css') ? '' : compiled.get(url)
    return source === undefined ? next(url, context) : { format: 'module', shortCircuit: true, source }
  },
})

const isItem = (node: unknown): node is Item => typeof node === 'object' && node !== null && 'props' in node

export function* items(node: unknown): Generator<Item> {
  if (Array.isArray(node)) { for (const one of node) yield* items(one); return }
  if (typeof node === 'object' && node !== null && 'containerInfo' in node) { yield* items((node as Item).children); return }
  if (!isItem(node)) return
  yield node
  yield* items(node.props?.['children'])
}

const opened: (() => void)[] = []
after(() => { for (const leave of opened) leave() })

export function drive<P extends object>(component: (props: P) => unknown, props: P, inside: readonly string[] = []) {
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

const { freshState, startStore, update } = await import('../store.ts')
const areas = await Promise.all(['assist', 'issue', 'issues-list', 'org', 'reviews', 'settings', 'workspace'].map(area => import(new URL(`pages/${area}/data.ts`, SOURCE).href)))

export function emptyWorkspace(): { team: string; me: string } {
  startStore(areas)
  const state = freshState({ name: 'Nguyễn Thị Ánh', workspace: 'Xưởng Mộc', email: 'anh@xuongmoc.example' })
  update(state)
  return { team: state.teams[0]!.id, me: state.session.me }
}
