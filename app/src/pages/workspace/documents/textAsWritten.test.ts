import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filePages, paginate } from './documentPages.ts'
import { tidyQuote } from './askAbout.ts'
import { htmlToBlocks, inlineMarkdown, normalizeHref, parseInline, sanitizeHtml, textOf } from './richText.ts'
import type { PastedBlock, Run } from './richText.ts'
import { numberFrom } from './rowEdits.ts'
import { insertedSpans } from './runChanges.ts'

const INLINE: [string, Run[]][] = [
  ['<b>Bold <i>both</b> after</i> end', [{ text: 'Bold ', b: 1 }, { text: 'both', b: 1, i: 1 }, { text: ' after end' }]],
  ['a < b and c > d', [{ text: 'a < b and c > d' }]],
  ['1 <a', [{ text: '1 <a' }]],
  ['<b>x</b> <a href="https://legan.app"', [{ text: 'x', b: 1 }, { text: ' <a href="https://legan.app"' }]],
  ['<b>x</b> <a "open', [{ text: 'x', b: 1 }, { text: ' <a "open' }]],
  ['<a href="https://legan.app/?a<b">k</a>', [{ text: 'k', href: 'https://legan.app/?a<b' }]],
  ['<i title=\'a > b\'>k</i>', [{ text: 'k', i: 1 }]],
  ['x<!-- note -->y<!-- open', [{ text: 'xy' }]],
  ['a<!doctype html>b<?x y?>c', [{ text: 'abc' }]],
  ['a<!b', [{ text: 'a<!b' }]],
  ['a<?b', [{ text: 'a<?b' }]],
  ['</b>x</', [{ text: 'x</' }]],
  ['<a<b>c', [{ text: 'c' }]],
  ['<é>x', [{ text: '<é>x' }]],
  ['<span style="font-weight:bold">x<span style="font-weight:400">y</span>z</span>', [{ text: 'x', b: 1 }, { text: 'y' }, { text: 'z', b: 1 }]],
  ['<p>one</p><p>two<br></p>', [{ text: 'one\ntwo' }]],
  ['&lt;b&gt; &amp;amp; &nbsp;.', [{ text: '<b> &amp;  .' }]],
  ['<b/>x<u />y', [{ text: 'xy' }]],
]

const PASTED: [string, PastedBlock[]][] = [
  ['<h1>Title</h1><p>one <b>two</p><p>three', [{ type: 'h', level: 1, runs: [{ text: 'Title' }] }, { type: 'p', runs: [{ text: 'one ' }, { text: 'two', b: 1 }] }, { type: 'p', runs: [{ text: 'three' }] }]],
  ['<ol><li>one<ul><li>two</li></ul><li data-checked="true">three</ol>', [{ type: 'ol', runs: [{ text: 'one' }] }, { type: 'li', runs: [{ text: 'two' }] }, { type: 'check', done: true, runs: [{ text: 'three' }] }]],
  ['<blockquote>q <p>r</blockquote><div data-callout>c</div>', [{ type: 'quote', runs: [{ text: 'q' }] }, { type: 'quote', runs: [{ text: 'r' }] }, { type: 'callout', runs: [{ text: 'c' }] }]],
  ['<pre>a\n<b>b</b>  c</pre>', [{ type: 'code', text: 'a\nb  c' }]],
  ['<style>.k{font-weight:bold}</style><table><tr><td class="k">a<td colspan=2>b<tr><td>c</table>d', [{ type: 'table', rows: [['a', 'b', ''], ['c', '', '']], cellHtml: [['<b>a</b>', null, null], [null, null, null]] }, { type: 'p', runs: [{ text: 'd' }] }]],
  ['<li><input type="checkbox" checked>x <a', [{ type: 'check', done: true, runs: [{ text: 'x <a' }] }]],
  ['Đề nghị <b>phê duyệt</b> 3 < 4 <', [{ type: 'p', runs: [{ text: 'Đề nghị ' }, { text: 'phê duyệt', b: 1 }, { text: ' 3 < 4 <' }] }]],
]

const MARKDOWN: [string, Run[]][] = [
  ['[a](https://legan.app) [b] (c) [d](e f) [g](h', [{ text: 'a', href: 'https://legan.app' }, { text: ' [b] (c) [d](e f) [g](h' }]],
  ['[[a](https://legan.app)', [{ text: '[a', href: 'https://legan.app' }]],
  ['**a [b](https://legan.app) c** _d_ ~e~ `[f](g)`', [{ text: 'a ', b: 1 }, { text: 'b', href: 'https://legan.app', b: 1 }, { text: ' c', b: 1 }, { text: ' ' }, { text: 'd', i: 1 }, { text: ' ' }, { text: 'e', s: 1 }, { text: ' ' }, { text: '[f](g)', code: 1 }]],
  ['[](x) [a]() [a\nb](https://legan.app)', [{ text: '[](x) [a]() ' }, { text: 'a\nb', href: 'https://legan.app' }]],
]

test('ordinary and broken html is read letter for letter', () => {
  for (const [html, runs] of INLINE) assert.deepEqual(parseInline(html), runs, html)
  for (const [html, blocks] of PASTED) assert.deepEqual(htmlToBlocks(html), blocks, html)
  for (const [md, runs] of MARKDOWN) assert.deepEqual(inlineMarkdown(md), runs, md)
})

test('saving what was read loses no visible letter', () => {
  for (const [html, runs] of INLINE) assert.equal(textOf(parseInline(sanitizeHtml(html))), textOf(runs), html)
  assert.equal(textOf(parseInline(sanitizeHtml('<b>one</b> <a href="two <i>three</i> 4 < 5'))), 'one <a href="two three 4 < 5')
})

test('a selection, a number, an address and a change are read as they are written', () => {
  assert.equal(tidyQuote('a  \t\nb   c '), 'a\nb   c')
  for (const [text, value] of [['1.250,5', 1250.5], ['-3', -3], [',5', 0.5], ['1x', null], ['.', null]] as const) assert.equal(numberFrom(text), value, text)
  for (const [address, href] of [['an@example.com', 'mailto:an@example.com'], ['an@mail.example.com', 'mailto:an@mail.example.com'], ['legan.app', 'https://legan.app'], ['an@legan', null]] as const) assert.equal(normalizeHref(address), href, address)
  assert.deepEqual(insertedSpans([{ kind: 'ins', text: ' Đề nghị… ' }]), [[1, 9]])
})

class Line {
  style: Record<string, string> = {}
  textContent = ''
  removeAttribute() { this.style = {} }
  replaceChildren() { this.textContent = '' }
  get offsetHeight() {
    const line = Number(/\/([\d.]+)pt/.exec(this.style['font'] ?? '')?.[1])
    const room = Math.floor(Number.parseFloat(this.style['width'] ?? '') / 6)
    let lines = 1, used = 0
    for (const word of this.textContent.match(/\s|\S+/g) ?? []) {
      if (used + word.length <= room) { used += word.length; continue }
      if (word === ' ') continue
      lines += (used ? 1 : 0) + Math.ceil(word.length / room) - 1
      used = word.length % room || room
    }
    return Math.round(lines * line * 4 / 3)
  }
}

function pagesOf(text: string): string[] {
  const made = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => new Line() } })
  try {
    const names = { workspace: { name: 'W' }, issues: [], documents: [] }
    const { setup, blocks } = filePages({ title: '', body: [{ id: 'b1', type: 'p', text }], fields: {}, guidelines: [], project: null }, names, null)
    return paginate(blocks, new Line() as unknown as HTMLElement, setup).map(page => page.map(b => ('text' in b ? b.text : '')).join(''))
  } finally {
    if (made) Object.defineProperty(globalThis, 'document', made)
    else Reflect.deleteProperty(globalThis, 'document')
  }
}

test('a page ends between two words, and the pages hold the whole text', () => {
  const words = 'Đề nghị phê duyệt kế hoạch quý một. '.repeat(300).trim()
  const pages = pagesOf(words)
  assert.ok(pages.length > 1)
  assert.equal(pages.join(''), words)
  for (const page of pages.slice(1)) assert.match(page, /^\S/)
  for (const page of pages.slice(0, -1)) assert.match(page, /\s$/)
})
