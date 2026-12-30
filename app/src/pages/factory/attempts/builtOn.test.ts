import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { builtOnLine } from './builtOn.ts'

const line = (why: string) => builtOnLine({ builtOn: { attempt: 1, how: 'summary', computer: 'Laptop', why }, target: { machineName: 'Desk' } as WorkAttempt['target'] }) ?? ''

test('a fault of this computer names this computer and what to do, and not the one with the code', () => {
  for (const [why, step] of [['code_not_kept', /no old file ending in \.lock/], ['legan_unreachable', /Check its internet connection\.$/]] as const) {
    assert.match(line(why), /because Desk couldn’t/)
    assert.match(line(why), step)
    assert.doesNotMatch(line(why), /Laptop/)
  }
})
