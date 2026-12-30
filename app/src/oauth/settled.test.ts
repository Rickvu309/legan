import assert from 'node:assert/strict'
import { test } from 'node:test'
import { whenSettled } from './settled.ts'

function pageThat(isSeen: boolean, isFocused: boolean) {
  let now = 1000
  const state = { visibilityState: isSeen ? 'visible' as const : 'hidden' as const, isFocused }
  const page = new EventTarget()
  const document = Object.assign(new EventTarget(), { visibilityState: state.visibilityState as DocumentVisibilityState, hasFocus: () => state.isFocused })
  const settled = whenSettled(Object.assign(page, { document, performance: { now: () => now } }) as unknown as Window)
  return {
    settled,
    press: () => settled.takes(now),
    pressedAt: settled.takes,
    pass: (ms: number) => { now += ms },
    focus: (next: boolean) => { state.isFocused = next; page.dispatchEvent(new Event(next ? 'focus' : 'blur')) },
    see: (next: DocumentVisibilityState) => { document.visibilityState = next; document.dispatchEvent(new Event('visibilitychange')) },
  }
}

test('a press counts once the page has been seen and focused for half a second, and a late one by when it was made', () => {
  const page = pageThat(true, true)
  page.pass(499)
  assert.equal(page.press(), false)
  page.pass(500)
  assert.deepEqual([page.pressedAt(1100), page.press()], [false, true])
  const calm = pageThat(true, true)
  calm.pass(500)
  assert.equal(calm.press(), true)
})

test('fast presses never count, however long they go on, and a calm one after them always does', () => {
  for (const isFocused of [true, false]) {
    const page = pageThat(true, isFocused)
    for (let presses = 0; presses < 50; presses++) {
      assert.equal(page.press(), false)
      page.pass(presses % 2 ? 100 : 399)
    }
    page.pass(400)
    assert.equal(page.press(), true)
  }
})

test('a page opened out of sight or without focus starts to count when the person gets there', () => {
  for (const [isSeen, isFocused] of [[false, false], [true, false], [false, true]] as const) {
    const page = pageThat(isSeen, isFocused)
    page.pass(5000)
    page.see('visible')
    page.focus(true)
    page.pass(499)
    assert.equal(page.press(), false)
    page.pass(500)
    assert.equal(page.press(), true)
  }
})

test('every return to the page starts the half second again', () => {
  const page = pageThat(true, true)
  page.pass(500)
  const leaves = [
    [() => page.focus(false), () => page.focus(true)],
    [() => page.see('hidden'), () => page.see('visible')],
  ] as const
  for (const [leave, comeBack] of leaves) {
    assert.equal(page.press(), true)
    leave()
    page.pass(5000)
    comeBack()
    page.pass(499)
    assert.equal(page.press(), false)
    page.pass(500)
    assert.equal(page.press(), true)
  }
  page.settled.stop()
  page.focus(false)
  assert.equal(page.press(), true)
})

test('without focus the first press never counts, and one made half a second later does, until the person leaves again', () => {
  const page = pageThat(true, false)
  page.pass(5000)
  assert.equal(page.press(), false)
  page.pass(500)
  assert.equal(page.press(), true)
  page.focus(false)
  assert.equal(page.press(), false)
})
