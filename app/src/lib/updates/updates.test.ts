import assert from 'node:assert/strict'
import { test } from 'node:test'
import { howItUpdates, howTheyUpdate } from './updates.ts'

const NEEDS = { notTaken: { version: '9.0.0', why: 'needs_command' as const }, updateCommand: 'curl -fsSL https://legan.app/install.sh | bash' }
const WHENS = ['compares', 'no_work', 'ask_again', 'its_accounts', 'its_accounts_here', 'your_accounts', 'hub_buttons', 'asks_the_mac', 'next_version'] as const

test('a computer that needs a command is never said to update by itself, and every other one is', () => {
  for (const when of WHENS) {
    assert.match(howItUpdates(when, NEEDS), when === 'its_accounts_here' ? /^Run the command for the update on that computer,/ : /The computer’s page shows the command for (the update|it)\./, when)
    assert.doesNotMatch(howItUpdates(when, NEEDS), /itself/, when)
    for (const other of [undefined, {}, { notTaken: NEEDS.notTaken }, { ...NEEDS, notTaken: { version: '9.0.0', why: 'went_back' as const } }, { ...NEEDS, notTaken: { version: '9.0.0', why: 'a later word' as 'went_back' } }]) {
      assert.match(howItUpdates(when, other), /itself/, when)
      assert.doesNotMatch(howItUpdates(when, other), /command/, when)
    }
  }
})

test('a computer that isn’t in the reader’s list is only said to need an update, and nothing is promised', () => {
  assert.deepEqual((['compares', 'no_work', 'ask_again'] as const).map(when => howItUpdates(when, null)), ['It can compare there once it is updated.', 'It works there once Legan on that computer is updated.', 'A new question can read it once Legan there is updated.'])
})

test('several computers are sent to their pages as soon as one of them needs a command', () => {
  assert.equal(howTheyUpdate([{}, {}]), howItUpdates('your_accounts', {}))
  assert.equal(howTheyUpdate([NEEDS]), howItUpdates('your_accounts', NEEDS))
  for (const several of [[NEEDS, NEEDS], [NEEDS, {}], [{}, NEEDS]]) assert.equal(howTheyUpdate(several), 'Each computer’s page says how it updates. After the update, your accounts show here.')
})
