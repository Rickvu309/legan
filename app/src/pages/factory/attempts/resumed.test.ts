import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { resumedLine } from './resumed.ts'

const line = (resumed?: WorkAttempt['resumed']) => resumedLine({ ...(resumed && { resumed }), target: { machineName: 'Desk' } as WorkAttempt['target'] })

test('a build that went on with all its code says nothing', () => assert.equal(line(), null))

test('a build without its code after an answer says why', () => {
  const start = 'After the answer, the build started again without the code from before, because '
  assert.equal(line({ why: 'no_word' }), `${start}Desk didn’t save it in time.`)
  assert.equal(line({ why: 'expired' }), `${start}it was kept for only seven days.`)
  assert.equal(line({ why: 'commit_gone' }), `${start}Desk no longer has it.`)
  assert.equal(line({ why: 'constructor' }), `${start}Desk couldn’t save it.`)
})

test('a build that kept only the older code says what is missing', () => {
  assert.equal(line({ why: 'disk_full', some: true }), 'After the answer, the build went on from the code of an earlier question. Newer code is missing, because the disk of Desk was nearly full.')
})
