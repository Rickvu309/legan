import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cutTitle, titleTooLong } from './titles.ts'

test('a title that Legan writes fits the limit with its ending whole, and a shorter one stays as it is', () => {
  assert.equal(cutTitle('Memo', ' copy'), 'Memo copy')
  assert.equal(cutTitle('a'.repeat(500)), 'a'.repeat(500))
  assert.equal(cutTitle('a'.repeat(501)), `${'a'.repeat(499)}…`)
  assert.equal(cutTitle('a'.repeat(500), ' (copy)'), `${'a'.repeat(492)}… (copy)`)
  assert.equal(cutTitle(`${'a'.repeat(498)}😀!`), `${'a'.repeat(498)}…`)
})

test('a field says when a title is too long, and says nothing for a longer title that is already stored', () => {
  const long = 'a'.repeat(501)
  assert.equal(titleTooLong('a'.repeat(500)), null)
  assert.equal(titleTooLong(` ${'a'.repeat(500)} `), null)
  assert.equal(titleTooLong(long), 'This title is too long to save. The most is 500 characters.')
  assert.equal(titleTooLong(long, 'Memo', 'name'), 'This name is too long to save. The most is 500 characters.')
  assert.equal(titleTooLong(long, long), null)
  assert.equal(titleTooLong(`${long}b`, long), 'This title is too long to save. The most is 500 characters.')
})
