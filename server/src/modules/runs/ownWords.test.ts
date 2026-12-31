import assert from 'node:assert/strict'
import { test } from 'node:test'
import { typedIn } from './ownWords.ts'
import { LINE_ENDS } from './testing/turns.ts'

const wordsIn = (text: string): string => typedIn(text).trim().replace(/\s+/g, ' ')

test('a quoted line is not the person’s, whatever ends the line before it', () => {
  for (const end of LINE_ENDS) assert.equal(typedIn(`mine${end}> theirs`).includes('theirs'), false, JSON.stringify(end))
  assert.equal(typedIn('a > b\n> quote\nmine'), 'a > b\n\nmine')
})

test('code blocks and web addresses are not words of the person', () => {
  for (const [text, own] of [
    ['use `codex` for it', 'use `codex` for it'],
    ['a\n```toml\nmodel = x\n```\nb', 'a b'],
    ['a\r\n```\r\nx\r\n```\r\nb', 'a b'],
    ['a\n~~~\nx\n```\nx\n~~~\nb', 'a b'],
    ['a\n````\n```\nx\n```\nx\n`````\nb', 'a b'],
    ['a\n```\nx ```\nx\n```\nb', 'a b'],
    ['a\n1. ```\n   x\n   ```\n- ~~~\n  x\n  ~~~\nb', 'a 1. b'],
    ['a\n```\nx\n\nx', 'a'],
    ['a: ```\nx\n```\nb', 'a: b'],
    ['a ```x``` b ````x```x```` c', 'a b c'],
    ['a ```x```` b', 'a'],
    ['okay~~~ a\nb', 'okay~~~ a b'],
    ['a https://example.com/x b HTTP://X.example c', 'a b c'],
    ['a www.example.com www.example.com/x example.com/x?y=@z localhost.test:80/x b', 'a b'],
    ['a [x](https://example.com) b', 'a b'],
    ['use gpt-5.1 or 1.5/2 for ana@example.com, please.', 'use gpt-5.1 or 1.5/2 for ana@example.com, please.'],
  ] as const) assert.equal(wordsIn(text), own, JSON.stringify(text))
})

test('a very long message takes no longer than its length', { timeout: 5000 }, () => {
  for (const part of ['```a', '```a```', 'a.a', 'a:/', '`', '~', '- ', '1. ', ' ']) typedIn(part.repeat(100_000))
})
