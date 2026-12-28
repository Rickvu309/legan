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
