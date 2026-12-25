import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fold } from './fold.ts'

test('folded text has no accents and no capitals, and đ is d', () => {
  assert.equal(fold('Công văn'), 'cong van')
  assert.equal(fold('ĐỖ đỗ'), 'do do')
  assert.equal(fold('Q3 plan, v2'), 'q3 plan, v2')
})

test('folded text is the same for composed and decomposed letters', () => {
  assert.equal(fold('Đường Trần Hưng Đạo'.normalize('NFC')), 'duong tran hung dao')
  assert.equal(fold('Đường Trần Hưng Đạo'.normalize('NFD')), 'duong tran hung dao')
})
