import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../../../lib/remote/index.ts'
import { NotSent } from '../kit/refusal.ts'
import { bulkWords } from './bulkWords.ts'

const refused = new ApiError({ code: 'work_order_building', message: 'WO-1 is already being built.', status: 409 })
const silent = new ApiError({ code: 'network', message: '', status: 0 })

test('several changes at once say how many went through, were left out and got no answer', () => {
  assert.equal(bulkWords('ready', 3, 0, []), '3 marked ready')
  assert.equal(bulkWords('ready', 3, 1, []), '3 marked ready, 1 left out')
  assert.equal(bulkWords('ready', 3, 0, [silent]), '3 marked ready, no answer for 1')
  assert.equal(bulkWords('ready', 3, 0, [refused, silent]), '3 marked ready, 1 left out, no answer for 1')
  assert.equal(bulkWords('ready', 3, 0, [new NotSent()]), '3 marked ready, 1 left out')
})

test('when none went through, one reason is said once and different ones are counted', () => {
  assert.equal(bulkWords('cancel', 0, 2, [refused, refused]), 'WO-1 is already being built.')
  assert.equal(bulkWords('cancel', 0, 0, [silent, new TypeError('unreadable')]), 'No answer from Legan')
  assert.equal(bulkWords('ready', 0, 0, [new NotSent()]), 'Not sent. Try again later.')
  assert.equal(bulkWords('ready', 0, 0, [refused, silent, silent, silent]), 'None marked ready, 1 left out, no answer for 3')
  assert.equal(bulkWords('draft', 0, 0, [silent, refused]), 'None back to draft, 1 left out, no answer for 1')
  assert.equal(bulkWords('cancel', 0, 1, [silent, refused]), 'None canceled, 2 left out, no answer for 1')
})
