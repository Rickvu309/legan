import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import JSZip from 'jszip'
import { docxLines, pptxLines } from './office.ts'
import { pdfLines } from './pdf.ts'
import { readFileText } from './reading.ts'
import { BROKEN_PDF, LOCKED_PDF, SOUND_PDF, UNUSUAL_PDFS } from './testing/pdfs.ts'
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

const readPdf = (file: string) => readFileText('pdf', new TextEncoder().encode(file))

test('only a pdf that is broken is marked as damaged', async () => {
  assert.deepEqual((await readPdf(SOUND_PDF)).lines, [{ text: 'Rent form', page: 1 }])
  for (const file of [BROKEN_PDF, '%PDF-', SOUND_PDF.slice(0, 40)]) {
    const { status, damaged } = await readPdf(file)
    assert.deepEqual([status, damaged], ['failed', true], file)
  }
  assert.equal((await readPdf(LOCKED_PDF)).damaged, undefined)
  for (const [what, file] of Object.entries(UNUSUAL_PDFS)) {
    const { status, damaged } = await readPdf(file)
    assert.deepEqual([status, damaged], [what === 'a page without text' ? 'none' : 'ok', undefined], what)
  }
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
const NOT_READ = { status: 'failed', lines: [], truncated: false, reason: 'damaged' }

test('a damaged Word file of which no text could be read has failed', async () => {
  const damaged = {
    empty: '',
    'ends in a paragraph': '<w:document><w:body><w:p><w:r><w:t>words',
    'ends in a table': '<w:document><w:body><w:tbl><w:tr><w:tc><w:p><w:t>words</w:t></w:p>',
    'ends before its text': '<w:document><w:body>',
    'a tag without an end': body('<w:p><w:r><w:t words'),
    'a tag that runs over the next': body('<w:p><w:r><w:t words</w:t></w:r></w:p>'),
    'a tag that takes in the next': body('<w:p <w:r></w:p>'),
    'a quote without an end': body('<w:p w:a="1><w:r><w:t>words</w:t></w:r></w:p><w:p w:a="2"></w:p>'),
    'a comment without an end': body('<!-- words'),
    'text outside a paragraph': body('<w:r><w:t>words</w:t></w:r>'),
    'text that is not opened': body('<w:p><w:x>words</w:t></w:p>'),
    'a paragraph that is not closed': body('<w:p><w:t>words</w:t></w:q>'),
  }
  for (const [what, xml] of Object.entries(damaged)) assert.deepEqual(await word(xml), NOT_READ, what)
})

test('a damaged PowerPoint file of which no text could be read has failed', async () => {
  const whole = slide('<a:p><a:r><a:t></a:t></a:r></a:p>')
  assert.deepEqual(await slides(whole, '<p:sld><p:txBody><a:p><a:r><a:t>words'), NOT_READ)
  assert.deepEqual(await slides('<p:sld><p:txBody><a:p><a:r><a:t>words', whole), NOT_READ)
})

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

test('a damaged file with text keeps the text that was read, and is marked', async () => {
  const kept = { status: 'ok', lines: [{ text: 'first' }], truncated: false, damaged: true }
  assert.deepEqual(await word(`<w:document><w:body>${FIRST}<w:p><w:t>words`), kept)
  assert.deepEqual(await slides('<p:sld><a:p><a:t>words', slide('<a:p><a:t>second</a:t></a:p>')), { status: 'ok', lines: [{ text: 'second', slide: 2 }], truncated: false, damaged: true })
})

const LAST = '<w:p><w:t>last</w:t></w:p>'

test('a Word file is marked for each part that is lost, and keeps the text around it', async () => {
  const lost = {
    'a tag without an end': `${FIRST}<w:p><w:r><w:t words`,
    'a tag that runs over the next': `${FIRST}<w:p><w:r><w:t words</w:t></w:r></w:p>${LAST}`,
    'a tag that takes in the next': `${FIRST}<w:p <w:r></w:p>${LAST}`,
    'a quote that ends in the next tag': `${FIRST}<w:p w:a="1><w:r><w:t>words</w:t></w:r></w:p><w:p w:a="2></w:p>${LAST}`,
    'text outside a paragraph': `${FIRST}<w:r><w:t>words</w:t></w:r>${LAST}`,
    'text that is not opened': `${FIRST}<w:p><w:x>words</w:t></w:p>${LAST}`,
    'a paragraph that is not closed': `${FIRST}<w:p><w:t>words</w:t></w:q>`,
  }
  for (const [what, xml] of Object.entries(lost)) {
    const read = await word(body(xml))
    assert.deepEqual([read.status, read.damaged, read.lines[0]?.text], ['ok', true, 'first'], what)
  }
})

test('a sound Word file is never marked, whatever stands in it', async () => {
  const sound = {
    'a sign in an attribute': '<w:p w:a="a < b" w:b=\'<w:t>\'><w:t>words</w:t></w:p>',
    'a text box': '<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent><w:p><w:r><w:t>words</w:t></w:r></w:p></w:txbxContent></wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent></w:r></w:p>',
    'tracked changes': '<w:p><w:ins w:id="1"><w:r><w:t>words</w:t></w:r></w:ins><w:del w:id="2"><w:r><w:delText xml:space="preserve"> old</w:delText></w:r></w:del></w:p>',
    'an equation': '<w:p><m:oMath><m:r><m:t>x&lt;y</m:t></m:r></m:oMath><w:r><w:t>words</w:t></w:r></w:p>',
    'a field and a comment': '<w:p><w:commentRangeStart w:id="0"/><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:t>words</w:t></w:r><w:commentRangeEnd w:id="0"/></w:p>',
    'a content control': '<w:sdt><w:sdtPr><w:alias w:val="Name"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>words</w:t></w:r></w:p></w:sdtContent></w:sdt>',
    'a table in a table': '<w:tbl><w:tr><w:tc><w:tbl><w:tr><w:tc><w:p><w:t>words</w:t></w:p></w:tc></w:tr></w:tbl><w:p/></w:tc></w:tr></w:tbl>',
    'an empty text': '<w:p><w:r><w:t/></w:r><w:r><w:t>words</w:t></w:r></w:p>\n  <w:sectPr/>\n',
  }
  for (const [what, xml] of Object.entries(sound)) {
    const read = await word(body(xml))
    assert.deepEqual([read.status, read.damaged, read.lines.map(line => line.text).join(' ').trim()], ['ok', undefined, 'words'], what)
  }
})

const RELS = 'ppt/_rels/presentation.xml.rels'
const shown = (text: string, more = '') => `<p:sld${more}><a:p><a:t>${text}</a:t></a:p></p:sld>`
const link = (id: string, target: string, more = '') => `<Relationship Id="${id}" Target="${target}"${more}/>`

async function deck(links: string, held: Record<string, string>, ids = ['r1', 'r2'], named = (id: string) => `r:id="${id}"`, end = '</p:presentation>') {
  const list = ids.map(id => `<p:sldId id="256" ${named(id)}/>`).join('')
  return finish(pptxLines(await filed({ 'ppt/presentation.xml': `<p:presentation><p:sldIdLst>${list}</p:sldIdLst>${end}`, [RELS]: `<Relationships>${links}</Relationships>`, ...held })))
}

test('a deck that lists a slide it does not hold is marked, and the other slides are read', async () => {
  const one = { 'ppt/slides/slide1.xml': shown('one') }
  const kept = { status: 'ok', lines: [{ text: 'one', slide: 1 }], truncated: false, damaged: true }
  assert.deepEqual(await deck(link('r1', 'slides/slide1.xml') + link('r2', 'slides/slide2.xml'), one), kept)
  assert.deepEqual(await deck(link('r1', 'slides/slide1.xml'), one), kept)
  assert.deepEqual(await deck(link('r1', 'slides/slide1.xml'), one, ['r1'], undefined, ''), kept)
  for (const lost of ['', 'r:i="r2"', 'r:id=""', 'r:id="r2']) assert.deepEqual(await deck(link('r1', 'slides/slide1.xml') + link('r2', 'slides/slide2.xml'), { ...one, 'ppt/slides/slide2.xml': shown('two') }, ['r1', 'r2'], id => (id === 'r1' ? 'r:id="r1"' : lost)), kept, lost)
})

test('a deck with a hidden slide, a linked part or a slide that is not listed is not marked', async () => {
  const held = { 'ppt/slides/slide1.xml': shown('one'), 'ppt/slides/slide2.xml': shown('two', ' show="0"'), 'ppt/slides/slide3.xml': shown('three') }
  const links = link('r1', 'slides/slide1.xml') + link('r2', '/ppt/slides/slide2.xml') + link('r3', 'https://example.com/deck.pptx', ' TargetMode="External"') + link('r4', 'media/none.png')
  const both = { status: 'ok', lines: [{ text: 'one', slide: 1 }, { text: 'two', slide: 2 }], truncated: false }
  assert.deepEqual(await deck(links, held), both)
  assert.deepEqual(await deck(links, held, ['r1', 'r2', 'r3']), both)
  const { 'ppt/slides/slide3.xml': _unlisted, ...listed } = held
  assert.deepEqual(await deck(links, listed, ['r1', 'r2'], id => `rel:id="${id}"`), both)
})

test('a file that is damaged and cut has both marks', async () => {
  assert.deepEqual(await finish([[{ text: 'one' }, { damaged: true }], [LAST_PAGE]]), { status: 'ok', lines: [{ text: 'one' }], truncated: true, damaged: true })
})

test('a tag with a < in its attributes is read, and so is the text after it', async () => {
  const kept = { status: 'ok', lines: [{ text: 'words' }, { text: 'more' }], truncated: false }
  assert.deepEqual(await word(body('<w:p w:a="a < b"><w:r w:b="<w:t>"><w:t>words</w:t></w:r></w:p><w:p><w:t>more</w:t></w:p>')), kept)
})
