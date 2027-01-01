import assert from 'node:assert/strict'
import { test } from 'node:test'

test('touch skips field focus while a key or mouse restores it on the same screen', async () => {
  const page = Object.assign(new EventTarget(), { documentElement: { dataset: {} } })
  Object.assign(globalThis, { document: page, window: page, matchMedia: () => ({ matches: true }) })
  const { isViaTouch } = await import('./modality.ts')
  const press = (pointerType: string) => page.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType }))
  press('touch')
  assert.equal(isViaTouch(), true)
  page.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }))
  assert.equal(isViaTouch(), false)
  press('touch')
  assert.equal(isViaTouch(), true)
  press('pen')
  assert.equal(isViaTouch(), true)
  press('mouse')
  assert.equal(isViaTouch(), false)
  press('')
  assert.equal(isViaTouch(), true)
})
