import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ConnectionCheck } from '../../../../shared/index.ts'
import { allProved } from './otherComputerChecks.ts'

const line = (state?: ConnectionCheck['state'], newest = true) => ({ connection: { mayCheck: true, text: null, check: state ? { state, newest, text: '', at: null } : null } })

test('what Legan can’t see is left out only when every line has a new check with a clear result', () => {
  for (const lines of [[line('reachable')], [line('fails')], [line('reachable'), line('fails')]]) assert.equal(allProved(lines), true)
  for (const open of [line(), line('checking'), line('unsure'), line('reachable', false), line('fails', false), {}]) {
    assert.equal(allProved([open]), false)
    assert.equal(allProved([line('reachable'), open]), false)
  }
  assert.equal(allProved([]), false)
  assert.equal(allProved(undefined), false)
})
