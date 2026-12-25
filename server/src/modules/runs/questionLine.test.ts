import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withoutMarker, withoutMarkerSoFar } from './question.ts'

test('marks around the words decide nothing about whether a line asks', () => {
  for (const none of ['none', '“None”.', '(no question)', '**không có**', '- n/a', '... none ...', '> none']) assert.equal(withoutMarker(`Ready.\nLEGAN_QUESTION: ${none}`), 'Ready.', none)
  for (const asked of ['none -', 'none >', 'no. question', 'none, or both?', 'Which year (2024 or 2025)?', '“A” or “B”...']) assert.equal(withoutMarker(`Ready.\nLEGAN_QUESTION: ${asked}`), `Ready.\n${asked}`, asked)
})

test('marks before the question marker leave the line a question, and words before it do not', () => {
  for (const before of ['', '**', '- ', '> ', '1) ']) {
    const line = `${before}LEGAN_QUESTION: none`
    assert.equal(withoutMarker(line), before === '1) ' ? line : '', line)
  }
})

test('while a line is still being written, what may still say that there is no question is held back', () => {
  for (const said of ['LEGAN_QUESTION:', 'LEGAN_QUESTION: no', 'LEGAN_QUESTION: (không c']) assert.equal(withoutMarkerSoFar(`Ready.\n${said}`), 'Ready.\n', said)
  assert.equal(withoutMarkerSoFar('Ready.\nLEGAN_QUESTION: Which'), 'Ready.\nWhich')
})
