import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

test('moving a table row ends a shortcut sequence and leaves F for filters', async () => {
  const page = new EventTarget()
  Object.assign(globalThis, { window: page, Element: class {}, Node: class {} })
  registerHooks({
    load(url, context, nextLoad) {
      if (!url.endsWith('/react/index.js')) return nextLoad(url, context)
      return { format: 'module', shortCircuit: true, source: 'export const useEffect = run => run(), useLayoutEffect = useEffect, useRef = current => ({ current })' }
    },
  })
  const { useHotkey } = await import('./useHotkey.ts')
  const actions: string[] = []
  useHotkey('g f', () => actions.push('Feedback'))
  useHotkey('f', () => actions.push('Filters'))
  const press = (key: string) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key })
    if (key === 'ArrowDown') event.preventDefault()
    page.dispatchEvent(event)
  }
  press('g')
  press('f')
  press('g')
  press('ArrowDown')
  press('f')
  assert.deepEqual(actions, ['Feedback', 'Filters'])
})
