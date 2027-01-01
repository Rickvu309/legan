import assert from 'node:assert/strict'
import test from 'node:test'
import { resendLabel } from '../lib/mailCode/index.ts'
import { codeFailure, startMessage, UNREACHABLE, verifyMessage } from './copy.ts'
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

test('a code that is wrong or too old says how to get a new one, not to try the same code again', () => {
  assert.equal(verifyMessage({ code: 'auth_code_invalid' }), 'The code is wrong or has expired. Check it, or resend the code.')
})

test('a wait before the next email is said in minutes once it is a minute or longer, and never too short', () => {
  const said = (retryAfter?: number) => startMessage({ code: 'auth_rate_limited', ...(retryAfter !== undefined && { retryAfter }) })
  assert.deepEqual([1, 42, 59].map(wait => said(wait)), ['Wait 1 second, then try again.', 'Wait 42 seconds, then try again.', 'Wait 59 seconds, then try again.'])
  assert.deepEqual([60, 61, 2412, 3600].map(wait => said(wait)), ['Wait 1 minute, then try again.', 'Wait 2 minutes, then try again.', 'Wait 41 minutes, then try again.', 'Wait 60 minutes, then try again.'])
  assert.deepEqual([said(), said(0)], ['Wait 1 minute, then try again.', 'Wait 1 minute, then try again.'])
})

test('the button that sends a new code counts in minutes from a minute on, rounded like the sentence', () => {
  assert.deepEqual([0, 1, 59].map(wait => resendLabel(wait)), ['Resend code', 'Resend code in 1s', 'Resend code in 59s'])
  assert.deepEqual([60, 61, 2412].map(wait => resendLabel(wait)), ['Resend code in 1 min', 'Resend code in 2 min', 'Resend code in 41 min'])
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
