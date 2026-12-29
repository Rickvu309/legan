import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { KeyboardEvent } from 'react'
import { sendsMessage, typesByTouch } from './sendKey.ts'

const press = (keys: object = {}) => ({ key: 'Enter', keyCode: 13, shiftKey: false, metaKey: false, ctrlKey: false, nativeEvent: { isComposing: false }, ...keys }) as unknown as KeyboardEvent

function screen(t: TestContext, touch: boolean) {
  const now = { touch }
  const real = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  Object.defineProperty(globalThis, 'matchMedia', { configurable: true, value: (query: string) => ({ matches: query === '(pointer: coarse)' && now.touch }) })
  t.after(() => { if (real) Object.defineProperty(globalThis, 'matchMedia', real); else Reflect.deleteProperty(globalThis, 'matchMedia') })
  return now
}

test('Return on a desktop sends, Shift and Return starts a new line', t => {
  screen(t, false)
  assert.equal(sendsMessage(press()), true)
  assert.equal(sendsMessage(press({ shiftKey: true })), false)
  assert.equal(sendsMessage(press({ key: 'a' })), false)
})

test('Return on a touch keyboard starts a new line', t => {
  screen(t, true)
  assert.equal(typesByTouch(), true)
  assert.equal(sendsMessage(press()), false)
})

test('the kind of screen is asked at the key press', t => {
  const now = screen(t, false)
  assert.equal(sendsMessage(press()), true)
  now.touch = true
  assert.equal(sendsMessage(press()), false)
  now.touch = false
  assert.equal(sendsMessage(press()), true)
})

test('Command or Control with Return sends everywhere', t => {
  const now = screen(t, false)
  for (const touch of [false, true]) {
    now.touch = touch
    for (const keys of [{ metaKey: true }, { ctrlKey: true }]) {
      assert.equal(sendsMessage(press(keys)), true)
      assert.equal(sendsMessage(press(keys), false), true)
    }
  }
  assert.equal(sendsMessage(press(), false), false)
})

test('the Return that ends a Vietnamese word sends nothing', t => {
  screen(t, false)
  assert.equal(sendsMessage(press({ nativeEvent: { isComposing: true } })), false)
  assert.equal(sendsMessage(press({ keyCode: 229 })), false)
  assert.equal(sendsMessage(press({ keyCode: 229, metaKey: true })), false)
})
