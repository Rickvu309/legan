import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { askBeforeClosing } from './askBeforeClosing.ts'

function page(t: TestContext) {
  const target = new EventTarget()
  const before = { addEventListener: globalThis.addEventListener, removeEventListener: globalThis.removeEventListener }
  Object.assign(globalThis, { addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target) })
  t.after(() => { Object.assign(globalThis, before) })
  return () => !target.dispatchEvent(new Event('beforeunload', { cancelable: true }))
}

test('closing the page asks only while something is unsaved, and no more once it stopped', t => {
  const closingAsks = page(t)
  let unsaved = false
  const stop = askBeforeClosing(() => unsaved)
  assert.equal(closingAsks(), false)
  unsaved = true
  assert.equal(closingAsks(), true)
  stop()
  assert.equal(closingAsks(), false)
})

test('two that ask do not get in each other’s way', t => {
  const closingAsks = page(t)
  const first = askBeforeClosing(() => true), second = askBeforeClosing(() => true)
  first()
  assert.equal(closingAsks(), true)
  second()
  assert.equal(closingAsks(), false)
})
