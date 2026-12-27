import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { watchSections } from './watchSections.ts'

const before = Object.getOwnPropertyDescriptors(globalThis)
const NAMES = ['document', 'innerHeight', 'scrollY', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'addEventListener', 'removeEventListener']

afterEach(() => {
  for (const name of NAMES) {
    if (before[name]) Object.defineProperty(globalThis, name, before[name])
    else Reflect.deleteProperty(globalThis, name)
  }
})

function page(tops: Record<string, number>, height: number) {
  const listeners = new Map<string, Set<() => void>>()
  const frames: (() => void)[] = []
  const at = { scrollY: 0 }
  Object.assign(globalThis, {
    innerHeight: 800,
    scrollY: 0,
    document: {
      documentElement: { scrollHeight: height },
      getElementById: (id: string) => id in tops ? { id, getBoundingClientRect: () => ({ top: tops[id]! - at.scrollY }) } : null,
    },
    getComputedStyle: () => ({ scrollMarginTop: '117px' }),
    requestAnimationFrame: (run: () => void) => frames.push(run),
    cancelAnimationFrame: (frame: number) => { frames[frame - 1] = () => {} },
    addEventListener: (type: string, run: () => void) => listeners.set(type, (listeners.get(type) ?? new Set()).add(run)),
    removeEventListener: (type: string, run: () => void) => listeners.get(type)?.delete(run),
  })
  const flush = () => { for (const run of frames.splice(0)) run() }
  return {
    listeners,
    flush,
    scroll(y: number) {
      at.scrollY = y
      Object.assign(globalThis, { scrollY: y })
      for (const run of listeners.get('scroll') ?? []) run()
    },
  }
}

test('the section under the top line is named as the page scrolls, and the last one at the end', () => {
  const { scroll, flush } = page({ install: 300, macos: 900, signin: 1500, help: 2300 }, 2400)
  const named: string[] = []
  watchSections(['install', 'missing', 'macos', 'signin', 'help'], id => named.push(id))
  assert.deepEqual(named, ['install'], 'the first section counts before the reader reaches it')
  for (const [y, id] of [[726, 'install'], [727, 'macos'], [783, 'macos'], [1400, 'signin'], [1600, 'help'], [0, 'install']] as const) {
    scroll(y)
    flush()
    assert.equal(named.at(-1), id, `at ${y}`)
  }
})

test('a page that fits the window names its first section, not its last', () => {
  page({ install: 300, help: 500 }, 800)
  const named: string[] = []
  watchSections(['install', 'help'], id => named.push(id))
  assert.deepEqual(named, ['install'])
})

test('nothing is named after the stop, and a page without the sections is not watched', () => {
  const { listeners, scroll, flush } = page({ install: 300, macos: 900 }, 2400)
  const named: string[] = []
  const stop = watchSections(['install', 'macos'], id => named.push(id))
  scroll(900)
  stop()
  flush()
  scroll(0)
  flush()
  assert.deepEqual(named, ['install'])
  assert.deepEqual([...listeners.values()].map(set => set.size), [0, 0, 0])
  watchSections(['missing'], id => named.push(id))()
  assert.deepEqual([...listeners.values()].map(set => set.size), [0, 0, 0])
  assert.deepEqual(named, ['install'])
})
