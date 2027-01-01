import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import JSZip from 'jszip'
import { testSignIn } from '../identity/index.ts'
import { exportDocx } from './docx.ts'
import { readPdf } from './fixtures.testkit.ts'
import { blocksToMarkdown, markdownToBlocks } from './markdown.ts'
import { parseDocumentBody, type DocumentBody } from './model.ts'
import { exportPdf } from './pdf.ts'
import { readWord } from './pdfWord.ts'
import { setup } from './testing/documents.ts'

const read = (markdown: string, previous: DocumentBody = []) => {
  const result = markdownToBlocks(markdown, { previous })
  assert.ok(result.ok)
  return result.value
}
const starts = (body: DocumentBody) => body.flatMap(b => (b.type === 'ol' ? [b.start] : []))

const NOTE = '1. Lock the door.\n\nThe spare key is at the front desk.\n\n2. Water the plants.\n3. Turn off the lights.\n'
const OLD: DocumentBody = [
  { type: 'ol', id: 'a', text: 'Lock the door.' }, { type: 'p', id: 'b', text: 'The spare key is at the front desk.' },
  { type: 'ol', id: 'c', text: 'Water the plants.' }, { type: 'ol', id: 'd', text: 'Turn off the lights.' },
]
const COUNTED = OLD.map(b => (b.id === 'c' ? { ...b, start: 2 } : b)) as DocumentBody
const wordOf = async (body: DocumentBody) => (await exportDocx({ title: 'Office rules', body })).bytes
const labels = async (body: DocumentBody) => (await readWord(await wordOf(body))).blocks.flatMap(b => (b.kind === 'paragraph' && b.label ? [b.label] : []))

const kept = (start: unknown, type = 'ol') => {
  const parsed = parseDocumentBody([{ id: 'a', type, text: 'Step', start }])
  return parsed.ok && (parsed.value[0] as { start?: number }).start === start
}

test('a numbered list may start at a whole number from 2 up to the most Word can count, and nothing else', () => {
  assert.deepEqual([2, 3, 32_767].map(start => kept(start)), [true, true, true])
  assert.deepEqual([1, 0, -2, 2.5, 32_768, '2', null].map(start => kept(start)), Array.from({ length: 7 }, () => false))
  assert.equal(kept(2, 'p'), false)
})

test('a step that an older page turned into something else is saved without its start, and saving it again changes nothing', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Office rules', body: COUNTED })
  const turned = (type: string, start: unknown = 2) => COUNTED.map(b => (b.id === 'c' ? { ...b, type, start } : b))
  for (const [i, type] of ['p', 'h', 'li', 'quote', 'callout', 'code'].entries()) {
    const saved = await s.save(browser, 'doc-1', { requestId: `turned-${type}`, baseRev: i + 1, body: turned(type) })
    assert.equal(saved.status, 'saved', type)
    assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], OLD.map(b => (b.id === 'c' ? { ...b, type } : b)))
    const again = await s.save(browser, 'doc-1', { requestId: `again-${type}`, baseRev: i + 2, body: turned(type) })
    assert.deepEqual([again.rev, again.version.n], [saved.rev, saved.version.n], type)
  }
  assert.equal(parseDocumentBody(turned('ol', 1)).ok, false)
  assert.equal(parseDocumentBody(COUNTED.map(b => ({ ...b, begin: 2 }))).ok, false)
})

test('a document without the field stays the same byte for byte, stored, in Markdown and in Word', async () => {
  const parsed = parseDocumentBody(OLD)
  assert.ok(parsed.ok)
  assert.equal(JSON.stringify(parsed.value), JSON.stringify(OLD))
  const markdown = blocksToMarkdown(OLD)
  assert.equal(markdown, '1. Lock the door.\n\nThe spare key is at the front desk.\n\n1. Water the plants.\n2. Turn off the lights.\n')
  assert.equal(JSON.stringify(read(markdown, OLD)), JSON.stringify(parsed.value))
  const zip = await JSZip.loadAsync(await wordOf(OLD))
  const parts = await Promise.all(['word/document.xml', 'word/numbering.xml'].map(name => zip.file(name)!.async('string')))
  assert.equal(createHash('sha256').update(parts.join('\n')).digest('hex'), '8784f96e38f757c34575a1135e8b393d71e15c0737935536d6b3debb4884cbc4')
})

test('a list that starts at 2 goes to Markdown and back with its number', () => {
  assert.equal(blocksToMarkdown(COUNTED), NOTE)
  assert.deepEqual(read(NOTE, COUNTED), COUNTED)
  assert.equal(blocksToMarkdown(COUNTED.map(b => (b.id === 'd' ? { ...b, start: 9 } : b)) as DocumentBody), NOTE)
})

test('a list that starts at 2 goes to Word and back with its number, and to PDF', async () => {
  assert.deepEqual(await labels(COUNTED), ['1.', '2.', '3.'])
  assert.deepEqual(await labels(OLD), ['1.', '1.', '2.'])
  const shown = (await readPdf((await exportPdf({ title: 'Office rules', body: COUNTED }, { at: new Date('2027-01-15T09:00:00Z') })).bytes)).text.replace(/\s+/g, ' ')
  assert.match(shown, /1\. ?Lock the door\..*2\. ?Water the plants\. ?3\. ?Turn off the lights\./)
})

test('a version from before gives the old list back, and the version after it gives the number back', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Office rules', body: OLD })
  const body = async () => (await s.doc(browser.accountId, 'doc-1')).data['body']
  const old = JSON.stringify(await body())
  await s.save(browser, 'doc-1', { requestId: 'counted', baseRev: 1, body: COUNTED, newVersion: true })
  assert.deepEqual(await body(), COUNTED)
  await s.ok(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'back' })
  assert.equal(JSON.stringify(await body()), old)
  await s.ok(browser, 'POST', '/api/documents/doc-1/versions/2/restore', { requestId: 'again' })
  assert.deepEqual(await body(), COUNTED)
})

test('numbered steps keep their numbers when a paragraph stands between them', () => {
  assert.deepEqual(starts(read(NOTE)), [undefined, 2, undefined])
  assert.deepEqual(read(NOTE, OLD), COUNTED)
  assert.equal(blocksToMarkdown(read(NOTE)), NOTE)
})

test('numbered steps keep their numbers when a code block or points stand inside a step', () => {
  assert.equal(blocksToMarkdown(read('1. Run this.\n\n   ```\n   make\n   ```\n\n2. Read the log.\n')), '1. Run this.\n\n```\nmake\n```\n\n2. Read the log.\n')
  assert.equal(blocksToMarkdown(read('1. Pack.\n   - Books\n2. Send.\n')), '1. Pack.\n\n- Books\n\n2. Send.\n')
})

test('a list that starts at another number keeps it on its first step, and one that starts at 0, at 1 or too far for Word gets none', () => {
  assert.deepEqual(starts(read('3. Third.\n4. Fourth.\n')), [3, undefined])
  assert.deepEqual(starts(read('32767. The last one.\n')), [32_767])
  for (const none of ['0. Zero.\n1. One.\n', '1. One.\n2. Two.\n', '32768. Too far for Word.\n']) assert.ok(read(none).every(b => !('start' in b)), none)
})

test('Legan’s result gives the steps their numbers, and a version from before gives the old list back', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Office rules', body: OLD })
  const body = async () => (await s.doc(browser.accountId, 'doc-1')).data['body'] as DocumentBody
  const old = JSON.stringify(await body())
  await s.ask(browser, 'doc-1')
  const spec = await runner.claim()
  await runner.finish(spec, { 'report.md': NOTE })
  assert.deepEqual(starts(await body()), [undefined, 2, undefined])
  await s.ok(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'back' })
  assert.equal(JSON.stringify(await body()), old)
})
