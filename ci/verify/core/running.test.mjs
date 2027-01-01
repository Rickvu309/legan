import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRunning } from './running.mjs'

const LONGEST = 4000

test('a request of the open page counts until it ends or has run for the longest time', () => {
  const running = createRunning()
  running.sent('page', 'one', 0)
  running.opened('one')
  assert.equal(running.isBusy(10, LONGEST), true)
  running.ended('page')
  assert.equal(running.isBusy(10, LONGEST), false)
  running.sent('slow', 'one', 20)
  assert.equal(running.isBusy(3000, LONGEST), true)
  assert.equal(running.isBusy(4020, LONGEST), false)
})

test('a request of a page that was left no longer counts, also when it is heard of late', () => {
  const running = createRunning()
  running.opened('one')
  running.sent('old', 'one', 0)
  running.sent('page', 'two', 5)
  running.opened('two')
  running.ended('page')
  assert.equal(running.isBusy(10, LONGEST), false)
  running.sent('late', 'one', 11)
  assert.equal(running.isBusy(12, LONGEST), false)
  running.sent('own', 'two', 13)
  assert.equal(running.isBusy(14, LONGEST), true)
})

test('a page that was left with nothing running does not count when its last request is heard of late', () => {
  const running = createRunning()
  running.opened('one')
  running.opened('two')
  running.sent('late', 'one', 5)
  assert.equal(running.isBusy(6, LONGEST), false)
  running.sent('own', 'two', 7)
  assert.equal(running.isBusy(8, LONGEST), true)
})

test('a page that comes back counts again, and so does a frame inside the open page', () => {
  const running = createRunning()
  running.sent('old', 'one', 0)
  running.opened('two')
  running.opened('one')
  running.sent('again', 'one', 5)
  assert.equal(running.isBusy(6, LONGEST), true)
  running.ended('again')
  running.sent('inside', 'frame', 7)
  assert.equal(running.isBusy(8, LONGEST), true)
})
