import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aboveQuestion, lastPart } from './question.ts'

test('what stands above a question holds every other word of the reply and never the marker', () => {
  assert.equal(aboveQuestion('Two ways.\n\nLEGAN_QUESTION: Which one?', 'Which one?'), 'Two ways.')
  assert.equal(aboveQuestion('LEGAN_QUESTION: Which year?\nTwo ways.\n  **LEGAN_QUESTION:** Which month?\nLEGAN_QUESTION: Which one? || A || B\nA costs less.', 'Which one?'), 'Which year?\nTwo ways.\nWhich month?\nA costs less.')
  assert.equal(aboveQuestion('LEGAN_QUESTION: Which one?', 'Which one?'), '')
})

test('a reply that does not ask the question has nothing above it', () => {
  for (const [text, question] of [['Which one?', 'Which one?'], ['It says LEGAN_QUESTION: Which one?', 'Which one?'], ['LEGAN_QUESTION: Which one?', ''], ['LEGAN_QUESTION: Which year?', 'Which one?']] as const) assert.equal(aboveQuestion(text, question), null)
})

test('a text that is too long keeps its end', () => {
  assert.equal(lastPart('abcdefghij', 10), 'abcdefghij')
  assert.equal(lastPart('abcdefghijk', 10), '[…] fghijk')
})
