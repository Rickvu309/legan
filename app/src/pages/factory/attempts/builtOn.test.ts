import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { builtOnLine } from './builtOn.ts'

const line = (why: string, more: { noReport?: true } = {}) => builtOnLine({ builtOn: { attempt: 1, how: 'summary', computer: 'Laptop', why, ...more }, target: { machineName: 'Desk' } as WorkAttempt['target'] }) ?? ''

test('a fault of this computer names this computer and what to do, and not the one with the code', () => {
  for (const [why, step] of [['code_not_kept', /no old file ending in \.lock/], ['legan_unreachable', /Check its internet connection\.$/]] as const) {
    assert.match(line(why), /because Desk couldn’t/)
    assert.match(line(why), step)
    assert.doesNotMatch(line(why), /Laptop/)
  }
})

test('a computer with the code that couldn’t ask Legan is the one that is named', () => {
  assert.equal(line('legan_unreachable_there'), 'Started again from the default branch, with attempt 1’s report, because Laptop couldn’t reach Legan to check the permission.')
})

test('a report that was too long is not said to be there', () => {
  assert.equal(line('disk_full', { noReport: true }), 'Started again from the default branch, because the disk of Desk was full. Attempt 1’s report was too long to pass on.')
})
