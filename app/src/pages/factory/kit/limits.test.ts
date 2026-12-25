import assert from 'node:assert/strict'
import { test } from 'node:test'
import { noteTooLong } from './limits.ts'

test('a note is too long only above what the server keeps, without the space around it', () => {
  assert.equal(noteTooLong(` ${'a'.repeat(20_000)}\n`), null)
  assert.equal(noteTooLong('a'.repeat(20_001)), 'This is too long to save. The most is 20,000 characters.')
})
