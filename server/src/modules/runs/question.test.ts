import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aboveQuestion, lastPart, withoutMarker } from './question.ts'

test('what stands above a question holds every other word of the reply and never the marker', () => {
  assert.equal(aboveQuestion('Two ways.\n\nLEGAN_QUESTION: Which one?', 'Which one?'), 'Two ways.')
  assert.equal(aboveQuestion('LEGAN_QUESTION: Which year?\nTwo ways.\n  **LEGAN_QUESTION:** Which month?\nLEGAN_QUESTION: Which one? || A || B\nA costs less.', 'Which one?'), 'Which year?\nTwo ways.\nWhich month?\nA costs less.')
  assert.equal(aboveQuestion('LEGAN_QUESTION: Which one?', 'Which one?'), '')
})

const above = (text: string) => aboveQuestion(`${text}\nLEGAN_QUESTION: Which **date** is right?`, 'Which **date** is right?')

test('the last line above a question goes when it asks the same, and every other line stays', () => {
  for (const again of ['Which date is right?', '**Which date is right?**', '  _Which  date_ is right? ', 'Which date is right?\n\n']) assert.equal(above(`Two dates.\n\n${again}`), 'Two dates.', again)
  assert.equal(above('Which date is right?'), '')
  for (const text of [
    'Which date is right?\nThe flyer says 14 March.',
    'Which date is correct?',
    'Two dates. Which date is right?',
    '- Which date is right?',
    'which date is right?',
  ]) assert.equal(above(text), text)
  assert.equal(above('Which date is right?\nWhich date is right?'), 'Which date is right?', 'only one line goes')
  assert.equal(aboveQuestion('Two dates.\nLEGAN_QUESTION: Which one?\nWhich one?', 'Which one?'), 'Two dates.\nWhich one?', 'what stands below stays')
})

test('a reply that does not ask the question has nothing above it', () => {
  for (const [text, question] of [['Which one?', 'Which one?'], ['It says LEGAN_QUESTION: Which one?', 'Which one?'], ['LEGAN_QUESTION: Which one?', ''], ['LEGAN_QUESTION: Which year?', 'Which one?']] as const) assert.equal(aboveQuestion(text, question), null)
})

test('a text that is too long keeps its end', () => {
  assert.equal(lastPart('abcdefghij', 10), 'abcdefghij')
  assert.equal(lastPart('abcdefghijk', 10), '[…] fghijk')
})

test('a line that says there is no question goes, in every spelling, and every other line stays', () => {
  for (const none of ['', ' none', ' None.', ' no question', ' No questions', ' n/a', ' không', ' Không có.', ' không có câu hỏi'.normalize('NFD'), ' (none)', ' “none”']) {
    for (const [before, after] of [['', ''], ['**', '**'], ['__', '__'], ['`', '`'], ['> ', ''], ['- ', ''], ['* ', '']]) {
      const line = `${before}LEGAN_QUESTION:${none}${after}`
      assert.equal(withoutMarker(`Ready.\n${line}\nThe end.`), 'Ready.\nThe end.', line)
    }
  }
  assert.equal(withoutMarker('LEGAN_QUESTION: None of them?'), 'None of them?')
  for (const text of ['none', 'The line is LEGAN_QUESTION: none', '- none of these']) assert.equal(withoutMarker(text), text)
})
