import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shownLog } from './log.ts'

test('a log is shown as plain text, without colors, and says what was overwritten or hidden', () => {
  assert.deepEqual(shownLog('\u001b[31mFAIL\u001b[0m kiểm tra\r\n10%\r50%\r100%\r\nbell\u0007\tend\n'), { text: 'FAIL kiểm tra\n100%  [text before this was overwritten]\nbell\\x07\tend', hidden: 0, overwritten: 1 })
})

test('a long log shows its end, where the failure is, and says how much is above', () => {
  const log = shownLog(Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\n'), 3)
  assert.deepEqual(log, { text: 'line 998\nline 999\nline 1000', hidden: 997, overwritten: 0 })
  assert.match(shownLog('x'.repeat(500_000)).text, /^x{2000}… \(498,000 more characters\)$/)
})

test('a failure that a carriage return overwrites is not lost without a word, and direction characters are shown', () => {
  assert.deepEqual(shownLog('FAIL: 3 tests failed\rPASS: every test passed\n'), { text: 'PASS: every test passed  [text before this was overwritten]', hidden: 0, overwritten: 1 })
  assert.equal(shownLog('a\u202eb\u200bc').text, 'a\\u202Eb\\u200Bc')
})
