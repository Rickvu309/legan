import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileNameFor } from './files.ts'
import { htmlToRuns } from './inline.ts'
import { markdownToBlocks, pastLimit } from './markdown.ts'
import { LIMITS } from './model.ts'

const says = (text: string) => { const read = markdownToBlocks(text); return read.ok ? null : read.problems[0]?.message }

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

test('the limits of a paragraph hold where Markdown reads a paragraph, and code and tables pass', () => {
  const [stars, half, rows] = ['*a '.repeat(501), '*a '.repeat(251), '| **a** | b |\n'.repeat(200)]
  for (const code of [`~~~\n${stars}\n~~~`, `- a\n\n  ~~~\n  ${stars}\n\n  ${stars}\n  ~~~`, `> \`\`\`\n> ${stars}`, `${half}\n~~~\nx\n~~~\n${half}`, `a\n\n    ${stars}\n\n    ${stars}`, `| a | b |\n|---|---|\n${rows}`]) assert.equal(says(code), null)
  assert.equal(says(`~~~\n${stars}\n~~~\n${stars}`), 'report.md: line 4 takes a paragraph past 500 unescaped * _ ~ characters')
})

test('a table ends the paragraph before it, and lines that only look like a table do not', () => {
  const half = '*a '.repeat(300)
  for (const table of ['| a | b |\n|---|---|\n| c | d |', 'a | b\n---|---\nc | d']) assert.equal(says(`${half}\n${table}\n# ${half}`), null)
  for (const lines of ['| a | b |\n| c | d |', '| a | b |\n|---|', '\\| a \\| b \\|\n---|---', '`a | b`\n---|---|---']) assert.equal(says(`${half}\n${lines}\n${half}`), `report.md: line ${lines.split('\n').length + 2} takes a paragraph past 500 unescaped * _ ~ characters`, lines)
})

const inPieces = (text: string) => {
  const lines = text.split('\n')
  const [pieces, whole] = [pastLimit(lines), pastLimit(lines, Math.ceil(lines.length / 8))]
  assert.deepEqual(pieces, whole)
  return whole && whole.line + 1
}

test('a table that starts on the last line of a piece reads as in the whole text', () => {
  const [code, half, rest] = [`~~~\n${'*a '.repeat(501)}\n~~~`, '*a '.repeat(300), 'Words\n\n'.repeat(60)]
  const start = [code, '', code, ...Array.from({ length: 15 }, () => ''), `# ${half}`].join('\n')
  assert.equal(start.split('\n').length, 23)
  assert.equal(inPieces(`${start}\n${half} | b\n---|---\nc | d\n\n${rest}`), null)
  assert.equal(inPieces(`${start}\n${half} | b\nc | d\n\n${rest}`), 24)
})

test('a limit that is passed behind a long code block is found on the same line as in the whole text', () => {
  const [stars, rest] = ['*a '.repeat(501), 'Words\n\n'.repeat(400)]
  const code = `~~~\n${`${stars}\n`.repeat(100)}~~~\n`
  assert.equal(inPieces(`${code}${rest}`), null)
  assert.equal(inPieces(`${code}${stars}\n\n${rest}`), 103)
  assert.equal(inPieces(`${code}\n${code}${'*b\n'.repeat(501)}\n${rest}`), 706)
})

test('each item of a list has the limits of a paragraph for itself', () => {
  const [items, long] = ['- A **word** in bold\n'.repeat(300), '*a '.repeat(501)]
  for (const list of [items, items.replaceAll('- ', '* '), items.replaceAll('- ', '+ '), `Part\n${items}`, '- **a**\n  - **b**\n'.repeat(150), '- | *a* |\n'.repeat(300)]) assert.equal(says(list), null)
  for (const [text, line] of [[`${items}- ${long}\n${items}`, 301], [`- a\n${'  *b\n'.repeat(501)}`, 502], [`${items}${'c **d** e\n'.repeat(126)}`, 425], [`a\n${'    - *b\n'.repeat(501)}`, 502]] as const) assert.equal(says(text), `report.md: line ${line} takes a paragraph past 500 unescaped * _ ~ characters`)
})
