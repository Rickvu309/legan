import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileNameFor } from './files.ts'
import { htmlToRuns } from './inline.ts'
import { markdownToBlocks } from './markdown.ts'
import { LIMITS } from './model.ts'

test('a title gives a file name without spaces and dots at its ends', () => {
  for (const [title, name] of [
    ['Báo cáo quý 3', 'Báo cáo quý 3'], ['  ..Plan: a/b.. ', 'Plan- a-b'], ['Line one\nline two', 'Line one line two'], ['v1. . 2 .\u00a0.', 'v1. . 2'], ['... . ', 'Untitled'], ['', 'Untitled'],
    [`${'a'.repeat(119)}. more`, `${'a'.repeat(119)}.`], ['e\u0301'.repeat(200), 'é'.repeat(120)], ['😀'.repeat(200), '😀'.repeat(120)],
  ] as const) assert.equal(fileNameFor(title, 'Untitled', 'docx'), `${name}.docx`)
})

test('damaged marks in a text leave its words and the marks after them', () => {
  for (const [html, runs] of [
    ['<b>x</b> 1 <a', [{ text: 'x', b: 1 }, { text: ' 1 <a' }]],
    ['1 <a "x <b>y</b>', [{ text: '1 <a "x ' }, { text: 'y', b: 1 }]],
    ['a <!-- b <i>c</i>', [{ text: 'a <!-- b ' }, { text: 'c', i: 1 }]],
    ['a <!-- <b> --><i>c</i><!--->', [{ text: 'a ' }, { text: 'c', i: 1 }, { text: '<!--->' }]],
    ['<b>x<i>y</b>z</i> &lt;', [{ text: 'x', b: 1 }, { text: 'y', b: 1, i: 1 }, { text: 'z <' }]],
    ['<a title=\'"\' href="https://legan.app/?a<b>c">k</a></u>', [{ text: 'k', href: 'https://legan.app/?a<b>c' }]],
  ] as const) assert.deepEqual(htmlToRuns(html), runs, html)
})

test('an item keeps every paragraph on a line of its own', () => {
  assert.deepEqual(markdownToBlocks('- one\n\n  <b>two</b>\n\n  three', { newBlockId: () => 'x' }), { ok: true, value: [{ id: 'x', type: 'li', text: 'one\ntwo\nthree', html: 'one\n<b>two</b>\nthree' }] })
})

test('a report says which paragraph leaves too many comments open, and closed ones pass', () => {
  const many = LIMITS.markdownOpenHtmlPerParagraph + 1
  const refused = markdownToBlocks(`# Title\n\n${'<!-- '.repeat(many)}`)
  assert.match(refused.ok ? '' : refused.problems[0]?.message ?? '', /^report.md: line 3 opens more than 100 HTML comments/)
  assert.deepEqual(markdownToBlocks(`# Title\n\n${'<!-- note --!> '.repeat(many)}`), refused)
  assert.equal(markdownToBlocks(`a ${'<!-- note --><?x?>'.repeat(many)} b\n\n${'<!-- '.repeat(5)}`).ok, true)
})
