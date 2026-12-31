import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../../lib/remote/index.ts'
import { failedText, nothingThere } from './hubCalls.ts'

const OWN = 'Legan couldn’t save this limit, so nothing changed. Try again.'
const said = (code: string, status: number, message: string) => failedText(new ApiError({ code, status, message }), OWN)

test('a refusal without a reason from the server says what failed and what to do next', () => {
  assert.equal(said('http_409', 409, 'That didn’t work.'), OWN)
  assert.equal(said('invalid_request', 400, 'Invalid input'), OWN)
  assert.equal(said('http_500', 500, 'Something went wrong on our side. Try again.'), OWN)
})

test('a refusal with a reason says the reason, and a lost connection says so', () => {
  const why = 'Studio is paused in Legan. Resume it, then try again.'
  assert.equal(said('computer_paused', 409, why), why)
  assert.equal(said('network', 0, 'down'), 'Legan can’t be reached right now. Check your connection, then try again.')
})

test('a computer without a hub here, as in a joined workspace, is an answer, and every other refusal stays one', () => {
  const refusal = (status: number) => new ApiError({ code: 'refused', status, message: 'No.' })
  assert.equal(nothingThere(refusal(404)), null)
  for (const status of [0, 403, 409, 500]) assert.throws(() => nothingThere(refusal(status)), { status })
})
