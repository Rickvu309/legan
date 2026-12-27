import assert from 'node:assert/strict'
import test from 'node:test'
import { scanSource } from './effect-cleanup.mjs'

test('flags leaked addEventListener, setInterval, and ResizeObserver inside useEffect', () => {
  const bad = `
    useEffect(() => {
      window.addEventListener('resize', onResize)
      setInterval(tick, 1000)
      new ResizeObserver(measure).observe(el)
    }, [])
  `
  const hits = scanSource('app/src/Leaky.tsx', bad)
  assert.equal(hits.length, 3)
  assert.match(hits[0], /effect-listener-leak/)
  assert.match(hits[1], /effect-interval-leak/)
  assert.match(hits[2], /effect-observer-leak/)
})

test('allows cleaned-up listeners, once/signal listeners, intervals, and observers', () => {
  const good = `
    useEffect(() => {
      const controller = new AbortController()
      window.addEventListener('resize', onResize, { signal: controller.signal })
      window.addEventListener('load', onLoad, { once: true })
      const timer = setInterval(tick, 1000)
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => { controller.abort(); clearInterval(timer); observer.disconnect() }
    }, [])
  `
  assert.deepEqual(scanSource('app/src/Clean.tsx', good), [])
})
