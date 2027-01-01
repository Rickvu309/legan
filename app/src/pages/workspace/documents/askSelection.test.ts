import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { transformWithOxc } from 'vite'

const PART = new URL('./AskSelection.tsx', import.meta.url).href
const { code } = await transformWithOxc(readFileSync(new URL(PART), 'utf8'), new URL(PART).pathname, { jsx: { runtime: 'automatic', development: false } })
const DESIGN_SYSTEM = 'export const Button = () => null, Tooltip = () => null'

registerHooks({
  load(url, context, nextLoad) {
    const source = url === PART ? code : url.endsWith('/design-system/index.ts') ? DESIGN_SYSTEM : undefined
    return source === undefined ? nextLoad(url, context) : { format: 'module', shortCircuit: true, source }
  },
})
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const { AskSelection } = await import('./AskSelection.tsx')

const SENTENCE = 'Doanh thu tháng 1 tăng 4,5 %'

const phase = (type: string, capture: unknown) => capture === true ? type + ' on the way down' : type

function listening() {
  const heard = new Map<string, Set<(event: object) => void>>()
  return {
    addEventListener: (type: string, fn: (event: object) => void, capture: unknown = false) => {
      const at = phase(type, capture)
      heard.set(at, (heard.get(at) ?? new Set()).add(fn))
    },
    removeEventListener: (type: string, fn: (event: object) => void, capture: unknown = false) => { heard.get(phase(type, capture))?.delete(fn) },
    fire: (type: string) => { for (const fn of heard.get(type) ?? []) fn({ type, target: {} }) },
    count: () => [...heard.values()].reduce((sum, fns) => sum + fns.size, 0),
  }
}

function open(t: TestContext) {
  const page = listening()
  const text = listening()
  const view = listening()
  const drawn: { style: { top?: string } }[] = []
  let scrolled = 0
  const document = { ...page, nodeType: 9, activeElement: null, body: null, createElement: (tag: string) => ({ nodeType: 1, tagName: tag, style: {}, setAttribute() {}, appendChild() {} }) }
  const window = { ...view, document, HTMLIFrameElement: class {} }
  const box = () => ({ top: 100 - scrolled, left: 0, bottom: 120 - scrolled, width: 300, height: 20 })
  const node = { nodeType: 3, parentElement: { closest: () => ({ dataset: { block: 'line' } }) } }
  const range = { startContainer: node, endContainer: node, startOffset: 0, endOffset: SENTENCE.length, toString: () => SENTENCE, getClientRects: () => [box()], getBoundingClientRect: box, cloneRange: () => range }
  const root = { ...text, parentElement: null, contains: () => true, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: -scrolled, left: 0, width: 390 }) }
  const globals = {
    document, window, Node: { ELEMENT_NODE: 1 },
    addEventListener: view.addEventListener, removeEventListener: view.removeEventListener,
    getSelection: () => ({ rangeCount: 1, isCollapsed: false, getRangeAt: () => range }),
    requestAnimationFrame: (run: () => void) => { run(); return 1 },
  }
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, value })
  const place = {
    ...listening(), nodeType: 1, tagName: 'DIV', ownerDocument: document,
    appendChild: (el: (typeof drawn)[number]) => { drawn.push(el) },
    removeChild: (el: (typeof drawn)[number]) => { drawn.splice(drawn.indexOf(el), 1) },
  }
  const react = createRoot(place as unknown as Element)
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    act(() => react.unmount())
  }
  t.after(() => {
    close()
    for (const name of Object.keys(globals)) Reflect.deleteProperty(globalThis, name)
  })
  const before = [page, text, view].map(at => at.count())
  act(() => react.render(createElement(AskSelection, { root: { current: root as unknown as HTMLElement }, onAsk() {} })))
  return {
    close,
    shown: () => drawn.length === 1,
    top: () => drawn[0]?.style.top,
    scrollTo: (top: number) => { scrolled = top },
    scrollEnds: () => act(() => page.fire(phase('scrollend', true))),
    select: () => act(() => page.fire('selectionchange')),
    press: () => act(() => text.fire('pointerdown')),
    letGo: () => act(() => page.fire('pointerup')),
    scrolls: () => act(() => page.fire('pointercancel')),
    left: () => [page, text, view].map((at, i) => at.count() - before[i]!),
  }
}

test('Ask Legan comes back when a mouse press on the selected text ends', t => {
  const page = open(t)
  page.select()
  assert.equal(page.shown(), true)
  page.press()
  assert.equal(page.shown(), false)
  page.letGo()
  assert.equal(page.shown(), true)
})

test('Ask Legan comes back when a finger on the text turns into a scroll', t => {
  const page = open(t)
  page.select()
  page.press()
  page.scrolls()
  assert.equal(page.shown(), true)
})

test('Ask Legan follows the ends of the selection after a scroll', t => {
  const page = open(t)
  page.select()
  page.press()
  page.scrolls()
  page.select()
  assert.equal(page.shown(), true)
})

test('Ask Legan moves below the sentence when a mouse wheel leaves it at the top edge', t => {
  const page = open(t)
  page.select()
  assert.equal(page.top(), '70px')
  page.scrollTo(90)
  page.scrollEnds()
  assert.equal(page.top(), '126px')
})

test('Ask Legan moves below the sentence when a finger leaves it at the top edge', t => {
  const page = open(t)
  page.select()
  page.press()
  page.scrolls()
  assert.equal(page.top(), '70px')
  page.scrollTo(90)
  page.scrollEnds()
  assert.equal(page.top(), '126px')
})

test('Ask Legan stops listening when the document closes', t => {
  const page = open(t)
  page.select()
  page.close()
  assert.deepEqual(page.left(), [0, 0, 0])
})
