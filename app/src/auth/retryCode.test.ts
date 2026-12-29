import assert from 'node:assert/strict'
import test from 'node:test'
import { codeFailure, UNREACHABLE } from './copy.ts'
import { createAuthApi } from '../lib/remote/auth.ts'

test('Continue offers the same code again only when Legan could not be reached', () => {
  for (const code of ['auth_code_invalid', 'auth_too_many_tries', 'invalid_request', 'unknown']) {
    assert.equal(codeFailure({ code, status: 400 }).retryCode, false)
  }
  assert.equal(codeFailure({ code: 'auth_too_many_tries', status: 429 }).retryCode, false)
  assert.equal(codeFailure({ code: 'unknown', status: 0 }).retryCode, false)
  assert.equal(codeFailure({ code: 'unknown', status: 500 }).retryCode, true)
  assert.equal(codeFailure({ code: 'unknown', status: 503 }).retryCode, true)
  assert.deepEqual(codeFailure({ code: 'network', status: 0 }), { codeError: UNREACHABLE, retryCode: true })
})

test('one press of Continue checks the same code once even if the connection is still down', async () => {
  const sent: (string | undefined)[] = []
  const auth = createAuthApi({ pauseMs: 0, fetch: async (_url, init) => {
    sent.push(init.body)
    throw new TypeError('Offline')
  } })
  const proof = { email: 'person@example.com', code: '123456' }
  await auth.verify(proof)
  assert.equal(sent.length, 2)
  await auth.verify(proof, 'once')
  assert.deepEqual(sent, [sent[0], sent[0], sent[0]])
  await auth.verify(proof, 'once')
  assert.equal(sent.length, 4)
  assert.equal(sent[3], sent[0])
})
