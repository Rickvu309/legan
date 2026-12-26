import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isQuestion } from './asking.ts'

test('a message asks when a question mark is its last sign, whatever closes it', () => {
  for (const text of ['Why did it stop?', 'Why did it stop?!', '(why?)', '“Why?”', '«Why?»', '"Why?" ', "'Why?'", 'Sao nó dừng vậy? 🤔', '为什么？', 'Why?\n\n', 'Why? 🇻🇳 👍🏽 ❤️', 'Can you try again?']) assert.equal(isQuestion(text), true, text)
  for (const text of ['', 'Try again', 'Why did it stop', 'Why? Try again.', 'Why?\nUse the new file', 'https://example.com/?a=1', 'Why?..', 'Why? 1']) assert.equal(isQuestion(text), false, text)
})

test('a long text of any shape is looked at quickly', () => {
  for (const shape of ['?', '? ', '?!', '!', ' ', '? 🤔', '?)', 'why? no']) {
    const from = performance.now()
    isQuestion(`${shape.repeat(200_000 / shape.length)}x`)
    assert.ok(performance.now() - from < 1000, shape)
  }
})
