import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { load, PROBE } from './bench-app/probe.mjs'

test('a page that loads during navigation keeps its measurements and releases the load timer', async t => {
  const pending = new Set()
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    if (ms === 700) return queueMicrotask(callback)
    const timer = { ms }
    pending.add(timer)
    return timer
  })
  t.mock.method(globalThis, 'clearTimeout', timer => pending.delete(timer))
  const page = new EventEmitter()
  page.send = async method => {
    assert.equal(method, 'Page.navigate')
    page.emit('Page.domContentEventFired')
  }
  page.evaluate = async expression => {
    if (expression === PROBE) return
    if (expression.startsWith('__b.untilShown(')) return 300
    if (expression === '__b.busyAfter(300)') return 315
    return { ttfb: 42, fcp: 120, resources: 8 }
  }
  const sample = await load(page, 'https://example.test/', { path: '/', ready: 'body' })
  assert.deepEqual(sample, { ms: 300, settled: 315, ttfb: 42, fcp: 120, resources: 8 })
  assert.deepEqual([...pending], [])
})
