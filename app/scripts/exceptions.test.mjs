import assert from 'node:assert/strict'
import test from 'node:test'
import { addDays, MAX_WINDOW_DAYS, validateExceptions } from './exceptions.mjs'

const base = {
  today: '2026-12-21',
  required: ['rule', 'file', 'reason', 'expires', 'approvedBy'],
  file: 'scripts/check-harness.mjs',
  knownRules: new Set(['css/no-raw-hover-color']),
  used: new Set([0]),
}

test('valid exception within one quarter passes', () => {
  const entry = { rule: 'css/no-raw-hover-color', file: 'src/a.css', reason: 'legacy', expires: addDays('2026-12-21', MAX_WINDOW_DAYS), approvedBy: 'alice' }
  assert.deepEqual(validateExceptions([entry], base), [])
})

test('missing fields, expired date, impossible calendar date, window over one quarter, and agent approver fail', () => {
  const entries = [
    { rule: 'css/no-raw-hover-color', file: 'src/a.css' },
    { rule: 'css/no-raw-hover-color', file: 'src/a.css', reason: 'old', expires: '2026-12-20', approvedBy: 'alice' },
    { rule: 'css/no-raw-hover-color', file: 'src/a.css', reason: 'bad', expires: '2027-02-31', approvedBy: 'alice' },
    { rule: 'css/no-raw-hover-color', file: 'src/a.css', reason: 'far', expires: addDays('2026-12-21', MAX_WINDOW_DAYS + 1), approvedBy: 'alice' },
    { rule: 'css/no-raw-hover-color', file: 'src/a.css', reason: 'bot', expires: '2027-01-10', approvedBy: 'claude' },
  ]
  const findings = validateExceptions(entries, { ...base, used: new Set([0, 1, 2, 3, 4]) })
  assert.equal(findings.length, 5)
  assert.match(findings[0].message, /missing reason, expires, approvedBy/)
  assert.match(findings[1].message, /expired on 2026-12-20/)
  assert.match(findings[2].message, /valid YYYY-MM-DD/)
  assert.match(findings[3].message, /more than 92 days ahead/)
  assert.match(findings[4].message, /name the human approver/)
})
