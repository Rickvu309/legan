import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { exportDocx } from './docx.ts'
import { pageFormat } from './docxLayout.ts'
import { markdownToBlocks } from './markdown.ts'
import type { DocumentBody } from './model.ts'
import { assertPackage, count, part, unzip } from './ooxml.testkit.ts'

const AT = new Date('2026-12-16T09:00:00Z')
const twips = (mm: number) => Math.round(mm * 1440 / 25.4)

const BODY: DocumentBody = [
  { id: 'b1', type: 'h', level: 1, text: 'Tóm tắt' },
  { id: 'b2', type: 'h', text: 'Vấn đề pháp lý' },
  { id: 'b3', type: 'h', level: 3, text: 'Chi tiết' },
  { id: 'b4', type: 'p', text: 'Đậm nghiêng gạch chân gạch mã liên kết', html: '<b>Đậm</b> <i>nghiêng</i> <u>gạch chân</u> <s>gạch</s> <code>mã</code> <a href="https://legan.app/a?b=1&amp;c=2">liên kết</a>' },
  { id: 'b5', type: 'p', text: 'Dòng một\nDòng hai' },
  { id: 'b6', type: 'li', text: 'Ý một' },
  { id: 'b7', type: 'li', text: 'Ý hai' },
  { id: 'b8', type: 'ol', text: 'Bước một' },
  { id: 'b9', type: 'ol', text: 'Bước hai' },
  { id: 'b10', type: 'p', text: 'Ngắt danh sách' },
  { id: 'b11', type: 'ol', text: 'Đánh số lại' },
  { id: 'b12', type: 'check', done: true, text: 'Xong' },
  { id: 'b13', type: 'check', done: false, text: 'Chưa' },
  { id: 'b14', type: 'quote', text: 'Trích dẫn' },
  { id: 'b15', type: 'callout', text: 'Lưu ý' },
  { id: 'b16', type: 'code', text: 'a < b && c' },
  { id: 'b17', type: 'table', rows: [['Rủi ro', 'Mức độ'], ['Mất quyền gia hạn', 'Cao'], ['<&>"', '']] },
  { id: 'b18', type: 'issue', ref: 'MKT-1' },
  { id: 'b19', type: 'p', text: 'local link', html: '<a href="/docs/a">local link</a>' },
  { id: 'b20', type: 'p', text: '' },
]

async function exported(title: string, body: DocumentBody) {
  const file = await exportDocx({ title, body }, { at: AT })
  const parts = await unzip(file.bytes)
  assertPackage(parts)
  return { file, parts, xml: part(parts, 'word/document.xml') }
}

const paragraphs = (xml: string) => [...xml.matchAll(/<w:p\/>|<w:p>([\s\S]*?)<\/w:p>|<w:p [^>]*>([\s\S]*?)<\/w:p>/g)].map(m => m[1] ?? m[2] ?? '')
const textOf = (p: string) => [...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('')
const styleOf = (p: string) => /<w:pStyle w:val="([^"]+)"\/>/.exec(p)?.[1] ?? null
const numOf = (p: string) => /<w:numId w:val="(\d+)"\/>/.exec(p)?.[1] ?? null

test('a document exports as a Word file with real headings, lists, tables and links', async () => {
  const { file, parts, xml } = await exported('Bản ghi nhớ: rủi ro / gia hạn?', BODY)
  assert.equal(file.fileName, 'Bản ghi nhớ- rủi ro - gia hạn-.docx')
  assert.equal(file.contentType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')

  const ps = paragraphs(xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, '')).filter(p => !/<w:sectPr/.test(p) || textOf(p))
  assert.deepEqual(ps.map(p => [styleOf(p), textOf(p)]), [
    ['Title', 'Bản ghi nhớ: rủi ro / gia hạn?'],
    ['Heading1', 'Tóm tắt'],
    ['Heading2', 'Vấn đề pháp lý'],
    ['Heading3', 'Chi tiết'],
    [null, 'Đậm nghiêng gạch chân gạch mã liên kết'],
    [null, 'Dòng mộtDòng hai'],
    ['ListParagraph', 'Ý một'],
    ['ListParagraph', 'Ý hai'],
    ['ListParagraph', 'Bước một'],
    ['ListParagraph', 'Bước hai'],
    [null, 'Ngắt danh sách'],
    ['ListParagraph', 'Đánh số lại'],
    ['ListParagraph', 'Xong'],
    ['ListParagraph', 'Chưa'],
    ['Quote', 'Trích dẫn'],
    ['Callout', 'Lưu ý'],
    ['Code', 'a < b && c'],
    [null, ''],
    [null, 'Issue MKT-1'],
    [null, 'local link'],
    [null, ''],
  ].map(([s, t]) => [s, (t as string).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')]))

  const byText = (t: string) => ps.find(p => textOf(p) === t) as string
  const bullets = numOf(byText('Ý một'))
  assert.ok(bullets)
  assert.equal(numOf(byText('Ý hai')), bullets)
  const first = numOf(byText('Bước một'))
  assert.equal(numOf(byText('Bước hai')), first)
  const restarted = numOf(byText('Đánh số lại'))
  assert.ok(first && restarted && first !== restarted && first !== bullets)
  assert.ok(numOf(byText('Xong')) !== numOf(byText('Chưa')))
  assert.match(byText('Dòng mộtDòng hai'), /<w:br\/>/)

  const rich = byText('Đậm nghiêng gạch chân gạch mã liên kết')
  assert.match(rich, /<w:b\/>[\s\S]*<w:t[^>]*>Đậm<\/w:t>/)
  assert.match(rich, /<w:i\/>[\s\S]*<w:t[^>]*>nghiêng<\/w:t>/)
  assert.match(rich, /<w:u w:val="single"\/>[\s\S]*<w:t[^>]*>gạch chân<\/w:t>/)
  assert.match(rich, /<w:strike\/>[\s\S]*<w:t[^>]*>gạch<\/w:t>/)
  assert.match(rich, /<w:rFonts w:ascii="Courier New"[\s\S]*<w:t[^>]*>mã<\/w:t>/)
  const link = /<w:hyperlink [^>]*r:id="([^"]+)"[^>]*>[\s\S]*?<w:rStyle w:val="Hyperlink"\/>[\s\S]*?liên kết[\s\S]*?<\/w:hyperlink>/.exec(rich)
  assert.ok(link, 'hyperlink with the Hyperlink style')
  const rels = part(parts, 'word/_rels/document.xml.rels')
  assert.match(rels, new RegExp(`Id="${link[1]}"[^>]*Target="https://legan.app/a\\?b=1&amp;c=2"[^>]*TargetMode="External"|Target="https://legan.app/a\\?b=1&amp;c=2"[^>]*TargetMode="External"[^>]*Id="${link[1]}"`))
  assert.equal(count(xml, /<w:hyperlink /), 1)

  const table = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml)?.[0] ?? ''
  assert.equal(count(table, /<w:tr>|<w:tr /), 3)
  assert.equal(count(table, /<w:tc>|<w:tc /), 6)
  assert.match(table, /<w:tblHeader\/>/)
  assert.match(table, /&lt;&amp;&gt;&quot;/)

  const styles = part(parts, 'word/styles.xml')
  for (const [id, name, level] of [['Title', 'Title', null], ['Heading1', 'Heading 1', 0], ['Heading2', 'Heading 2', 1], ['Heading3', 'Heading 3', 2]] as const) {
    const style = new RegExp(`<w:style w:type="paragraph" w:styleId="${id}">[\\s\\S]*?</w:style>`).exec(styles)?.[0] ?? ''
    assert.match(style, new RegExp(`<w:name w:val="${name}"/>`))
    if (level !== null) assert.match(style, new RegExp(`<w:outlineLvl w:val="${level}"/>`))
  }
  const defaults = /<w:docDefaults>[\s\S]*?<\/w:docDefaults>/.exec(styles)?.[0] ?? ''
  assert.match(defaults, /<w:rFonts w:ascii="Calibri" w:cs="Calibri" w:eastAsia="Calibri" w:hAnsi="Calibri"\/>/)
  assert.match(defaults, /<w:lang w:val="vi-VN"\/>/)
  assert.match(defaults, /w:lineRule="auto"/)

  const numbering = part(parts, 'word/numbering.xml')
  assert.match(numbering, /<w:numFmt w:val="decimal"\/>/)
  assert.match(numbering, /<w:numFmt w:val="bullet"\/>[\s\S]*<w:lvlText w:val="•"\/>/)
  assert.match(numbering, /<w:lvlText w:val="☐"\/>/)
  assert.match(numbering, /<w:lvlText w:val="☑"\/>/)

  const core = part(parts, 'docProps/core.xml')
  assert.match(core, /<dc:title>Bản ghi nhớ: rủi ro \/ gia hạn\?<\/dc:title>/)
  assert.match(core, /<dcterms:modified[^>]*>2026-12-16T09:00:00Z<\/dcterms:modified>/)
})

test('Vietnamese in decomposed form is written precomposed', async () => {
  const text = 'Hợp đồng thuê hết hạn ngày 31/03/2027'
  const { xml, parts } = await exported(text.normalize('NFD'), [{ id: 'a', type: 'p', text: text.normalize('NFD') }, { id: 'b', type: 'table', rows: [[text.normalize('NFD')]] }])
  assert.equal(count(xml, new RegExp(text.replace(/\//g, '\\/'))), 3)
  assert.equal(xml.normalize('NFC'), xml)
  assert.match(part(parts, 'docProps/core.xml'), new RegExp(`<dc:title>${text.replace(/\//g, '\\/')}</dc:title>`))
})

test('an empty document with no title still opens', async () => {
  const { file, xml } = await exported('', [])
  assert.equal(file.fileName, 'Untitled.docx')
  assert.equal(count(xml, /<w:t[ >]/), 0)
  assert.match(xml, /<w:body>[\s\S]*<w:sectPr/)
})

test('a very long table and a document made from Markdown export', async () => {
  const rows = [['STT', 'Tên'], ...Array.from({ length: 3000 }, (_, i) => [String(i + 1), `Hàng ${i + 1}`])]
  const { xml } = await exported('Bảng dài', [{ id: 't', type: 'table', rows }])
  assert.equal(count(xml, /<w:tr>|<w:tr /), 3001)
  assert.equal(count(xml, /<w:tblHeader\/>/), 1)

  const body = markdownToBlocks('# Tiêu đề\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |\n')
  assert.ok(body.ok)
  const fromMarkdown = await exported('Từ Markdown', body.value)
  assert.equal(count(fromMarkdown.xml, /<w:pStyle w:val="Heading1"\/>/), 1)
  assert.equal(count(fromMarkdown.xml, /<w:numId /), 2)
  assert.equal(count(fromMarkdown.xml, /<w:tbl>/), 1)
})

test('control characters and unsafe link targets never reach the file', async () => {
  const { xml, parts } = await exported('a\u0001b', [
    { id: 'a', type: 'p', text: 'x\u0000y\u001Fz' },
    { id: 'b', type: 'p', text: 'click', html: '<a href="javascript:alert(1)">click</a>' },
  ])
  assert.ok(Array.from(xml).every(ch => ch.charCodeAt(0) >= 0x20 || ch === '\n' || ch === '\r' || ch === '\t'))
  assert.match(xml, />xyz</)
  assert.equal(count(xml, /<w:hyperlink /), 0)
  assert.doesNotMatch(part(parts, 'word/_rels/document.xml.rels'), /javascript/)
})

const styled = (xml: string) => paragraphs(xml).filter(p => textOf(p)).map(p => [styleOf(p), textOf(p)])

test('a body that opens with the title as a heading shows the title once, as the title', async () => {
  const { xml } = await exported('Báo cáo quý 1', [{ id: 'e', type: 'p', text: '' }, { id: 'h', type: 'h', level: 1, text: 'Báo cáo Quý 1' }, { id: 'p', type: 'p', text: 'Nội dung.' }])
  assert.deepEqual(styled(xml), [['Title', 'Báo cáo quý 1'], [null, 'Nội dung.']])
  const other = await exported('Báo cáo quý 1', [{ id: 'h', type: 'h', level: 1, text: 'Tóm tắt' }])
  assert.deepEqual(styled(other.xml), [['Title', 'Báo cáo quý 1'], ['Heading1', 'Tóm tắt']])
})

const LONG_REPORT: DocumentBody = [
  { id: 'h1', type: 'h', level: 1, text: 'Tóm tắt' },
  { id: 'p1', type: 'p', text: 'Doanh thu tăng đều. '.repeat(110) },
  { id: 'h2', type: 'h', level: 1, text: 'Kết quả' },
  { id: 'p2', type: 'p', text: 'Doanh thu tăng đều. '.repeat(110) },
]
const headerFiles = (parts: Awaited<ReturnType<typeof unzip>>) => [...parts.keys()].filter(k => /^word\/header\d*\.xml$/.test(k))

test('a long report opens with a cover that carries no page number, and names itself on every later page', async () => {
  const { xml, parts } = await exported('Báo cáo quý 1', LONG_REPORT)
  assert.equal(count(xml, /<w:sectPr/), 2)
  assert.deepEqual(styled(xml).slice(0, 3), [['Title', 'Báo cáo quý 1'], [null, 'Tháng 12 năm 2026'], ['Heading1', 'Tóm tắt']])
  assert.doesNotMatch(/<w:sectPr[\s\S]*?<\/w:sectPr>/.exec(xml)?.[0] ?? '', /(header|footer)Reference/)
  const [header] = headerFiles(parts)
  assert.match(part(parts, header ?? ''), /Báo cáo quý 1/)
  const english = await exported('Q1 review', [{ id: 'h1', type: 'h', text: 'Summary' }, { id: 'p1', type: 'p', text: 'Ms. Ngọc met Mr. Hiếu about the Thảo Điền plot and agreed to sell. '.repeat(70) }, { id: 'h2', type: 'h', text: 'Next' }])
  assert.deepEqual(styled(english.xml)[1], [null, 'December 2026'])
})

test('a short note and every template stay without a cover', async () => {
  const note = await exported('Ghi chú', [{ id: 'h', type: 'h', text: 'Việc cần làm' }, { id: 'h2', type: 'h', text: 'Hạn' }, { id: 'p', type: 'p', text: 'Gửi trước thứ Sáu.' }])
  assert.equal(count(note.xml, /<w:sectPr/), 1)
  assert.deepEqual(headerFiles(note.parts), [])
  for (const layout of ['cong-van', 'legal-memo', 'consulting-memo', 'dt-custom']) {
    const { xml } = await templated('Báo cáo quý 1', LONG_REPORT, { layout, format: pageFormat(CONG_VAN_FORMAT), guidelines: [], fields: {} })
    assert.equal(count(xml, /<w:sectPr/), 1, layout)
  }
})

test('a table right-aligns its number columns and sets the total row bold', async () => {
  const { xml } = await exported('Bảng', [{ id: 't', type: 'table', rows: [['Tháng', 'Hoàn vốn', 'Ghi chú'], ['1', '7,0 lần', '3 cửa hàng mở'], ['Cộng', '193 tỷ', '']] }])
  const cells = [...xml.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map(m => m[0])
  assert.deepEqual(cells.map(c => /<w:jc w:val="right"\/>/.test(c)), [false, true, false, false, true, false, false, true, false])
  assert.deepEqual(cells.map(c => /<w:b\/>/.test(c)), [true, true, true, false, false, false, true, true, true])
  const step = await exported('Bảng', [{ id: 't', type: 'table', rows: [['Cách tính', 'Giá'], ['Theo thư chào', '315'], ['Cộng thêm đầu tư', '394']] }])
  assert.equal(count(step.xml, /<w:b\/>/), 2)
})

const regionRow = (label: string) => [label, '36', '186,9', '25,5%', '2,6%', '4.786', '37', '14,4%', '47%']

const monthRows = (n: number) => [['Tháng', 'Số'], ...Array.from({ length: n }, (_, i) => [`T${i}`, String(i)])]

const keptIn = async (n: number) => count((await exported('Bảng', [{ id: 't', type: 'table', rows: monthRows(n) }])).xml, /<w:keepNext\/>/)

test('no style or paragraph leaves its line height without a rule, which LibreOffice reads as a fixed height that crowds Vietnamese marks', async () => {
  const { xml, styles } = await templated('Ghi nhớ', BODY, { layout: 'legal-memo', format: pageFormat(MEMO_FORMAT), guidelines: [], fields: {} })
  const spacings = (xml + styles).match(/<w:spacing [^>]*w:line="[^>]*>/g) ?? []
  assert.ok(spacings.length > 5)
  assert.deepEqual(spacings.filter(s => !s.includes('w:lineRule="auto"')), [])
})

test('a short table stays on one page, and a long one may break after any row but its header', async () => {
  assert.equal(await keptIn(3), 6)
  assert.equal(await keptIn(40), 2)
})

test('a wide table keeps every number on one line and fills the page width', async () => {
  const { xml } = await exported('Bảng', [{ id: 't', type: 'table', rows: [['Khu vực', 'Cửa hàng', 'Doanh thu (tỷ đồng)', 'Biên gộp', 'Hao hụt', 'Hao hụt (triệu đồng)', 'Ngày tồn kho', 'Nhân sự/ doanh thu', 'Nghỉ việc'], regionRow('Quận 1 - Quận 3'), regionRow('Bình Dương')] }])
  const widths = [...xml.matchAll(/<w:gridCol w:w="(\d+)"/g)].map(m => Number(m[1]))
  const total = widths.reduce((a, b) => a + b, 0)
  assert.equal(widths.length, 9)
  assert.ok(widths.every(w => w >= 700), String(widths))
  assert.ok(total <= twips(160) && total > twips(160) - 10, String(total))
})

test('Vietnamese spacing: no space before punctuation or %, and a number never parts from its unit; code stays as typed', async () => {
  const { xml } = await exported('Số liệu', [
    { id: 'a', type: 'p', text: 'Đạt 431,1 triệu đồng , tăng 34 % .' },
    { id: 'b', type: 'code', text: 'a , b % c' },
    { id: 'c', type: 'p', text: 'Chạy a :b và .env' },
  ])
  assert.deepEqual(paragraphs(xml).map(textOf).filter(Boolean), ['Số liệu', 'Đạt 431,1\u00a0triệu đồng, tăng 34%.', 'a , b % c', 'Chạy a :b và .env'])
})

const pgMar = (xml: string) => Object.fromEntries([...(/<w:pgMar [^>]*>/.exec(xml)?.[0] ?? '').matchAll(/w:(\w+)="(\d+)"/g)].map(([, k, v]) => [k, Number(v)]))
const allText = (xml: string) => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('')

const MEMO_FORMAT = { paper: 'A4', width: 210, height: 297, margins: { top: 25, bottom: 25, left: 30, right: 20 }, font: 'Times New Roman', size: 13, line: 1.3, indent: 0, after: 6, align: 'justify' }
const CONG_VAN_FORMAT = { width: 210, height: 297, margins: { top: 20, bottom: 20, left: 30, right: 15 }, font: 'Times New Roman', size: 14, line: 1.15, indent: 10, after: 6, align: 'justify' }

async function templated(title: string, body: DocumentBody, template: Parameters<typeof exportDocx>[0]['template']) {
  const file = await exportDocx({ title, body, template }, { at: AT })
  const parts = await unzip(file.bytes)
  assertPackage(parts)
  return { file, parts, xml: part(parts, 'word/document.xml'), styles: part(parts, 'word/styles.xml') }
}

test('a legal memo exports with its template’s page, font, header block and field values', async () => {
  const { file, xml, styles } = await templated('Rủi ro gia hạn', [{ id: 'h', type: 'h', level: 1, text: 'I. Tóm tắt' }, { id: 'p', type: 'p', text: 'Gửi thông báo trước 24/12.' }], {
    layout: 'legal-memo', format: pageFormat(MEMO_FORMAT), guidelines: ['answer-first', 'confidential'],
    fields: { to: 'Công ty TNHH Bình Minh', from: 'Luật sư An', date: '16/12/2026', re: 'Gia hạn hợp đồng thuê' },
  })
  assert.equal(file.fileName, 'Rủi ro gia hạn.docx')
  const m = pgMar(xml)
  assert.deepEqual([m['top'], m['bottom'], m['left'], m['right']], [25, 25, 30, 20].map(twips))
  assert.match(styles, /w:ascii="Times New Roman"/)
  assert.match(styles, /<w:sz w:val="26"\/>/)
  assert.match(styles, /<w:jc w:val="both"\/>/)
  const text = allText(xml)
  for (const piece of ['BẢN GHI NHỚ PHÁP LÝ', 'Bảo mật, đặc quyền luật sư và khách hàng', 'Gửi:', 'Công ty TNHH Bình Minh', 'Từ:', 'Luật sư An', 'V/v:', 'Gia hạn hợp đồng thuê', 'I. Tóm tắt', 'Gửi thông báo trước 24/12.']) assert.ok(text.includes(piece), piece)
  assert.doesNotMatch(xml, /w:val="Title"/)
  assert.match(xml, /<w:pStyle w:val="Heading1"\/>/)
})

test('a công văn exports with the Nghị định 30 header, a long date, the signature block and no page number on page one', async () => {
  const { xml, parts, styles } = await templated('Công văn gia hạn', [{ id: 'p', type: 'p', text: 'Công ty kính đề nghị Quý Sở xem xét.' }], {
    layout: 'cong-van', format: pageFormat(CONG_VAN_FORMAT), guidelines: [],
    fields: { org: 'Công ty Hưng Thịnh', number: '126/2026/CV-HT', place: 'Hà Nội', date: '16/12/2026', subject: 'V/v gia hạn', recipient: 'Sở Tài chính Hà Nội', signerTitle: 'Tổng Giám đốc', signer: 'Lê Nam', cc: 'Như trên;\nLưu: VT.' },
  })
  const m = pgMar(xml)
  assert.deepEqual([m['top'], m['bottom'], m['left'], m['right']], [20, 20, 30, 15].map(twips))
  const text = allText(xml)
  for (const piece of ['CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', 'Độc lập - Tự do - Hạnh phúc', 'Số: 126/2026/CV-HT', 'Hà Nội, ngày 16 tháng 12 năm 2026', 'Kính gửi: Sở Tài chính Hà Nội', 'Nơi nhận:', '- Lưu: VT.', 'Lê Nam']) assert.ok(text.includes(piece), piece)
  assert.match(xml, /<w:titlePg\/>/)
  assert.match(xml, /<w:ind w:firstLine="567"\/>/)
  assert.match(styles, /<w:docDefaults>[\s\S]*?w:ascii="Times New Roman"[\s\S]*?<w:sz w:val="28"\/>[\s\S]*?<\/w:docDefaults>/)
  assert.doesNotMatch(xml + styles, /Calibri|0E4A2E|EEF2EA/)
  assert.ok([...parts.keys()].some(k => /^word\/header\d*\.xml$/.test(k)))
})

test('a template with a broken page format falls back to a plain A4 page, and a custom layout prints the title above the body', async () => {
  const { xml } = await templated('Thư mời', [{ id: 'p', type: 'p', text: 'Nội dung.' }], {
    layout: 'dt-custom', format: pageFormat({ width: 'wide', margins: { left: 150, right: 150 }, font: 12, size: 900 }), guidelines: [], fields: {},
  })
  const m = pgMar(xml)
  assert.deepEqual([m['top'], m['left'], m['right']], [25, 25, 25].map(twips))
  assert.match(xml, /<w:pgSz w:w="11906" w:h="16838"/)
  assert.ok(allText(xml).startsWith('Thư mờiNội dung.'))
})

test('the wall clock never reaches a Word export: the same date gives the same bytes, and every part carries that date', async t => {
  const body = BODY.filter(b => !('html' in b))
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-03-01T10:00:00Z') })
  const first = await exportDocx({ title: 'Bản ghi nhớ', body }, { at: AT })
  t.mock.timers.tick(7_000)
  const second = await exportDocx({ title: 'Bản ghi nhớ', body }, { at: AT })
  assert.deepEqual(second.bytes, first.bytes)
  const zip = await JSZip.loadAsync(second.bytes)
  for (const file of Object.values(zip.files)) assert.equal(file.date.toISOString(), '2026-12-16T09:00:00.000Z', file.name)
  assert.match(part(await unzip(second.bytes), 'docProps/core.xml'), /<dcterms:created[^>]*>2026-12-16T09:00:00Z<\/dcterms:created>/)
})

test('a document exported with no date still opens and carries the wall clock as before', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-03-01T10:00:00Z') })
  const file = await exportDocx({ title: 'Bản ghi nhớ', body: BODY })
  const parts = await unzip(file.bytes)
  assertPackage(parts)
  assert.match(part(parts, 'docProps/core.xml'), /<dcterms:created[^>]*>2027-03-01T10:00:00.000Z<\/dcterms:created>/)
})
