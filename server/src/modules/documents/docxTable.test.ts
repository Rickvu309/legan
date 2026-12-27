import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AlignmentType, BorderStyle, Document, ExternalHyperlink, Packer, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType } from 'docx'
import JSZip from 'jszip'
import { createTables, MONO, type TableColors } from './docxTable.ts'
import { columnWidths, endsInTotal, keepsTogether, numericColumns, typeset, type FormattedTable } from './docxText.ts'
import { isWebHref, tableRuns, withoutControls, type Run } from './inline.ts'

const COLUMN = 9_070
const COLORS: TableColors = { rule: 'CCD3CE', hair: 'D5D8DC', tableHead: { fill: 'EEF2EA' } }
const NONE = { style: BorderStyle.NONE, size: 0, color: 'auto' }

const libraryRuns = (run: Run, style?: string) => {
  const text = withoutControls(run.text.toWellFormed().normalize('NFC').replace(/\r\n?/g, '\n'))
  return (run.code ? text : typeset(text)).split('\n').map((line, i) => new TextRun({
    text: line, ...(i && { break: 1 }), ...(style && { style }), ...(run.b && { bold: true }), ...(run.i && { italics: true }), ...(run.u && { underline: {} }), ...(run.s && { strike: true }), ...(run.code && { font: MONO }),
  }))
}

function libraryTable(source: FormattedTable): Table {
  const { rows } = source
  const rule = { style: BorderStyle.SINGLE, size: 8, color: COLORS.rule }
  const [widths, right, last, total] = [columnWidths(rows, COLUMN), numericColumns(rows), rows.length - 1, endsInTotal(rows)]
  const borders = (r: number) => (r === 0 ? { bottom: rule } : total && r === last ? { top: rule } : {})
  const keeps = (r: number) => r === 0 || (r < last && (keepsTogether(rows) || r === 1 || r === last - 1))
  return new Table({
    width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA }, layout: TableLayoutType.FIXED, columnWidths: widths,
    borders: { top: rule, bottom: rule, left: NONE, right: NONE, insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: COLORS.hair }, insideVertical: NONE },
    rows: tableRuns(source).map((row, r) => new TableRow({ tableHeader: r === 0, cantSplit: true, children: row.map((cell, c) => new TableCell({
      width: { size: widths[c] ?? 0, type: WidthType.DXA }, margins: { top: 60, bottom: 60, left: 100, right: 100 }, borders: borders(r),
      ...(r === 0 && { shading: { type: ShadingType.CLEAR, color: 'auto', fill: COLORS.tableHead.fill ?? '' } }),
      children: [new Paragraph({
        style: r === 0 ? 'TableHead' : 'TableText', ...(keeps(r) && { keepNext: true }), ...(right[c] && { alignment: AlignmentType.RIGHT }),
        children: cell.map((run): Run => (r === 0 || (total && r === last) ? { ...run, b: 1 } : run))
          .flatMap<TextRun | ExternalHyperlink>(run => (run.href && isWebHref(run.href) ? [new ExternalHyperlink({ link: run.href, children: libraryRuns(run, 'Hyperlink') })] : libraryRuns(run))),
      })],
    })) })),
  })
}

const zipOf = async (tables: Table[]) => JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children: tables.flatMap(t => [t, new Paragraph({})]) }] })))

async function said(zip: JSZip) {
  const [xml = '', rels = ''] = await Promise.all(['word/document.xml', 'word/_rels/document.xml.rels'].map(path => zip.file(path)?.async('string')))
  const ids = [...xml.matchAll(/ r:id="([^"]+)"/g)].map(m => m[1] ?? '')
  const targets = ids.map(id => new RegExp(`Id="${id}"[^>]*Target="([^"]*)"[^>]*TargetMode="External"`).exec(rels)?.[1])
  return { xml: ids.reduce((text, id, i) => text.replaceAll(`"${id}"`, `"link${i}"`), xml), targets }
}

const link = (href: string, text: string) => `<a href="${href}">${text}</a>`
const MARKS = ['b', 'i', 'u', 's', 'code']
const COMBINED = Array.from({ length: 2 ** MARKS.length }, (_, n) => MARKS.filter((_mark, i) => (n >> i) & 1))
const marked = (marks: string[], text: string) => marks.reduceRight((inside, mark) => `<${mark}>${inside}</${mark}>`, text)

const TABLES: Record<string, FormattedTable[]> = {
  'one cell': [{ rows: [['Một ô']] }],
  'cells with nothing in them, and rows of another length': [{ rows: [['Kho', ''], ['', '1'], ['A', '2', 'thừa'], [], ['B']] }],
  'more rows than stay together, with a total': [{ rows: [['Kho', 'Tiền'], ...Array.from({ length: 8 }, (_, i) => [`Kho ${i}`, String(i)]), ['Tổng', '28']] }],
  'every mark with every other': [{ rows: [['Kiểu', 'Chữ'], ...COMBINED.map((_, i) => ['kiểu', `chữ ${i}`])], cellHtml: [[null, null], ...COMBINED.map((marks, i) => [null, marked(marks, `chữ ${i}`)])] }],
  'links, two tables of them': [
    { rows: [['Nguồn', 'Neo'], ['trước một sau', 'neo'], ['thư', 'xấu']], cellHtml: [[link('https://a.vn/0', 'Nguồn'), null], [`trước ${link('https://a.vn/1?a=1&amp;b=2', 'một')} sau`, link('https://a.vn/b#ph\u1ea7n &quot;1&quot;', 'neo')], [link('mailto:a@b.vn', 'thư'), link('javascript:alert(1)', 'xấu')]] },
    { rows: [['Nguồn'], ['dài'], ['vừa'], ['rỗng']], cellHtml: [[null], [link(`https://a.vn/#${'n'.repeat(256)}`, 'dài')], [link(`https://a.vn/#${'n'.repeat(255)}`, 'vừa')], [link('https://a.vn/#', 'rỗng')]] },
  ],
  'line breaks and signs': [{ rows: [['a\nb', '<w:t>&amp;"\''], ['1\n\n2\n', '\r\nx\ry'], ['\t t  ', '12 % , 5 tỷ']] }],
  'other scripts, control characters and half characters': [{ rows: [['Tie\u0302\u0301ng Vie\u0323\u0302t', 'תקציב 2026'], ['ميزانية ١٢٣', '\u202eabc\u202c 👩‍💻'], ['\u0000a\u0001\u001f\u007f', '\ud800x\udc00'], ['\ufffe\uffff\ufeff', '\u0085\u2028']] }],
}

for (const [name, sources] of Object.entries(TABLES)) {
  test(`a table is written as the library writes it: ${name}`, async () => {
    const tables = createTables()
    const zip = await zipOf(sources.map(source => tables.table(source, COLUMN, COLORS)))
    await tables.putInto(zip)
    assert.deepEqual(await said(zip), await said(await zipOf(sources.map(libraryTable))))
  })
}

const mark = (n: number) => `<legan:rows n="${n}"/>`

async function put(change: (xml: string) => string): Promise<string> {
  const tables = createTables()
  const zip = await zipOf([[['Một']], [['Hai']]].map(rows => tables.table({ rows }, COLUMN, COLORS)))
  const written = async () => await zip.file('word/document.xml')?.async('string') ?? ''
  zip.file('word/document.xml', change(await written()))
  await tables.putInto(zip)
  return written()
}

test('no file is made when a table did not find its place, or found another one', async () => {
  assert.match(await put(xml => xml), /Một.*Hai/s)
  const wrong: Record<string, (xml: string) => string> = {
    missing: xml => xml.replace(mark(1), ''),
    twice: xml => xml.replace(mark(1), mark(1) + mark(1)),
    'in the place of the other': xml => xml.replace(mark(1), mark(0)),
    unknown: xml => xml.replace('</w:body>', `${mark(2)}</w:body>`),
    'left over': xml => xml.replace('</w:body>', '<legan:rows/></w:body>'),
    'without a page': () => '',
  }
  for (const [name, change] of Object.entries(wrong)) await assert.rejects(put(change), /did not find their places/, name)
})
