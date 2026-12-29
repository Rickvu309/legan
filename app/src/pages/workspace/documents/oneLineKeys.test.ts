import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bareEnter, enterAddsNoLine, leavesField, oneLine } from './oneLineKeys.ts'

type Press = Parameters<typeof enterAddsNoLine>[0] & { prevented: boolean }

const press = (mods: Partial<Press> = {}, key = 'Enter') => {
  const e: Press = { key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, prevented: false, preventDefault: () => {}, ...mods }
  e.preventDefault = () => { e.prevented = true }
  return e
}
const prevented = (e: Press) => (enterAddsNoLine(e), e.prevented)

test('a plain Enter adds no line', () => assert.equal(prevented(press()), true))
test('Shift+Enter adds no line', () => assert.equal(prevented(press({ shiftKey: true })), true))
test('Ctrl+Enter passes through to app shortcuts', () => assert.equal(prevented(press({ ctrlKey: true })), false))
test('Cmd+Enter passes through to app shortcuts', () => assert.equal(prevented(press({ metaKey: true })), false))
test('Cmd+Shift+Enter passes through to app shortcuts', () => assert.equal(prevented(press({ metaKey: true, shiftKey: true })), false))
test('Enter that finishes an IME word is left to the IME', () => assert.equal(prevented(press({ isComposing: true })), false))
test('React events are read through nativeEvent', () => {
  assert.equal(prevented(press({ nativeEvent: { isComposing: true } })), false)
  assert.equal(prevented(press({ nativeEvent: { isComposing: false } })), true)
})
test('other keys are left alone', () => assert.equal(prevented(press({}, 'a')), false))

test('only a bare Enter moves on', () => {
  assert.equal(bareEnter(press()), true)
  for (const mods of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) assert.equal(bareEnter(press(mods)), false, JSON.stringify(mods))
  assert.equal(bareEnter(press({}, 'Tab')), false)
})

test('oneLine turns line breaks into spaces', () => assert.equal(oneLine('a\nb\r\nc'), 'a b c'))

test('Escape leaves a field of a document, but not while a word is being composed or when it already did something', () => {
  const escape = { key: 'Escape', keyCode: 27, defaultPrevented: false, nativeEvent: { isComposing: false } }
  assert.equal(leavesField(escape), true)
  assert.equal(leavesField({ ...escape, nativeEvent: { isComposing: true } }), false)
  assert.equal(leavesField({ ...escape, keyCode: 229 }), false)
  assert.equal(leavesField({ ...escape, defaultPrevented: true }), false)
  assert.equal(leavesField({ ...escape, key: 'Enter' }), false)
})
