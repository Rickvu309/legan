import assert from 'node:assert/strict'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { Block, BlockType } from '../../../../shared/index.ts'
import { ConvertError, exportFile } from './convert.ts'
import type { ExportableDocument } from './docx.ts'
import { LIMITS } from './limits.ts'
import { markdownToBlocks } from './markdown.ts'
import type { DocumentBody } from './model.ts'
import type { DrawnPicture } from './pictures.ts'
import { png } from './pictures.testkit.ts'
import { exportDocx } from './docx.ts'
import { exportPdf, wordToPdf } from './pdf.ts'
import { createFonts } from './pdfFonts.ts'
import { ALPHABET, flat, LETTER, MEMO, para as p, readPdf, REPORT, ROWS, template, type ReadPdf } from './fixtures.testkit.ts'

const AT = new Date('2026-12-16T09:00:00Z')

const drawn = async (document: ExportableDocument) => readPdf((await exportPdf(document, { at: AT })).bytes)

test('a Công văn, a memo and a report with a long table become PDFs with every Vietnamese letter and every row', async () => {
  const [letter, memo, report] = await Promise.all([LETTER, MEMO, REPORT].map(drawn)) as [ReadPdf, ReadPdf, ReadPdf]
  for (const { text } of [letter, memo, report]) assert.ok(text.replaceAll(' ', '').includes(ALPHABET))

  for (const said of ['CÔNG TY KHO VẬN MÂY ĐỒNG', 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', 'Số: 12/CV-MĐ', 'Hà Nội, ngày 16 tháng 12 năm 2026', 'Kính gửi: Công ty Bao bì Sếu Giấy', '1. Diện tích thuê: 1.200 m², tại kho số 3.', 'Người Ký Mẫu']) assert.ok(letter.text.includes(said), said)
  for (const said of ['BẢN GHI NHỚ PHÁP LÝ', 'Gửi: Ban giám đốc', 'V/v: Gia hạn hợp đồng thuê kho', 'Nên gia hạn, với hai điều kiện. Xem điều 7.', '☑ Đã đọc hợp đồng cũ', '☐ Chưa hỏi bên cho thuê']) assert.ok(memo.text.includes(said), said)
  assert.deepEqual(memo.links, ['https://example.com/dieu-7?a=1&b=2'])
  assert.deepEqual(memo.outline, ['Kết luận'])

  assert.ok(report.pages.length > 4)
  const rows = [...report.text.matchAll(/Hàng số (\d+) /g)].map(m => Number(m[1]))
  assert.deepEqual(rows, ROWS.map((_, i) => i + 1))
  for (const [kien, state, value] of ROWS) assert.ok(report.text.includes(`${kien} ${state} ${value}`), kien)
  const withRows = report.pages.filter(page => /Hàng số/.test(page))
  for (const page of withRows) assert.equal(page.split('Kiện Tình trạng Giá trị (đồng)').length, 2)
  report.pages.forEach((page, i) => {
    assert.match(page, new RegExp(`(^| )${i + 1}( |$)`))
    assert.equal(page.includes('Báo cáo tồn kho quý 4'), true)
  })
  assert.match(report.text, /Kho Bến Sông/)
})

test('a filled-in field that a layout does not print is in the PDF above the text, on every layout, and an empty one is not', async () => {
  for (const layout of ['plain', 'consulting-memo', 'legal-memo', 'cong-van']) {
    const listed = [{ id: 'contract', name: 'Số hợp đồng', value: 'HĐ-2027-14' }, { id: 'term', name: 'Thời hạn', value: ' ' }]
    const { text } = await drawn({ title: 'Thư mời', body: [p('1', 'Nội dung.')], template: { ...template(layout, 'Times New Roman', {}), listed } })
    const list = text.indexOf('Số hợp đồng: HĐ-2027-14')
    assert.ok(list >= 0 && list < text.indexOf('Nội dung.'), `${layout}: ${text}`)
    assert.ok(!text.includes('Thời hạn'), layout)
  }
})

test('a very long name and value in the list of fields go on over lines and pages of a PDF and lose nothing', async () => {
  const names = Array.from({ length: 60 }, (_, i) => `Tên${i + 1}.`)
  const values = Array.from({ length: 1_500 }, (_, i) => `Mục${i + 1};`)
  for (const layout of ['plain', 'legal-memo']) {
    const listed = [{ id: 'long', name: names.join(' '), value: values.join(' ') }, { id: 'word', name: 'Mã', value: 'Đ'.repeat(700) }]
    const { text, pages } = await drawn({ title: 'Thư mời', body: [p('1', 'Nội dung.')], template: { ...template(layout, 'Arial', {}), listed } })
    assert.ok(pages.length > 1)
    assert.deepEqual([...text.matchAll(/Tên\d+\./g)].map(([said]) => said), names, layout)
    assert.deepEqual([...text.matchAll(/Mục\d+;/g)].map(([said]) => said), values, layout)
    assert.equal([...text].filter(letter => letter === 'Đ').length, 700, layout)
    assert.ok(text.trimEnd().includes('Nội dung.'), layout)
  }
})

test('the text of a paragraph reads back as it was written, also when the lines are drawn wide', async () => {
  const said = 'Bên cho thuê  giao kho đúng hạn, và bên thuê trả tiền trong 5 ngày – không tính ngày nghỉ. '.repeat(12).trim()
  const { text } = await drawn({ title: '', body: [p('1', said)], template: template('plain', 'Arial', {}) })
  assert.ok(text.includes(flat(said)))
})

test('a row taller than a page goes on over the next pages and keeps every line', async () => {
  const lines = Array.from({ length: 150 }, (_, i) => `Dòng ${i + 1}.`)
  const { pages, text } = await drawn({ title: 'Biên bản', body: [{ type: 'table', id: '1', rows: [['Mục', 'Nội dung'], ['Một', lines.join('\n')], ['Hai', 'Hết']] }] })
  assert.ok(pages.length > 2)
  assert.deepEqual([...text.matchAll(/Dòng (\d+)\./g)].map(m => Number(m[1])), lines.map((_, i) => i + 1))
  assert.ok(pages.at(-1)?.includes('Hai Hết'))
})

const chartIn = (title: string, said: string, name: string): ExportableDocument => ({ title, body: [
  p('1', said),
  { type: 'table', id: '2', chartKind: 'column', rows: [['', name], ['2026', '-2.75']] },
  { type: 'table', id: '3', rows: [['', name], ['2027', '-3.25']] },
] })

test('a chart’s numbers in a PDF follow the language of the document, and another table stays as written', async () => {
  const vietnamese = await drawn(chartIn('Báo cáo doanh thu', 'Doanh thu của công ty giảm trong quý này.', 'Thực hiện'))
  assert.ok(vietnamese.text.includes('2026 -2,75'), vietnamese.text)
  assert.ok(vietnamese.text.includes('2027 -3.25'), vietnamese.text)
  const english = await drawn(chartIn('Revenue report', 'The revenue of the company went down in this quarter.', 'Actual'))
  assert.ok(english.text.includes('2026 -2.75'), english.text)
  assert.ok(english.text.includes('2027 -3.25'), english.text)
})

const PICTURE: DrawnPicture = { type: 'picture', id: 'picture', file: 'f', alt: 'Bản vẽ kho', width: 40, height: 30, image: { type: 'png', bytes: png(40, 30) } }
const KINDS: { [K in BlockType]: Extract<Block, { type: K }> } = {
  picture: PICTURE,
  p: { type: 'p', id: 'p', text: 'Đoạn văn' },
  h: { type: 'h', id: 'h', level: 3, text: 'Đầu đề' },
  li: { type: 'li', id: 'li', text: 'Gạch đầu dòng' },
  ol: { type: 'ol', id: 'ol', text: 'Đánh số' },
  check: { type: 'check', id: 'check', done: false, text: 'Việc cần làm' },
  quote: { type: 'quote', id: 'quote', text: 'Trích dẫn' },
  callout: { type: 'callout', id: 'callout', text: 'Lưu ý' },
  code: { type: 'code', id: 'code', text: 'a < b && c' },
  table: { type: 'table', id: 'table', rows: [['Cột một', 'Cột hai'], ['Ô một', 'Ô hai']] },
  issue: { type: 'issue', id: 'issue', ref: 'MKT-9' },
  doc: { type: 'doc', id: 'doc', ref: 'doc-2' },
}

const wordsOf = (block: Block) => (block.type === 'table' ? block.rows.flat() : 'ref' in block ? [block.ref] : block.type === 'picture' ? [block.alt] : [block.text])

test('every kind of block a document can hold is in the PDF', async () => {
  for (const block of Object.values(KINDS)) {
    for (const look of [null, template('cong-van', 'Times New Roman', {}), template('consulting-memo', 'Arial', {}), template('plain', 'Arial', {})]) {
      const { text } = await drawn({ title: 'Thử', body: [block] as DocumentBody, template: look })
      for (const said of wordsOf(block)) assert.ok(text.includes(said), `${block.type}: ${said}`)
    }
  }
})

const fontIn = async (font: string) =>
  /\/BaseFont \/[A-Z]{6}\+([A-Za-z]+)/.exec(Buffer.from((await exportPdf({ title: 'Thư', body: [p('1', 'Nội dung')], template: template('plain', font, {}) }, { at: AT })).bytes).toString('latin1'))?.[1]

test('any font name gives a PDF, and a serif stays a serif', async () => {
  assert.deepEqual(await Promise.all(['Georgia', 'Cambria', 'Phông Bịa Đặt', 'Consolas', 'Open Sans', 'Calibri'].map(fontIn)), ['LiberationSerif', 'LiberationSerif', 'LiberationSans', 'LiberationMono', 'LiberationSans', 'Carlito'])
})

test('a word has its own width in each font, and a font is not asked for its name with every word', () => {
  const fonts = createFonts()
  const looks = ['Arial', 'Times New Roman', 'Consolas'].flatMap(font => [false, true].map(bold => ({ font, bold, italic: false })))
  let asked = 0
  for (const look of looks) {
    const { font } = fonts.faceOf(look)
    const name = font.postscriptName
    Object.defineProperty(font, 'postscriptName', { get: () => { asked++; return name } })
  }
  const widths = () => looks.map(look => fonts.drawn('Phụ lục', look).map(({ face, width }) => [face === fonts.faceOf(look), width]))
  const first = widths()
  assert.deepEqual(first, looks.map(look => createFonts().drawn('Phụ lục', look).map(({ width }) => [true, width])))
  assert.deepEqual(widths(), first)
  assert.equal(new Set(first.flat().map(([, width]) => width)).size, 5)
  assert.equal(asked, 0)
})

test('emoji and signs are drawn, with their invisible parts gone', async () => {
  const signs = ['✅', '❌', '⚠️', '🚀', '📊', '💡', '🔴', '👍🏽', '👩‍💻', '🇻🇳', '1️⃣', '✓', '✗', '★', '☐', '→', '≥', '⚡', '🎯', '📌']
  const { bytes } = await exportPdf({ title: 'Dấu', body: signs.map((s, i) => p(String(i), `${s} mục ${i}.`)) }, { at: AT })
  const { text } = await readPdf(bytes)
  assert.ok(!text.includes('□') && !text.includes('\u0000'))
  for (const [i, sign] of signs.entries()) {
    const [first = ''] = sign
    assert.ok(text.includes(first), `${sign} is not in the PDF`)
    assert.ok(text.includes(`mục ${i}.`))
  }
})

test('a sign that no font here has is drawn as one with the same meaning', async () => {
  const { text } = await drawn({ title: 'Dấu', body: [p('1', '⟨a⟩ 3〜5 ₹ ❶'), p('2', '➊ ➀ ⓵ 【b】 「c」'), p('3', '\uf0b7 d')] })
  assert.ok(!text.includes('□'))
  for (const said of ['‹a› 3~5 ₹ ❶', '❶ ① ① [b] “c”', '• d']) assert.ok(text.includes(said), said)
})

test('letters and signs that no font here has stop the PDF and are named', async () => {
  const at = AT.toISOString()
  for (const [said, name] of [['会议记录', 'Chinese'], ['レポート', 'Japanese'], ['보고서', 'Korean'], ['تقرير', 'Arabic'], ['דוח', 'Hebrew'], ['զեկույց', 'some letters'], ['∈', 'the sign ∈'], ['\ue000', 'some signs']]) {
    await assert.rejects(exportFile({ op: 'pdf', title: 'Tên', body: [p('1', `Tên: ${said}`)], template: null, at }), (error: unknown) => error instanceof ConvertError && error.reason === 'no_letters' && error.detail === name)
  }
})

test('the same document gives the same bytes, dated by the caller, with no name of a person in its details', async () => {
  const job = { op: 'pdf', title: MEMO.title, body: MEMO.body, template: MEMO.template ?? null, at: AT.toISOString() } as const
  const [one, two] = await Promise.all([exportFile(job), exportFile(job)])
  assert.deepEqual(one, two)
  assert.deepEqual([one.fileName, one.contentType], ['Rủi ro khi gia hạn.pdf', 'application/pdf'])
  const { info } = await readPdf(one.bytes)
  assert.deepEqual([info['Title'], info['Creator'], info['Producer'], info['Author'], info['CreationDate']], ['Rủi ro khi gia hạn', 'Legan', 'Legan', undefined, 'D:20261216090000Z'])
})

test('a long document is drawn well inside the time limit', async () => {
  const said = 'Bên cho thuê giao kho đúng hạn, và bên thuê trả tiền trong năm ngày kể từ ngày nhận hóa đơn hợp lệ.'
  const body = Array.from({ length: 4_000 }, (_, i) => p(String(i), `${i}. ${said}`))
  const started = performance.now()
  const { bytes } = await exportFile({ op: 'pdf', title: 'Dài', body, template: null, at: AT.toISOString() })
  assert.ok(performance.now() - started < 15_000)
  assert.ok(bytes.length < 5_000_000)
})

const LOW = { size: 72, height: 50, margins: { top: 25, bottom: 25, left: 25, right: 25 } }

test('a document with an unusual page or title gives a PDF', async () => {
  const two: Block = { type: 'table', id: 't', rows: [['Một', 'Hai'], ['Ba', 'Bốn']] }
  const long = await drawn({ title: 'Tên rất dài '.repeat(750), body: [two] })
  assert.ok(long.text.includes('Ba Bốn') && long.pages.length < 40, `${long.pages.length} pages`)
  assert.match(long.pages[1] ?? '', /^(Tên rất dài )+.{0,12}…/)
  const low = await drawn({ title: 'Thử', body: [two, p('1', 'Hết trang')], template: template('plain', 'Arial', {}, { height: 50, margins: LOW.margins }) })
  assert.ok(low.text.includes('Ba Bốn') && low.text.includes('Hết trang') && low.pages.length < 6, `${low.pages.length} pages`)
})

test('a page whose margins leave no room for the text gets smaller margins', async () => {
  const body = Array.from({ length: 12 }, (_, i) => p(String(i), `Đoạn ${i}.`))
  const { pages } = await drawn({ title: 'Thử', body, template: template('plain', 'Arial', {}, { height: 50, size: 11, line: 1, margins: LOW.margins }) })
  assert.ok(pages.length <= 5, `${pages.length} pages`)
  assert.ok(pages.every(page => page.includes('Đoạn')))
})

test('a title above the pages keeps its words when it fits, and ends at a whole letter when it does not', async () => {
  const body = Array.from({ length: 80 }, (_, i) => p(String(i), `Đoạn ${i}.`))
  const usual = 'Báo cáo tình hình kho hàng và đơn vị vận chuyển '.repeat(4).trim()
  assert.ok((await drawn({ title: usual, body })).pages[1]?.includes(usual))
  const { pages } = await drawn({ title: '👩‍💻'.repeat(400), body })
  assert.match(pages[1] ?? '', /…/)
  assert.ok(pages.at(-1)?.includes('Đoạn 79.'))
})

test('letters taller than the page go on one line at a time, in a paragraph and in a table', async () => {
  const look = template('plain', 'Arial', {}, LOW)
  const table = await drawn({ title: 'Thử', body: [{ type: 'table', id: 't', rows: [['A', 'B'], ['C', 'D\nE']] }], template: look })
  assert.deepEqual([...table.text.matchAll(/[A-E]/g)].map(m => m[0]).toSorted(), ['A', 'B', 'C', 'D', 'E'])
  assert.ok(table.pages.length < 8, `${table.pages.length} pages`)
  const lines = await drawn({ title: 'Thử', body: [p('1', 'Một\nHai\nBa')], template: look })
  for (const said of ['Một', 'Hai', 'Ba']) assert.ok(lines.text.includes(said), said)
  assert.ok(lines.pages.length < 6, `${lines.pages.length} pages`)
})

test('a table head taller than half a page is not repeated, and every row is there', async () => {
  const head = Array.from({ length: 40 }, (_, i) => `Đầu ${i + 1}.`)
  const rows = Array.from({ length: 90 }, (_, i) => [`Hàng ${i + 1}.`, 'x'])
  const { text, pages } = await drawn({ title: 'Thử', body: [{ type: 'table', id: 't', rows: [[head.join('\n'), 'Cột'], ...rows] }] })
  assert.ok(pages.length > 2)
  assert.deepEqual([...text.matchAll(/Đầu (\d+)\./g)].map(m => Number(m[1])), head.map((_, i) => i + 1))
  assert.deepEqual([...text.matchAll(/Hàng (\d+)\./g)].map(m => Number(m[1])), rows.map((_, i) => i + 1))
})

const fullTable = (): Block => ({ type: 'table', id: 't', rows: Array.from({ length: 400 }, () => Array.from({ length: 50 }, () => '1')) })
const overCells = (): DocumentBody => [fullTable(), { type: 'table', id: 'extra', rows: [['last']] }]
const file = { title: 'Lớn', template: null, at: AT.toISOString() }
const tooLarge = (error: unknown) => error instanceof ConvertError && error.reason === 'over_limit' && error.detail === 'too_large'

test('a PDF with too many table cells is refused before a converter starts', async t => {
  let started = 0
  const count = () => { started++ }
  subscribe('child_process', count)
  t.after(() => { unsubscribe('child_process', count) })
  let used = false
  await assert.rejects(exportFile({ ...file, op: 'pdf', body: overCells() }, () => { used = true }), tooLarge)
  assert.equal(started, 0)
  assert.equal(used, false)
})

test('a PDF holds exactly 20,000 table cells', async () => {
  const pdf = await exportFile({ ...file, op: 'pdf', body: [fullTable()] })
  assert.equal(Buffer.from(pdf.bytes.subarray(0, 5)).toString(), '%PDF-')
})

test('the PDF renderer also refuses more than 20,000 table cells', async () => {
  await assert.rejects(exportPdf({ ...file, body: overCells() }, { at: AT }), { reason: 'over_limit', message: 'too_large' })
})

test('a document with too many cells for a PDF still gives a Word file', async () => {
  const word = await exportFile({ ...file, op: 'docx', body: overCells() })
  const zip = await JSZip.loadAsync(word.bytes)
  assert.match(await zip.file('word/document.xml')?.async('string') ?? '', />last</)
})

test('the converter refuses a document with too many pages for a PDF', async () => {
  const text = 'x\u2028'.repeat(21_999) + 'x'
  const body = [p('1', text)]
  assert.ok(text.length <= LIMITS.text)
  assert.ok(Buffer.byteLength(JSON.stringify({ title: file.title, body })) < 1_000_000)
  let converted = false
  await assert.rejects(exportFile({ ...file, op: 'pdf', body }, () => { converted = true }), tooLarge)
  assert.equal(converted, true)
})

test('line and paragraph separators from pasted text end a line and stop no PDF', async () => {
  const { text, items } = await drawn({ title: 'Tên\u2028dài', body: [p('1', 'Một\u2028Hai\u2029Ba'), { type: 'table', id: 't', rows: [['A', 'B'], ['Bốn\u2028Năm', 'C']] }] })
  const at = (said: string) => items.flat().find(item => item.str.includes(said))?.transform[5] ?? NaN
  for (const [above, below] of [['Một', 'Hai'], ['Hai', 'Ba'], ['Bốn', 'Năm']] as const) assert.ok(at(above) > at(below), `${above} is above ${below}`)
  assert.ok(!/[\u2028\u2029□]/.test(text))
})

const lineOf = (said: string, space: string) => `<w:p><w:pPr><w:spacing ${space} w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:t>${said}</w:t></w:r></w:p>`
const spaced = (after: number, before: number, between = '') => {
  return `${lineOf('Trên', `w:before="0" w:after="${after}"`)}${between}${lineOf('Dưới', `w:before="${before}" w:after="0"`)}`
}
const tableOf = (inside: string) => `<w:tbl><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid><w:tr><w:tc>${inside}</w:tc></w:tr></w:tbl>`

async function withWord(inside: string): Promise<ReadPdf> {
  const zip = await JSZip.loadAsync((await exportDocx({ title: 'Thử', body: [p('1', 'Nội dung')], template: template('plain', 'Arial', {}) }, { at: AT })).bytes)
  const xml = await zip.file('word/document.xml')?.async('string') ?? ''
  zip.file('word/document.xml', xml.replace(/<w:sectPr/, `${inside}<w:sectPr`))
  return readPdf(await wordToPdf(await zip.generateAsync({ type: 'uint8array' }), AT))
}

async function gapIn(place: 'body' | 'cell', inside: string): Promise<number> {
  const { items } = await withWord(place === 'cell' ? tableOf(inside) : inside)
  const at = (said: string) => items.flat().find(item => item.str.includes(said))?.transform[5] ?? NaN
  return at('Trên') - at('Dưới')
}

const beside = (after: number, before: number) => gapIn('body', spaced(after, before, tableOf('<w:p/>')))

test('a cell with more space around its words than a page has is drawn once', async () => {
  const wide = '<w:tcPr><w:tcMar><w:top w:type="dxa" w:w="10000"/><w:bottom w:type="dxa" w:w="10000"/></w:tcMar></w:tcPr>'
  const { text, pages } = await withWord(tableOf(`${wide}${lineOf('Trên', '')}`))
  assert.equal(text.split('Trên').length, 2)
  assert.ok(pages.length < 4, `${pages.length} pages`)
})

test('between two paragraphs the larger space counts, not the sum, and a table keeps both', async () => {
  for (const place of ['body', 'cell'] as const) {
    const none = await gapIn(place, spaced(0, 0))
    for (const [after, before, points] of [[240, 360, 18], [360, 240, 18], [200, 0, 10]] as const) {
      const gap = (await gapIn(place, spaced(after, before))) - none
      assert.ok(Math.abs(gap - points) < 0.1, `${place}: after ${after}, before ${before} gives ${gap}`)
    }
  }
  assert.ok(Math.abs((await beside(240, 360)) - (await beside(0, 0)) - 30) < 0.1)
})

test('the size of a paragraph mark gives an empty paragraph its height, and changes no paragraph with text', async () => {
  const marked = (mark: string, said = '') => gapIn('body', spaced(0, 0, `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>${mark}</w:pPr>${said}</w:p>`))
  const large = '<w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="52"/><w:szCs w:val="52"/></w:rPr>'
  const small = '<w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="26"/></w:rPr>'
  const none = await gapIn('body', spaced(0, 0))
  const [tall, low] = [(await marked(large)) - none, (await marked(small)) - none]
  assert.ok(low > 13 && Math.abs(tall - 2 * low) < 0.1, `${low} and ${tall}`)
  const text = '<w:r><w:t>Giữa</w:t></w:r>'
  assert.equal(await marked(large, text), await marked('', text))
})

test('every layout gives a PDF with all its fields empty, and with any one of them filled', async () => {
  for (const layout of ['cong-van', 'legal-memo', 'consulting-memo', 'plain']) {
    const asked = new Set<string>()
    const fieldsWith = (filled: Record<string, string>) => new Proxy(filled, { get: (all, name) => {
      asked.add(String(name))
      return Reflect.get(all, name)
    } })
    const draw = (filled: Record<string, string>) => drawn({ title: 'Thử', body: [p('1', 'Nội dung')], template: { ...template(layout, 'Times New Roman', {}), fields: fieldsWith(filled) } })
    assert.ok((await draw({})).text.includes('Nội dung'), layout)
    for (const field of asked) {
      const said = /date/i.test(field) ? '16/12/2026' : 'Điền vào'
      const { text } = await draw({ [field]: said })
      assert.ok(text.toLowerCase().includes(/date/i.test(field) ? '2026' : 'điền vào'), `${layout}: ${field}`)
    }
    assert.equal(asked.size > 2, layout !== 'plain', `${layout}: ${[...asked].join()}`)
  }
})

test('a chart in a report is a PDF table with every name and number in order, under its own column, and the head on each page', async () => {
  const long = 'Doanh thu từ khách hàng doanh nghiệp vừa và nhỏ tại các tỉnh miền Trung và Tây Nguyên, gồm cả hợp đồng ký lại trong quý và chưa trừ chiết khấu'
  const categories = Array.from({ length: 72 }, (_, i) => (i === 20 ? long : `Kỳ ${i + 1}`))
  const actual = categories.map((_, i) => (i === 3 ? null : i === 4 ? 0 : i === 5 ? -2.75 : i === 6 || i === 7 ? 616.25 : i + 0.5))
  const plan = categories.map((_, i) => (i === 6 ? null : i === 2 || i === 3 ? 323.75 : i * 10))
  const chart = { kind: 'line', categories, series: [{ name: 'Thực hiện (tỷ đồng)', values: actual }, { name: 'Kế hoạch (tỷ đồng)', values: plan }] }
  const report = markdownToBlocks(`Trước.\n\n\`\`\`legan-chart\n${JSON.stringify(chart)}\n\`\`\`\n\nSau.\n`, { reportCharts: true })
  assert.ok(report.ok)
  const { pages, items } = await drawn({ title: 'Báo cáo doanh thu', body: report.value })

  const waiting = categories.map((name, i) => flat([name, ...[actual[i], plan[i]].map(value => String(value ?? '').replace('.', ','))].join(' ')))
  let withRows = 0
  for (const page of pages) {
    if (!waiting.length) break
    const [, rest, ...more] = page.split('Thực hiện (tỷ đồng) Kế hoạch (tỷ đồng)')
    assert.ok(rest !== undefined && !more.length, `the head is once on this page: ${page.slice(0, 200)}`)
    let left = `${rest.trim()} `
    const before = waiting.length
    while (waiting[0] !== undefined && left.startsWith(`${waiting[0]} `)) left = left.slice((waiting.shift() ?? '').length + 1)
    if (waiting.length < before) withRows++
  }
  assert.deepEqual(waiting, [])
  assert.ok(withRows > 1, `${withRows} pages with rows`)

  const lefts = (said: string) => items.flat().filter(item => item.str.includes(said)).map(item => item.transform[4] ?? NaN)
  const [first, second] = [lefts('616,25'), lefts('323,75')]
  assert.deepEqual([first.length, second.length], [2, 2])
  for (const [one = NaN, two = NaN] of [first, second]) assert.ok(Math.abs(one - two) < 0.1, `${one} and ${two}`)
  assert.ok((first[0] ?? NaN) < (second[0] ?? NaN))
})

test('a PDF looks up a font family once across styles and the next PDF looks it up anew', t => {
  const fonts = createFonts()
  const look = { font: 'Custom Georgia', bold: false, italic: false }
  const asked = t.mock.method(RegExp.prototype, 'test')
  const lookups = () => asked.mock.calls.filter(call => call.arguments[0] === look.font).length
  fonts.faceOf(look)
  const first = lookups()
  assert.ok(first > 0)
  fonts.faceOf({ ...look, bold: true })
  fonts.faceOf({ ...look, italic: true })
  assert.equal(lookups(), first)
  createFonts().faceOf(look)
  assert.equal(lookups(), 2 * first)
})
