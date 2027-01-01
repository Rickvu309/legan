import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  blockRuns, htmlToBlocks, inlineMarkdown, inlineRule, linkAt, markdownToBlocks, normalizeHref, parseInline,
  sanitizeHtml, setMark, textOf, toHtml, withRuns,
} from './richText.ts'
import type { PastedBlock, Run } from './richText.ts'

const loose = (blocks: PastedBlock[]) => blocks as { type: string; level?: number; done?: boolean; runs: Run[]; text: string; rows: string[][] }[]

test('stored html keeps only b, i, u, s, code and safe links, in one nesting order', () => {
  assert.equal(sanitizeHtml('<strong>Bold <em>both</em></strong> <span style="font-style:italic">it</span>'), '<b>Bold <i>both</i></b> <i>it</i>')
  assert.equal(sanitizeHtml('<a href="javascript:alert(1)">x</a><script>bad()</script> <a href="https://linear.app" onclick="x">ok</a>'), 'x <a href="https://linear.app">ok</a>')
  assert.equal(sanitizeHtml('<b style="font-weight:normal"><span>Docs paste</span></b>'), 'Docs paste')
  assert.equal(sanitizeHtml('&constructor; &amp;'), '&amp;constructor; &amp;')
  assert.equal(sanitizeHtml('a &lt;b&gt; &amp; c'), 'a &lt;b&gt; &amp; c')
  assert.equal(toHtml(parseInline('<code><b>x</b></code>')), '<code><b>x</b></code>')
})

test('text stays the plain words, and html that no longer matches them is ignored', () => {
  const b = withRuns({ id: 'a', type: 'p' }, [{ text: 'Ship ' }, { text: 'today', b: true }])
  assert.deepEqual(b, { id: 'a', type: 'p', text: 'Ship today', html: 'Ship <b>today</b>' })
  assert.equal(withRuns(b, [{ text: 'plain' }]).html, undefined)
  assert.deepEqual(blockRuns({ ...b, text: 'Edited elsewhere' }), [{ text: 'Edited elsewhere' }])
})

test('marks toggle over a range and links are found across marks', () => {
  const runs = setMark([{ text: 'one two three' }], 4, 7, 'b', true)
  assert.equal(toHtml(runs), 'one <b>two</b> three')
  assert.equal(toHtml(setMark(runs, 4, 7, 'b', false)), 'one two three')
  const linked = setMark(setMark(runs, 0, 7, 'href', 'https://x.dev'), 0, 3, 'i', true)
  assert.deepEqual(linkAt(linked, 2, 5), [0, 7, 'https://x.dev'])
  assert.equal(normalizeHref('linear.app/docs'), 'https://linear.app/docs')
  assert.equal(normalizeHref('a@b.co'), 'mailto:a@b.co')
  assert.equal(normalizeHref('not a link'), null)
})

test('typing Markdown marks applies them, and snake_case stays as typed', () => {
  const bold = inlineRule([{ text: 'so **ship**' }], 11)!
  assert.equal(toHtml(bold.runs), 'so <b>ship</b>')
  assert.equal(bold.caret, 7)
  assert.equal(toHtml(inlineRule([{ text: 'run `npm test`' }], 14)!.runs), 'run <code>npm test</code>')
  assert.equal(toHtml(inlineRule([{ text: 'no ~~more~~' }], 11)!.runs), 'no <s>more</s>')
  assert.equal(inlineRule([{ text: 'snake_case_' }], 11), null)
})

test('pasted Markdown becomes blocks with marks, one per line', () => {
  const blocks = loose(markdownToBlocks('### Plan\n\nShip **today** with [docs](https://x.dev).\n\n- one\n1. first\n- [x] done\n> quoted\n\n```\nnpm test\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |'))
  assert.deepEqual(blocks.map(b => [b.type, b.level, b.done].filter(v => v !== undefined)), [['h', 3], ['p'], ['li'], ['ol'], ['check', true], ['quote'], ['code'], ['table']])
  assert.equal(toHtml(blocks[1]!.runs), 'Ship <b>today</b> with <a href="https://x.dev">docs</a>.')
  assert.equal(blocks[6]!.text, 'npm test')
  assert.deepEqual(blocks[7]!.rows, [['A', 'B'], ['1', '2']])
  assert.equal(toHtml(inlineMarkdown('_a_ and `b`')), '<i>a</i> and <code>b</code>')
})

test('pasted html keeps headings, lists, checklists, quotes, code and tables', () => {
  const blocks = loose(htmlToBlocks('<h3>Small</h3><p>Hello <strong>there</strong></p><ul><li>one</li></ul><ol><li>first</li></ol><blockquote>said</blockquote><pre>a\n  b</pre><table><tr><th>A</th></tr><tr><td>1</td></tr></table>'))
  assert.deepEqual(blocks.map(b => b.type), ['h', 'p', 'li', 'ol', 'quote', 'code', 'table'])
  assert.equal(blocks[0]!.level, 3)
  assert.equal(toHtml(blocks[1]!.runs), 'Hello <b>there</b>')
  assert.equal(blocks[5]!.text, 'a\n  b')
  assert.equal(textOf(parseInline('line<br>break')), 'line\nbreak')
})

test('pasted Markdown links keep balanced parentheses in the address', () => {
  const href = 'https://example.org/wiki/Coffee_(drink)'
  assert.deepEqual(inlineMarkdown('See [coffee](' + href + ').'), [{ text: 'See ' }, { text: 'coffee', href }, { text: '.' }])
})
