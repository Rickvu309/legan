import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { keepFocus } from './keepFocus.ts'

function page(t: TestContext, overlay = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const frames = new Set<FrameRequestCallback>()
  const changes = new Set<() => void>()
  const body = {}, trigger = {}, other = {}, writing = {}
  const document = Object.assign(new EventTarget(), { body, activeElement: body })
  const reply = { matches: () => false, focus: () => { document.activeElement = reply } }
  const dialog = { isConnected: overlay, contains: (node: object): boolean => node === button || node === other }
  const button = { matches: () => true, closest: () => overlay ? dialog : null }
  const row = {
    closest: () => null, parentElement: { querySelector: () => reply }, isConnected: true,
    contains: (node: object): boolean => node === row || node === trigger || (!overlay && node === button),
  }
  class Observer {
    readonly changed: () => void
    constructor(changed: () => void) { this.changed = changed }
    observe() { changes.add(this.changed) }
    disconnect() { changes.delete(this.changed) }
  }
  const globals = { document, requestAnimationFrame: (fn: FrameRequestCallback) => { frames.add(fn); return fn }, cancelAnimationFrame: (fn: FrameRequestCallback) => frames.delete(fn), MutationObserver: Observer }
  Object.assign(globalThis, globals)
  t.after(() => { for (const key of Object.keys(globals)) Reflect.deleteProperty(globalThis, key) })
  const frame = () => [...frames].forEach(fn => { frames.delete(fn); fn(0) })
  const focus = (node: object) => {
    document.activeElement = node
    document.dispatchEvent(new Event('focusin'))
  }
  const remove = (node: typeof row | typeof dialog) => {
    node.isConnected = false
    if (node.contains(document.activeElement)) document.activeElement = body
    changes.forEach(fn => fn())
    frame()
  }
  document.activeElement = button
  keepFocus(row as unknown as HTMLElement)
  return { document, button, reply, frame, changes, trigger, row, other, writing, focus, close: () => remove(dialog), leave: () => remove(row) }
}

test('a dialog that closes four frames after the row leaves gives focus back to Reply', t => {
  const { document, button, reply, frame, close, leave, changes } = page(t)
  leave()
  for (let i = 0; i < 4; i++) frame()
  assert.equal(document.activeElement, button)
  close()
  assert.equal(document.activeElement, reply)
  assert.equal(changes.size, 0)
})

for (const target of ['row', 'trigger'] as const) {
  test(`focus returns to the ${target} until the server removes the row`, t => {
    const p = page(t)
    p.focus(p.other)
    p.focus(p[target])
    p.close()
    t.mock.timers.tick(200)
    p.frame()
    assert.equal(p.document.activeElement, p[target])
    p.leave()
    assert.equal(p.document.activeElement, p.reply)
    assert.equal(p.changes.size, 0)
  })
}

test('a trigger that stays on the page keeps focus and the watch expires', t => {
  const p = page(t)
  p.focus(p.row)
  p.close()
  assert.equal(p.changes.size, 1)
  t.mock.timers.tick(5000)
  assert.equal(p.changes.size, 0)
  assert.equal(p.document.activeElement, p.row)
  p.leave()
  assert.equal(p.document.activeElement, p.document.body)
})

test('moving to another field cancels the transfer even after blur', t => {
  const p = page(t)
  p.focus(p.writing)
  p.document.activeElement = p.document.body
  p.close()
  p.leave()
  assert.equal(p.document.activeElement, p.document.body)
  assert.equal(p.changes.size, 0)
})

for (const overlay of [true, false]) {
  test(`an action ${overlay ? 'in a menu' : 'inline'} leaves the person typing in another field`, t => {
    const p = page(t, overlay)
    if (overlay) {
      p.focus(p.trigger)
      p.close()
    }
    p.focus(p.writing)
    p.leave()
    assert.equal(p.document.activeElement, p.writing)
    assert.equal(p.changes.size, 0)
  })
}

test('an inline action returns focus to Reply when the row leaves', t => {
  const p = page(t, false)
  p.leave()
  assert.equal(p.document.activeElement, p.reply)
})
