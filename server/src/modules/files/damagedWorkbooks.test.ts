import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import JSZip from 'jszip'
import { readFileText } from './reading.ts'
import { TEXT_LIMITS } from './text.ts'

const BOOK = 'xl/workbook.xml'
const RELS = 'xl/_rels/workbook.xml.rels'
const FIRST = 'xl/worksheets/sheet1.xml'
const SECOND = 'xl/worksheets/sheet2.xml'
const STRINGS = 'xl/sharedStrings.xml'
const STYLES = 'xl/styles.xml'
const NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const sheet = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`
const row = (cells: string) => `<row>${cells}</row>`
const number = '<c><v>7</v></c>'
const shared = '<c t="s"><v>0</v></c>'
const listed = '<sheet name="One" r:id="a"/>'
const other = '<sheet name="Two" r:id="b"/>'
const book = (sheets: string) => `<workbook xmlns:r="${NS}"><workbookPr date1904="1"/><sheets>${sheets}</sheets></workbook>`
const links = (more: string) => `<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/>${more}</Relationships>`
const single = { [BOOK]: book(listed), [RELS]: links(''), [FIRST]: sheet(row(number)) }
const pair = { ...single, [BOOK]: book(listed + other), [RELS]: links('<Relationship Id="b" Target="worksheets/sheet2.xml"/>') }
const kept = { status: 'ok', truncated: false, lines: [{ text: '7', sheet: 'One', row: 1 }] }

async function read(parts: Record<string, string>, kind = 'xlsx') {
  const zip = new JSZip()
  for (const [path, xml] of Object.entries(parts)) zip.file(path, xml)
  return readFileText(kind, await zip.generateAsync({ type: 'uint8array' }))
}

test('a workbook that lists a missing sheet keeps the other sheet and is marked', async () => {
  assert.deepEqual(await read(pair), { ...kept, damaged: true })
})

test('a missing sheet with no text left makes the read fail', async () => {
  assert.deepEqual(await read({ [BOOK]: single[BOOK], [RELS]: single[RELS] }), { status: 'failed', lines: [], truncated: false, reason: 'damaged' })
})

test('an unreadable sheet list is marked even when the sheets can be found by number', async () => {
  for (const xml of ['<workbook><sheets>', '<workbook><sheets><sheet name="One"/></sheets></workbook>']) {
    const result = await read({ ...single, [BOOK]: xml })
    assert.deepEqual([result.damaged, result.lines[0]?.text], [true, '7'])
  }
})

test('a missing shared string is marked but an empty string is kept empty', async () => {
  const cells = { ...single, [FIRST]: sheet(row(number + shared)) }
  for (const parts of [cells, { ...cells, [STRINGS]: '<sst/>' }]) assert.deepEqual(await read(parts), { ...kept, damaged: true })
  assert.deepEqual(await read({ ...cells, [STRINGS]: '<sst><si><t/></si></sst>' }), kept)
})

test('a sheet cut at the text limit reports damage only if already seen', async () => {
  const long = row(`<c t="inlineStr"><is><t>${'x'.repeat(TEXT_LIMITS.chars)}</t></is></c>`)
  for (const before of ['', shared]) {
    const result = await read({ ...single, [FIRST]: sheet(row(number + before) + long + row(shared)) })
    assert.deepEqual(result, { ...kept, truncated: true, ...(before && { damaged: true }) })
  }
})

test('the budget workbooks are read without a damage mark', async () => {
  for (const path of ['./fixtures/budget.xlsx', '../runs/fixtures/budget.xlsx']) {
    const result = await readFileText('xlsx', readFileSync(new URL(path, import.meta.url)))
    assert.deepEqual([result.status, result.damaged], ['ok', undefined], path)
  }
})

for (const state of ['hidden', 'veryHidden']) {
  test(`a ${state} sheet is read without a damage mark`, async () => {
    const result = await read({ ...pair, [BOOK]: book(listed + other.replace('/>', ` state="${state}"/>`)), [SECOND]: sheet(row(number)) })
    assert.deepEqual(result, { ...kept, lines: [...kept.lines, { text: '7', sheet: 'Two', row: 1 }] })
  })
}

test('a chart sheet without rows is sound', async () => {
  assert.deepEqual(await read({ ...pair, [RELS]: links('<Relationship Id="b" Target="chartsheets/sheet1.xml"/>'), 'xl/chartsheets/sheet1.xml': '<chartsheet/>' }), kept)
})

test('a link to another workbook is sound', async () => {
  assert.deepEqual(await read({ ...pair, [RELS]: links('<Relationship Id="b" Target="other.xlsx" TargetMode="External"/>') }), kept)
})

test('numbers and inline text need no shared strings', async () => {
  const result = await read({ ...single, [FIRST]: sheet(row(number + '<c t="inlineStr"><is><t>one</t></is></c>')) })
  assert.deepEqual(result, { ...kept, lines: [{ text: '7\tone', sheet: 'One', row: 1 }] })
})

test('a workbook without styles is sound', async () => {
  assert.deepEqual(await read(single), kept)
})

test('an empty sheet has no text', async () => {
  assert.deepEqual(await read({ ...single, [FIRST]: sheet('') }), { status: 'none', lines: [], truncated: false })
})

test('a phonetic run leaves the shared text unmarked', async () => {
  assert.deepEqual(await read({ ...single, [FIRST]: sheet(row(shared)), [STRINGS]: '<sst><si><t>7</t><rPh sb="0" eb="1"><t>seven</t></rPh></si></sst>' }), kept)
})

test('a sheet can use another prefix for its relationship', async () => {
  const xml = book(listed + other.replace('r:id', 'rel:id')).replace('<sheets>', `<sheets xmlns:rel="${NS}">`)
  assert.deepEqual(await read({ ...pair, [BOOK]: xml, [SECOND]: sheet(row(number)) }), { ...kept, lines: [...kept.lines, { text: '7', sheet: 'Two', row: 1 }] })
})

test('a slide can use a locally declared relationship prefix', async () => {
  const result = await read({
    'ppt/presentation.xml': `<p:presentation><p:sldIdLst><p:sldId id="256" rel:id="a" xmlns:rel="${NS}"/></p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="a" Target="slides/intro.xml"/></Relationships>',
    'ppt/slides/intro.xml': '<p:sld><a:p><a:t>one</a:t></a:p></p:sld>',
  }, 'pptx')
  assert.deepEqual(result, { status: 'ok', truncated: false, lines: [{ text: 'one', slide: 1 }] })
})

test('an empty workbook with prefixed tags is unmarked', async () => {
  const result = await read({ ...single, [BOOK]: '<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheets/></x:workbook>', [FIRST]: '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData/></x:worksheet>' })
  assert.equal(result.status, 'none')
  assert.equal(result.damaged, undefined)
})

test('each missing or shortened workbook part leaves the same text, a mark or a failed read', async () => {
  const whole = {
    ...pair,
    [STRINGS]: '<sst><si><t>one</t></si></sst>',
    [STYLES]: '<styleSheet><cellXfs><xf/><xf numFmtId="14"/></cellXfs></styleSheet>',
    [FIRST]: sheet(row(shared)),
    [SECOND]: sheet(row('<c s="1"><v>1</v></c>')),
  }
  const sound = await read(whole)
  assert.deepEqual(sound, { ...kept, lines: [{ text: 'one', row: 1, sheet: 'One' }, { text: '1904-01-02', row: 1, sheet: 'Two' }] })
  for (const [path, xml] of Object.entries(whole)) {
    for (const end of [null, 0, 1, Math.floor(xml.length / 2), xml.length - 1]) {
      const copy: Record<string, string> = { ...whole }
      if (end === null) delete copy[path]
      else copy[path] = xml.slice(0, end)
      const result = await read(copy)
      if (result.status !== 'failed' && !result.damaged) assert.deepEqual(result, sound, `${path} at ${end}`)
    }
  }
})

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const packageLinks = 'http://schemas.openxmlformats.org/package/2006/relationships'
const declaration = '<?xml version="1.0" encoding="utf-8" standalone="yes"?>'

function workbook(prefixed = [BOOK, FIRST, SECOND, STRINGS, STYLES]): Record<string, string> {
  const xml = (path: string, content: string) => declaration + (prefixed.includes(path)
    ? content.replace(/<(\/?)/g, '<$1x:').replace(/^<x:\w+/, `$& xmlns:x="${spreadsheet}"`)
    : content.replace(/^<\w+/, `$& xmlns="${spreadsheet}"`))
  return {
    [BOOK]: xml(BOOK, book('<sheet name="One" sheetId="1" r:id="a"/><sheet name="Two" sheetId="2" state="hidden" r:id="b"/>')),
    [RELS]: declaration + `<Relationships xmlns="${packageLinks}"><Relationship Id="a" Type="${NS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="b" Type="${NS}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    [FIRST]: xml(FIRST, `<worksheet xmlns:r="${NS}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="1"><v>1</v></c></row></sheetData></worksheet>`),
    [SECOND]: xml(SECOND, `<worksheet xmlns:r="${NS}"><sheetData><row r="2"><c r="A2" t="inlineStr"><is><t>two</t></is></c></row></sheetData></worksheet>`),
    [STRINGS]: xml(STRINGS, '<sst count="1" uniqueCount="1"><si><t>one</t></si></sst>'),
    [STYLES]: xml(STYLES, '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
  }
}

test('a workbook reads the same with and without a prefix on its tags', async () => {
  const control = await read(workbook([]))
  assert.deepEqual(control, { ...kept, lines: [{ text: 'one\t1904-01-02', row: 1, sheet: 'One' }, { text: 'two', row: 2, sheet: 'Two' }] })
  assert.deepEqual(await read(workbook()), control)
})

for (const [path, part] of [[STRINGS, 'shared strings'], [STYLES, 'styles']] as const) {
  test(`a workbook reads the same when only the ${part} have prefixed tags`, async () => {
    assert.deepEqual(await read(workbook([path])), await read(workbook([])))
  })
}

test('a missing sheet leaves the same mark with or without tag prefixes', async () => {
  const plain = workbook([])
  const prefixed = workbook()
  delete plain[SECOND]
  delete prefixed[SECOND]
  const control = await read(plain)
  assert.equal(control.damaged, true)
  assert.deepEqual(await read(prefixed), control)
})

test('a sheet reads its own rows and ignores rows from extensions', async () => {
  const extension = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main'
  const extra = `<x14:row xmlns:x14="${extension}"><x14:c><x14:v>8</x14:v></x14:c></x14:row>`
  const rows = `<data xmlns="${extension}">${row('<c><v>9</v></c>')}${extra}<s:row xmlns:s="${spreadsheet}"><s:c><s:v>7</s:v></s:c></s:row></data>`
  assert.deepEqual(await read({ ...single, [FIRST]: sheet(rows) }), kept)
})

test('each sheet follows its own link when the link prefix changes', async () => {
  const xml = book(`<sheet name="One" xmlns:r="urn:other" r:id="b" xmlns:link="${NS}" link:id="a"/>${other}`)
  const rels = pair[RELS].replace(/<(\/?)/g, '<$1pkg:').replace('<pkg:Relationships>', `<pkg:Relationships xmlns:pkg="${packageLinks}">`)
  assert.deepEqual(await read({ ...pair, [BOOK]: xml, [RELS]: rels, [SECOND]: sheet(row(number)) }), { ...kept, lines: [...kept.lines, { text: '7', sheet: 'Two', row: 1 }] })
})

test('a strict workbook reads the same with prefixes on its tags and links', async () => {
  const parts = workbook()
  for (const [path, xml] of Object.entries(parts)) {
    parts[path] = xml.replaceAll(spreadsheet, 'http://purl.oclc.org/ooxml/spreadsheetml/main').replaceAll(NS, 'http://purl.oclc.org/ooxml/officeDocument/relationships').replaceAll('xmlns:r=', 'xmlns:ref=').replaceAll('r:id=', 'ref:id=')
  }
  assert.deepEqual(await read(parts), await read(workbook([])))
})

test('Word text reads the same with a different prefix or no prefix', async () => {
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const xml = `<document xmlns="${word}"><p><run:t xmlns:run="${word}">one</run:t><w:t xmlns:w="urn:other">extra</w:t></p></document>`
  assert.deepEqual(await read({ 'word/document.xml': xml }, 'docx'), { status: 'ok', truncated: false, lines: [{ text: 'one' }] })
})

test('a slide keeps its number and text with different tag prefixes', async () => {
  const result = await read({
    'ppt/presentation.xml': `<deck:presentation xmlns:deck="http://purl.oclc.org/ooxml/presentationml/main" xmlns:r="${NS}"><deck:sldIdLst><deck:sldId id="256" r:id="a"/></deck:sldIdLst></deck:presentation>`,
    'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="a" Target="slides/intro.xml"/></Relationships>',
    'ppt/slides/intro.xml': '<p xmlns="http://purl.oclc.org/ooxml/drawingml/main"><t>one</t></p>',
  }, 'pptx')
  assert.deepEqual(result, { status: 'ok', truncated: false, lines: [{ text: 'one', slide: 1 }] })
})

test('Word reads text before and after a run that reuses its prefix for another namespace', async () => {
  const xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>one</w:t></w:r><w:r xmlns:w="urn:other"><w:t>extra</w:t></w:r><w:r><w:t>two</w:t></w:r></w:p></w:body></w:document>'
  assert.deepEqual(await read({ 'word/document.xml': xml }, 'docx'), { status: 'ok', truncated: false, lines: [{ text: 'onetwo' }] })
})

test('a Word file with an unlisted address on its first tag still reads its text', async () => {
  const xml = '<w:document xmlns:w="urn:other"><w:body><w:p><w:r><w:t>one</w:t></w:r></w:p></w:body></w:document>'
  assert.deepEqual(await read({ 'word/document.xml': xml }, 'docx'), { status: 'ok', truncated: false, lines: [{ text: 'one' }] })
})

test('a workbook with an unlisted default address on each part still reads its text', async () => {
  const parts = workbook([])
  for (const [path, xml] of Object.entries(parts)) parts[path] = xml.replace(/xmlns="[^"]+"/, 'xmlns="urn:other"')
  assert.deepEqual(await read(parts), await read(workbook([])))
})

test('a workbook still follows sheet links with an unlisted address on their first tag', async () => {
  const rels = single[RELS].replace('<Relationships>', '<Relationships xmlns="urn:other">')
  assert.deepEqual(await read({ ...single, [RELS]: rels }), kept)
})
