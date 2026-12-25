import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHECKING, MOVED, createHold } from './hold.ts'

function pressed() {
  const said: string[] = []
  const hold = createHold(says => { if (says) said.push(says) })
  return { said, hold }
}

test('a press waits for the check and goes once', () => {
  const { said, hold } = pressed()
  assert.equal(hold.press('page'), true)
  assert.equal(hold.press('page'), false)
  assert.equal(hold.look('page', true), false)
  assert.equal(hold.look('page', false), true)
  assert.equal(hold.look('page', false), false)
  assert.deepEqual(said, [])
})

test('a press on a page that became another one starts nothing and says so, even when the answer came with it', () => {
  for (const checking of [true, false]) {
    const { said, hold } = pressed()
    hold.press('page')
    assert.equal(hold.look('other', checking), false)
    assert.equal(hold.look('page', false), false)
    assert.deepEqual(said, [MOVED])
  }
})

test('a page that is left says so only when a press was waiting', () => {
  const { said, hold } = pressed()
  hold.leave()
  assert.deepEqual(said, [])
  hold.press('page')
  hold.leave()
  assert.equal(hold.look('page', false), false)
  assert.deepEqual(said, [MOVED])
})

test('a press waits ten seconds at most, and a press that went has no limit left', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const late = pressed()
  late.hold.press('page')
  t.mock.timers.tick(9_999)
  assert.deepEqual(late.said, [])
  t.mock.timers.tick(1)
  assert.deepEqual(late.said, [CHECKING])
  assert.equal(late.hold.look('page', false), false)
  assert.equal(late.hold.press('page'), true)
  const { said, hold } = pressed()
  hold.press('page')
  hold.look('page', false)
  t.mock.timers.tick(20_000)
  assert.deepEqual(said, [])
})
