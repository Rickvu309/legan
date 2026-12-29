import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indentLines, replaceText } from './codeEdit.ts'

const marked = ({ text, start, end }: { text: string; start: number; end: number }) =>
  start === end ? `${text.slice(0, start)}|${text.slice(start)}` : `${text.slice(0, start)}[${text.slice(start, end)}]${text.slice(end)}`

function shifted(from: string, outdent = false) {
  const caret = from.indexOf('|')
  if (caret >= 0) return marked(indentLines(from.slice(0, caret) + from.slice(caret + 1), caret, caret, outdent))
  const start = from.indexOf('['), end = from.indexOf(']') - 1
  return marked(indentLines(from.replace(/[[\]]/g, ''), start, end, outdent))
}

test('the selected lines move two spaces in and back out, and the selection stays on the same words', () => {
  const plain = 'one\nt[wo\n\nthree\n]four', moved = 'one\n  t[wo\n\n  three\n]four'
  assert.equal(shifted(plain), moved)
  assert.equal(shifted(moved, true), plain)
  assert.equal(shifted('[one]'), '[  one]')
  assert.equal(shifted('a [word] here'), '  a [word] here')
})

test('a line that only touches the end of the selection stays, and an empty line gets no spaces', () => {
  assert.equal(shifted('[one\n]two'), '[  one\n]two')
  assert.equal(shifted('[one\n\n  \ntwo]'), '[  one\n\n  \n  two]')
})

test('moving out takes two spaces, one space or one tab, and never a letter', () => {
  assert.equal(shifted('[    a\n  b\n c\n\td\ne]', true), '[  a\nb\nc\nd\ne]')
  assert.equal(shifted('[one]', true), '[one]')
})

test('Shift+Tab without a selection moves the line of the caret out', () => {
  assert.equal(shifted('one\n    tw|o', true), 'one\n  tw|o')
  assert.equal(shifted('  |two\nthree', true), '|two\nthree')
  assert.equal(shifted('one\n|  two', true), 'one\n|two')
  assert.equal(shifted('one\n | two', true), 'one\n|two')
  assert.equal(shifted('one\n  |', true), 'one\n|')
  assert.equal(shifted('one\n|two', true), 'one\n|two')
})

test('pasted code takes the place of the selection as it is, with the caret after it', () => {
  const snippet = '\t</pre><item> &lt; 50\n\n  last\n'
  assert.deepEqual(replaceText('left old right', 5, 8, snippet), { text: `left ${snippet} right`, start: 5 + snippet.length, end: 5 + snippet.length })
  assert.deepEqual(replaceText('first\nlast', 6, 10, 'changed'), { text: 'first\nchanged', start: 13, end: 13 })
  assert.deepEqual(replaceText('', 0, 0, 'a\n'), { text: 'a\n', start: 2, end: 2 })
  assert.deepEqual(replaceText('all\n', 0, 5, 'new'), { text: 'new', start: 3, end: 3 }, 'a selection that takes in the closing line break of the field')
  assert.deepEqual(replaceText('all\n', 5, 5, 'new'), { text: 'all\nnew', start: 7, end: 7 }, 'a caret behind the closing line break of the field')
})
