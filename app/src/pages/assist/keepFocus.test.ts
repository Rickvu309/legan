import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { keepFocus } from './keepFocus.ts'

function page(t: TestContext, inDialog = true) {
  const frames: FrameRequestCallback[] = []
  const changes = new Set<() => void>()
  const body = {}
  const dialog = { isConnected: true }
  const button = { matches: () => true, closest: () => inDialog ? dialog : null }
  const document = Object.assign(new EventTarget(), { body, activeElement: button as object })
  const reply = { matches: () => false, focus: () => { document.activeElement = reply } }
  const parentElement = { querySelector: () => reply }
  const gone = { closest: () => null, parentElement } as unknown as HTMLElement
  class Observer {
    readonly changed: () => void
    constructor(changed: () => void) { this.changed = changed }
    observe() { changes.add(this.changed) }
    disconnect() { changes.delete(this.changed) }
  }
  const globals = { document, requestAnimationFrame: (fn: FrameRequestCallback) => frames.push(fn), MutationObserver: Observer }
  Object.assign(globalThis, globals)
  t.after(() => { for (const key of Object.keys(globals)) Reflect.deleteProperty(globalThis, key) })
  const frame = () => frames.splice(0).forEach(fn => fn(0))
  const close = () => {
    dialog.isConnected = false
    if (document.activeElement === button) document.activeElement = body
    changes.forEach(fn => fn())
    frame()
  }
  keepFocus(gone)
  return { document, button, reply, frame, close, changes, gone }
}

test('a dialog that closes four frames later gives focus back to Reply', t => {
  const { document, button, reply, frame, close, changes } = page(t)
  for (let i = 0; i < 4; i++) frame()
  assert.equal(document.activeElement, button)
  close()
  assert.equal(document.activeElement, reply)
  assert.equal(changes.size, 0)
})

test('the person can move focus while the dialog closes', t => {
  const { document, frame, close, changes } = page(t)
  frame()
  const writing = {}
  document.activeElement = writing
  document.dispatchEvent(new Event('focusin'))
  close()
  assert.equal(document.activeElement, writing)
  assert.equal(changes.size, 0)
})

test('moving to another field before the first frame cancels the transfer even after blur', t => {
  const { document, close } = page(t)
  document.activeElement = {}
  document.dispatchEvent(new Event('focusin'))
  document.activeElement = document.body
  close()
  assert.equal(document.activeElement, document.body)
})

test('an inline action only restores focus when nothing else took it', t => {
  const { document, reply, close } = page(t, false)
  close()
  assert.equal(document.activeElement, reply)
})

test('an inline action leaves the person typing in another field', t => {
  const { document, frame } = page(t, false)
  const writing = {}
  document.activeElement = writing
  frame()
  assert.equal(document.activeElement, writing)
})

test('a closing menu returns focus to its trigger just before the trigger disappears', t => {
  const { document, gone, reply, close } = page(t)
  document.activeElement = gone
  document.dispatchEvent(new Event('focusin'))
  document.activeElement = document.body
  close()
  assert.equal(document.activeElement, reply)
})
