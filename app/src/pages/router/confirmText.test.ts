import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeDigits, resendLabel, waitText } from '../../lib/mailCode/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { codeFailed, sendFailed, sentSays } from './confirmText.ts'

const refused = (code: string, status: number, message = '') => new ApiError({ code, status, message })

test('each way a code can fail has its sentence, and only a lost answer offers the same code again', () => {
  assert.deepEqual(codeFailed(refused('auth_code_invalid', 400, 'x')), { says: 'The code is wrong or has expired. Check it, or resend the code.', again: false })
  assert.deepEqual(codeFailed(refused('auth_too_many_tries', 400, 'x')), { says: 'Too many wrong codes. Resend the code to get a new one.', again: false })
  assert.deepEqual(codeFailed(refused('network', 0)), { says: 'Legan can’t be reached right now. Check your connection, then try again.', again: true })
  assert.deepEqual(codeFailed(refused('http_500', 500)), { says: 'Legan couldn’t check the code. Try again.', again: true })
})

test('a mail that isn’t sent and a limit each say what to do', () => {
  assert.equal(sendFailed(refused('mail_failed', 503, 'x')), 'Legan couldn’t send the email. Try again in a minute.')
  assert.equal(sendFailed(refused('auth_rate_limited', 429, 'Too many emails with a code. Try again in 41 minutes.')), 'Too many emails with a code. Try again in 41 minutes.')
})

test('a code sent earlier is named by the browser that asked, because another browser may have asked later', () => {
  assert.equal(sentSays({ sent: true, wait: 60 }, true), null)
  assert.equal(sentSays({ sent: true, wait: 60 }, false), 'New code sent. Use the latest email.')
  assert.equal(sentSays({ sent: false, wait: 42 }, true), 'The last code you asked for in this browser still works. Use that one.')
  assert.equal(sentSays({ sent: false, wait: 42 }, false), 'The last code you asked for in this browser still works. Wait 42 seconds for a new one.')
})

test('a pasted code counts with spaces and words around it, and the wait is said like at the log-in', () => {
  assert.equal(codeDigits(' 123 456\n'), '123456')
  assert.deepEqual([waitText(1), waitText(60), resendLabel(0), resendLabel(59)], ['1 second', '1 minute', 'Resend code', 'Resend code in 59s'])
})
