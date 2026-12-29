import assert from 'node:assert/strict'
import test from 'node:test'
import { countsLater, newestOf } from './countsLater.ts'

test('the counts of a hub are asked for once after new use, and once more for use that came meanwhile', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let asked = 0
  const { used } = countsLater(() => { asked++ }, 1000)
  t.mock.timers.tick(5000)
  assert.equal(asked, 0)
  used()
  t.mock.timers.tick(999)
  used()
  used()
  assert.equal(asked, 0)
  t.mock.timers.tick(1)
  assert.equal(asked, 1)
  t.mock.timers.tick(999)
  assert.equal(asked, 1)
  t.mock.timers.tick(1)
  assert.equal(asked, 2)
  t.mock.timers.tick(10_000)
  assert.equal(asked, 2)
})

test('a page that was left asks for no counts', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let asked = 0
  const { used, stop } = countsLater(() => { asked++ }, 1000)
  used()
  stop()
  t.mock.timers.tick(5000)
  assert.equal(asked, 0)
})

test('the newest use counts, and a hub nobody used has none', () => {
  assert.equal(newestOf([null, '2026-12-24T10:00:00.000Z', undefined, '2026-12-24T09:00:00.000Z']), '2026-12-24T10:00:00.000Z')
  assert.equal(newestOf([null]), '')
})
