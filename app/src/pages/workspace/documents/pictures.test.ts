import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, PictureBlock } from '../../../../../shared/index.ts'
import { diffBlocks } from './docDiff.ts'
import { blockLines, sameBlocks } from './documentBlocks.ts'
import { documentContent } from './documentPages.ts'
import { createEditHistory } from './editHistory.ts'
import { kindOf, turnedJpeg } from './pictureFile.ts'
import { boxOf, filled, isUnkept, sentOf, withWaiting } from './pictures.ts'
import { holdsOtherPictures, htmlToBlocks, pictureHtml } from './richText.ts'

const p = (id: string, text = id): Block => ({ id, type: 'p', text })
const picture = (id: string, file = 'file_1', alt = 'The kitchen'): PictureBlock => ({ id, type: 'picture', file, alt, width: 400, height: 300 })

test('a picture that is still uploading is never sent, and the rest is sent as it is', () => {
  const settled = [p('a'), picture('one')]
  assert.equal(sentOf(settled), settled)
  assert.deepEqual(sentOf([p('a'), picture('new', ''), p('b')]), [p('a'), p('b')])
})

test('text that arrives from elsewhere keeps an uploading picture at its place', () => {
  const now = [p('a'), picture('new', ''), picture('next', ''), p('b')]
  assert.deepEqual(withWaiting([p('a', 'changed'), p('b')], now).map(b => b.id), ['a', 'new', 'next', 'b'])
  assert.deepEqual(withWaiting([p('b')], now).map(b => b.id), ['new', 'next', 'b'])
  const same = [p('a')]
  assert.equal(withWaiting(same, [p('a'), picture('one')]), same)
})

test('an undo to the moment before the upload ended shows the finished picture', () => {
  const done = new Map([['new', { file: 'file_9', width: 80, height: 60 }]])
  const typed = { ...picture('new', '', 'Typed while it uploaded'), width: 4, height: 3 }
  assert.deepEqual(filled([p('a'), typed], done), [p('a'), { ...typed, file: 'file_9', width: 80, height: 60 }])
  const kept = [p('a'), picture('one')]
  assert.equal(filled(kept, done), kept)
})

test('a size that is no size still gives a box that fits the page', () => {
  for (const [width, height] of [[0, 0], [-4, 10], [Number.NaN, 5], ['wide', 'tall'], [undefined, null]]) assert.deepEqual(boxOf(width, height), { width: 640, ratio: 4 / 3 })
  const flat = boxOf(10_000_000, 1), tall = boxOf(200, 9000), small = boxOf(40, 30)
  assert.ok(flat.ratio <= 20 && flat.width <= 100_000)
  assert.ok(tall.width / tall.ratio <= 641, JSON.stringify(tall))
  assert.deepEqual(small, { width: 40, ratio: 40 / 30 })
})

test('a copied picture comes back from the clipboard with its file, words and size, also between text and in a table', () => {
  const shown = picture('one', 'file_1', 'A "new" <kitchen> & hall')
  const copied = { type: 'picture', file: 'file_1', alt: shown.alt, width: 400, height: 300 }
  assert.deepEqual(htmlToBlocks(pictureHtml(shown)), [copied])
  assert.deepEqual(htmlToBlocks(`<p>Before</p><figure>${pictureHtml(shown)}</figure><p>After</p>`).map(b => b.type), ['p', 'picture', 'p'])
  assert.deepEqual(htmlToBlocks(`<table><tr><td>Cell${pictureHtml(shown)}</td></tr></table>`).map(b => b.type), ['table', 'picture'])
  assert.deepEqual(htmlToBlocks('<p>Text</p><img src="https://example.com/a.png" alt="x">').map(b => b.type), ['p'])
})

test('pasted text tells of pictures that can not come along, not of Legan’s own or of dots that count readers', () => {
  const left = ['<p>Text</p><img src="https://example.com/a.png">', '<table><tr><td><img src="file:///C:/a.png" width="320"></td></tr></table>', '<svg><path/></svg><IMG src="cid:one">', '<img src="a.png" style="line-height:1;width:10px;height:2em">']
  const none = ['', '<p>Text</p>', pictureHtml(picture('one')), '<img src="https://example.com/open.gif" width="1" height="1">', '<img src="a.gif" style="border:0; width:1px;height:1px">', '<img src="a.gif" style="display: none">', '<noscript><img src="https://example.com/a.png"></noscript>', '<p>&lt;img src="a.png"&gt;</p>']
  assert.deepEqual([...left, ...none].filter(holdsOtherPictures), left)
})

test('a picture is unkept while it is on its way or can be tried again, not once it is stored, refused or removed', () => {
  const upload = (state: 'uploading' | 'failed' | 'done', again = false) => ({ one: { state, again } })
  const waiting = [p('a'), picture('one', '')]
  assert.deepEqual([upload('uploading'), upload('uploading', true), upload('failed', true), upload('failed'), {}].map(uploads => isUnkept(waiting, uploads)), [true, true, true, false, false])
  assert.equal(isUnkept([p('a'), picture('one', 'file_1')], upload('done')), false)
  assert.equal(isUnkept([p('a')], upload('uploading')), false)
})

test('two revisions show a new picture, a gone one, another file, and new words under the same one', () => {
  const kinds = (before: Block[], after: Block[]) => diffBlocks(before, after).map(entry => entry.kind)
  assert.deepEqual(kinds([p('a'), picture('one')], [p('a'), picture('other')]), ['same', 'same'])
  assert.deepEqual(kinds([p('a')], [p('a'), picture('one')]), ['same', 'added'])
  assert.deepEqual(kinds([p('a'), picture('one')], [p('a')]), ['same', 'removed'])
  assert.deepEqual(kinds([picture('one')], [picture('one', 'file_2')]), ['removed', 'added'])
  const [words] = diffBlocks([picture('one')], [picture('one', 'file_1', 'The hall')])
  assert.deepEqual(words?.kind === 'changed' && words.parts.map(part => part.kind + part.text), ['sameThe ', 'delkitchen', 'inshall'])
  assert.deepEqual(kinds([picture('one')], [picture('new', 'file_2'), picture('one', 'file_1', 'The hall')]), ['added', 'changed'])
  assert.equal(sameBlocks([picture('one')], [picture('two')]), true)
  assert.equal(sameBlocks([picture('one')], [picture('one', 'file_2')]), false)
  assert.deepEqual(blockLines([picture('one'), picture('two', 'file_1', '')]), ['[Picture: The kitchen]', '[Picture]'])
})

test('a picture reaches Layout and print as a picture', () => {
  const { blocks } = documentContent({ title: 'Plan', body: [picture('one')] }, { workspace: { name: 'Legan' }, issues: [], documents: [] })
  assert.deepEqual(blocks[1], picture('one'))
})

test('typing what a picture shows is one step to undo', () => {
  const history = createEditHistory<{ id: string; text?: string; alt?: string }>(() => 0)
  const start = [{ id: 'one', alt: '' }]
  const [a, b] = [[{ id: 'one', alt: 'T' }], [{ id: 'one', alt: 'Th' }]]
  history.note(start, a)
  history.note(a, b)
  assert.equal(history.undo(b)?.blocks, start)
})

const exif = (orientation: number) => new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,
  0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0,
])

test('the kind of a picture comes from its bytes, and a turned photo is noticed', () => {
  assert.equal(kindOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])), 'png')
  assert.equal(kindOf(new TextEncoder().encode('GIF89a')), 'gif')
  assert.equal(kindOf(exif(6)), 'jpg')
  assert.equal(kindOf(new TextEncoder().encode('RIFF....WEBP')), null)
  assert.deepEqual([1, 3, 6].map(way => turnedJpeg(exif(way))), [false, true, true])
  assert.equal(turnedJpeg(new Uint8Array([0xff, 0xd8, 0xff])), false)
})

test('a replaced picture comes from its own saved version on each side of history', () => {
  const old = picture('a', 'old'), next = picture('b', 'next')
  const entries = diffBlocks([old], [next], { documentId: 'doc', before: 2, after: 9 })
  assert.deepEqual(entries, [
    { kind: 'removed', block: old, pictureVersion: { documentId: 'doc', version: 2 } },
    { kind: 'added', block: next, pictureVersion: { documentId: 'doc', version: 9 } },
  ])
})

test('unchanged pictures and new descriptions use the selected version even when the file is the same', () => {
  const same = picture('a'), edited = picture('b', 'other')
  const entries = diffBlocks([same, edited], [same, { ...edited, alt: 'Another description' }], { documentId: 'doc', before: 2, after: 9 })
  assert.deepEqual(entries.map(e => [e.kind, e.pictureVersion]), [
    ['same', { documentId: 'doc', version: 9 }],
    ['changed', { documentId: 'doc', version: 9 }],
  ])
})

test('comparing with current keeps live pictures live and local history needs no version address', () => {
  const live = picture('a', 'live'), old = picture('b', 'old')
  const entries = diffBlocks([live], [old], { documentId: 'doc', before: undefined, after: 3 })
  assert.deepEqual(entries[0], { kind: 'removed', block: live })
  assert.deepEqual(entries[1]?.pictureVersion, { documentId: 'doc', version: 3 })
  const local = [picture('one', 'blob:here'), picture('two', 'data:image/png;base64,AA==')]
  assert.deepEqual(diffBlocks([], local), local.map(block => ({ kind: 'added', block })))
})
