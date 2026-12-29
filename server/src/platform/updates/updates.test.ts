import assert from 'node:assert/strict'
import { test } from 'node:test'
import { howItUpdates, needsCommand, untilUpdated } from './updates.ts'

const NEWER = '9.0.0'
const updateCommand = 'curl -fsSL https://legan.app/install.sh | bash'
const WHENS = ['idle', 'idle_or_there', 'idle_retry', 'idle_then_retry', 'idle_begins', 'idle_or_there_begins', 'no_work', 'not_working', 'online', 'order_again'] as const

test('only a computer that says so and has the command needs one', () => {
  assert.equal(needsCommand({ notTaken: { version: NEWER, why: 'needs_command' }, updateCommand }), true)
  assert.equal(needsCommand({ notTaken: { version: NEWER, why: 'needs_command' } }), false, 'no command to show')
  for (const why of ['went_back', 'not_started'] as const) assert.equal(needsCommand({ notTaken: { version: NEWER, why }, updateCommand }), false, why)
  for (const other of [{}, { updateCommand }, { notTaken: { version: NEWER, why: 'a later word' as 'went_back' }, updateCommand }]) assert.equal(needsCommand(other), false)
})

test('a computer that needs a command is never told that it updates by itself, and every other one is told so', () => {
  for (const when of WHENS) {
    assert.match(howItUpdates(when, true), /^The computer’s page in Legan shows the command for the update\./, when)
    assert.doesNotMatch(howItUpdates(when, true), /itself/, when)
    assert.match(howItUpdates(when, false), /itself/, when)
    assert.doesNotMatch(howItUpdates(when, false), /command/, when)
  }
  assert.doesNotMatch(untilUpdated('Desk', true), /itself/)
})
