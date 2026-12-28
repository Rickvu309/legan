import assert from 'node:assert/strict'
import { test } from 'node:test'
import { picturesRule } from './look.ts'

test('an agent that sees only some pictures of an answer is told how many, and one that sees all of them is told nothing', () => {
  assert.equal(picturesRule(null), null)
  assert.match(picturesRule(5) ?? '', /at most 5 slides in one call.*only the first 5 pictures/)
})
