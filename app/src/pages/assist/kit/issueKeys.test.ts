import assert from 'node:assert/strict'
import { test } from 'node:test'
import { splitKeys } from './issueKeys.ts'

const keysIn = (text: string) => splitKeys(text).filter((_, i) => i % 2)

test('a prompt splits into plain text and issue keys, and joins back to the same text', () => {
  const text = 'Sum up HAR-2, then (T5-104). ADV-12: done'
  assert.deepEqual(splitKeys(text), ['Sum up ', 'HAR-2', ', then (', 'T5-104', '). ', 'ADV-12', ': done'])
  assert.equal(splitKeys(text).join(''), text)
  assert.deepEqual(splitKeys('No key here'), ['No key here'])
})

test('short names shaped like an issue key are kept whole too', () => {
  assert.deepEqual(keysIn('COVID-19 notes in UTF-8 for GPT-6'), ['COVID-19', 'UTF-8', 'GPT-6'])
})

test('a long run of letters and digits is not a key, so it can still break', () => {
  assert.deepEqual(keysIn('ABCDEFGHIJKLMNOPQRSTUVWXYZ-2'), [])
  assert.deepEqual(keysIn('HAR-12345678901234567890'), [])
  assert.deepEqual(keysIn('HAR-2-BAOCAOTAICHINHQUY4'), [])
})

test('dates, ranges and longer words are left as they are', () => {
  assert.deepEqual(keysIn('2026-12-18, 10-12, HAR-2b, xHAR-2, ĐHAR-2, re-2'), [])
})
