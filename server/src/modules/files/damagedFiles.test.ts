import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import JSZip from 'jszip'
import { docxLines } from './office.ts'
import { pdfLines } from './pdf.ts'
import { LAST_PAGE, LATE, TEXT_LIMITS, finish, type TextLine } from './text.ts'

const SHORT_MS = 3_000

async function wordOf(xml: string): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('word/document.xml', `<w:document><w:body>${xml}`)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

const textIn = async (file: Uint8Array): Promise<TextLine[]> => (await finish(docxLines(file))).lines
const FIRST = '<w:p><w:r><w:t>first</w:t></w:r></w:p>'

async function inShortTime<T>(work: () => Promise<T>): Promise<T> {
  const started = performance.now()
  const result = await work()
  const took = performance.now() - started
  assert.ok(took < SHORT_MS, `it took ${Math.round(took)} ms`)
  return result
}

test('a damaged file is read in a short time, and the text around the damage is kept', async () => {
  const file = await wordOf(`${FIRST}<w:p><w:t>second </w:p</w:t></w:p><w:p><w:t>last</w:t></w:p>`)
  const lines = await inShortTime(() => textIn(file))
  assert.deepEqual([lines[0], lines.at(-1)], [{ text: 'first' }, { text: 'last' }])
})

test('quotes, comments and plain sections are read as before', async () => {
  const file = await wordOf(`<?x a > b?><!-- <w:p> --><w:p w:a="1 > 0 < 2" w:b='"'><w:t xml:space="preserve">a &amp; b </w:t><w:t><![CDATA[<c>]]></w:t><w:tab/><w:t>d</w:t></w:p>`)
  assert.deepEqual(await textIn(file), [{ text: 'a & b <c> d' }])
})

test('a pdf that needs too long keeps the pages read so far', async () => {
  const bytes = readFileSync(new URL('./fixtures/two-pages.pdf', import.meta.url))
  const whole = await finish(pdfLines(new Uint8Array(bytes)))
  assert.deepEqual([whole.status, whole.truncated, whole.lines.at(-1)?.page], ['ok', false, 2])
  assert.deepEqual(await finish(pdfLines(new Uint8Array(bytes), 0)), { status: 'failed', lines: [], truncated: false, reason: 'timeout' })
  assert.deepEqual(await finish([[{ text: 'one', page: 1 }, LATE]]), { status: 'ok', lines: [{ text: 'one', page: 1 }], truncated: true })
})

test('a file cut short before its first line says why, and many pages without text have no text', async () => {
  assert.deepEqual(await finish([[{ text: 'x'.repeat(TEXT_LIMITS.chars + 1) }]]), { status: 'failed', lines: [], truncated: false, reason: 'too_long' })
  assert.deepEqual(await finish([[{ text: ' ' }, LAST_PAGE]]), { status: 'none', lines: [], truncated: false })
})
