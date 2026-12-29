import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { PlansLeft } from '../../../../shared/index.ts'
import { followLeft, planCalls } from './planLeft.ts'

const MINUTE = 60_000

function openPage(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true })
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'document', before)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  const answer: PlansLeft = { plans: [] }
  const asked = t.mock.method(planCalls, 'left', async () => answer)
  const shown: unknown[] = []
  const show = (state: 'visible' | 'hidden') => {
    page.visibilityState = state
    page.dispatchEvent(new Event('visibilitychange'))
  }
  return { asks: () => asked.mock.callCount(), shown, show, follow: () => followLeft(left => void shown.push(left)), wait: (ms: number) => t.mock.timers.tick(ms) }
}

test('an open page asks what is left when it opens and every five minutes', async t => {
  const page = openPage(t)
  page.follow()
  assert.equal(page.asks(), 1)
  page.wait(5 * MINUTE - 1)
  assert.equal(page.asks(), 1)
  page.wait(1)
  assert.equal(page.asks(), 2)
  page.wait(5 * MINUTE)
  assert.equal(page.asks(), 3)
  await Promise.resolve()
  assert.equal(page.shown.length, 3)
})

test('a hidden page asks nothing, and asks once when it is seen again', t => {
  const page = openPage(t)
  page.follow()
  page.wait(4 * MINUTE)
  page.show('hidden')
  page.wait(60 * MINUTE)
  assert.equal(page.asks(), 1)
  page.show('visible')
  assert.equal(page.asks(), 2)
  page.wait(5 * MINUTE - 1)
  assert.equal(page.asks(), 2)
  page.wait(1)
  assert.equal(page.asks(), 3)
})

test('the five minutes start over when the page asks for another reason', t => {
  const page = openPage(t)
  const stop = page.follow()
  page.wait(4 * MINUTE)
  page.show('visible')
  assert.equal(page.asks(), 2)
  page.wait(4 * MINUTE)
  stop()
  page.follow()
  assert.equal(page.asks(), 3)
  page.wait(5 * MINUTE - 1)
  assert.equal(page.asks(), 3)
  page.wait(1)
  assert.equal(page.asks(), 4)
})

test('a closed page asks nothing more and shows no late answer', async t => {
  const page = openPage(t)
  page.follow()()
  await Promise.resolve()
  page.wait(60 * MINUTE)
  page.show('visible')
  assert.equal(page.asks(), 1)
  assert.deepEqual(page.shown, [])
})
