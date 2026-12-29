import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nameProblem, slugProblem } from './index.ts'

test('a workspace name has 1 to 64 characters', () => {
  assert.equal(nameProblem(''), 'Enter a workspace name')
  assert.equal(nameProblem('T'), '')
  assert.equal(nameProblem('T'.repeat(64)), '')
  assert.equal(nameProblem('T'.repeat(65)), 'Use a name of 64 characters or fewer.')
})

test('a workspace name with nothing to see is no name', () => {
  for (const name of ['\u200b', '\u200b \u2060', '\u2800', '\u3164', '\u202e']) assert.equal(nameProblem(name), 'Enter a workspace name', JSON.stringify(name))
  for (const name of ['Á', '漢', '🌊', '.']) assert.equal(nameProblem(name), '', name)
})

test('a workspace address has 3 to 32 characters and starts and ends with a letter or number', () => {
  for (const slug of ['abc', 'a1-b2', 'x'.repeat(32)]) assert.equal(slugProblem(slug), '', slug)
  for (const slug of ['', 'ab', 'x'.repeat(33), '-abc', 'abc-', 'Abc', 'a b c']) {
    assert.equal(slugProblem(slug), 'Use 3 to 32 lowercase letters, numbers or hyphens, starting and ending with a letter or number.', slug)
  }
})
