import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import JSZip from 'jszip'
import { docxLines, pptxLines } from './office.ts'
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

test('a file cut short before its first line says why, and pages without text before the last page read are marked as cut', async () => {
  assert.deepEqual(await finish([[{ text: 'x'.repeat(TEXT_LIMITS.chars + 1) }]]), { status: 'failed', lines: [], truncated: false, reason: 'too_long' })
  assert.deepEqual(await finish([[{ text: ' ' }, LAST_PAGE]]), { status: 'none', lines: [], truncated: true })
})

const body = (xml: string) => `<w:document><w:body>${xml}</w:body></w:document>`
const slide = (xml: string) => `<p:sld><p:txBody>${xml}</p:txBody></p:sld>`

async function filed(files: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(files)) zip.file(name, text)
  return zip.generateAsync({ type: 'uint8array' })
}

const word = async (xml: string) => finish(docxLines(await filed({ 'word/document.xml': xml })))
const slides = async (...xmls: string[]) => finish(pptxLines(await filed({ 'ppt/presentation.xml': '<p:presentation/>', ...Object.fromEntries(xmls.map((xml, at) => [`ppt/slides/slide${at + 1}.xml`, xml])) })))

const NO_TEXT = { status: 'none', lines: [], truncated: false }

test('a sound file without text has no text', async () => {
  const sound = [
    body(''), '<?xml version="1.0"?>\n<w:document/>\n', body('<w:p/><w:p><w:r><w:t/><w:t> </w:t></w:r></w:p><w:sectPr/>'),
    body('<w:p><w:r><w:delText>removed</w:delText><w:drawing name="a &lt; b > c"/></w:r></w:p>'),
    body('<!-- a < b --><w:tbl><w:tr><w:tc><w:p></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:txbx><w:p></w:p></w:txbx></w:r></w:p>'),
    body('<ghi:chú>a</ghi:chú><địa:chỉ/><名前 値="1"/>'),
  ]
  for (const xml of sound) assert.deepEqual(await word(xml), NO_TEXT, xml)
  assert.deepEqual(await slides(slide(''), slide('<a:p><a:endParaRPr/></a:p>')), NO_TEXT)
})
