import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { png } from './pictures.testkit.ts'
import type { DrawnPicture } from './pictures.ts'
import JSZip from 'jszip'
import { exportDocx } from './docx.ts'
import { pageFormat } from './docxLayout.ts'
import { endsInTotal } from './docxText.ts'
import { blocksToMarkdown, markdownToBlocks } from './markdown.ts'
import type { DocumentBody } from './model.ts'
import { assertPackage, count, part, unzip } from './ooxml.testkit.ts'
import type { ReportChart } from './reportChart.ts'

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
  assert.match(xml, /Hàng 1<.*Hàng 1500<.*Hàng 3000</s)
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
})

const LONG_REPORT: DocumentBody = [
  { id: 'h1', type: 'h', level: 1, text: 'Tóm tắt' },
  { id: 'p1', type: 'p', text: 'Doanh thu tăng đều. '.repeat(110) },
  { id: 'h2', type: 'h', level: 1, text: 'Kết quả' },
  { id: 'p2', type: 'p', text: 'Doanh thu tăng đều. '.repeat(110) },
]
const headerFiles = (parts: Awaited<ReturnType<typeof unzip>>) => [...parts.keys()].filter(k => /^word\/header\d*\.xml$/.test(k))

test('a report opens with its title and names itself in the header of every page but the first, which still has its number', async () => {
  const { xml, parts } = await exported('Báo cáo quý 1', LONG_REPORT)
  assert.equal(count(xml, /<w:sectPr/), 1)
  assert.deepEqual(styled(xml).slice(0, 2), [['Title', 'Báo cáo quý 1'], ['Heading1', 'Tóm tắt']])
  assert.match(xml, /<w:titlePg\/>/)
  assert.deepEqual(headerFiles(parts).map(f => allText(part(parts, f))).toSorted(), ['', 'Báo cáo quý 1'])
  const footers = [...parts.keys()].filter(k => /^word\/footer\d*\.xml$/.test(k))
  assert.equal(footers.length, 2)
  for (const f of footers) assert.match(part(parts, f), /PAGE/)
})

const openingOf = async (title: string, body: DocumentBody, project: string | null) =>
  styled(part(await unzip((await exportDocx({ title, project, body }, { at: AT })).bytes), 'word/document.xml'))

test('a block under the title says who the report is for and its project, in the document’s own words, and adds nothing the document does not say', async () => {
  const address = { id: 'a', type: 'p' as const, text: 'Kính gửi: Ban đầu tư, Hồ Phong\nNgày 22/12/2026' }
  const note: DocumentBody = [{ id: 'p', type: 'p', text: 'Nội dung.' }]
  assert.deepEqual(await openingOf('Thẩm định', [address, ...note], 'Thương vụ bao bì'), [['Title', 'Thẩm định'], ['Opening', 'Kính gửi: Ban đầu tư, Hồ PhongNgày 22/12/2026'], ['Opening', 'Thương vụ bao bì'], [null, 'Nội dung.']])
  assert.deepEqual(await openingOf('Thẩm định', note, 'thẩm định'), [['Title', 'Thẩm định'], [null, 'Nội dung.']])
  assert.deepEqual(await openingOf('Thẩm định', note, null), [['Title', 'Thẩm định'], [null, 'Nội dung.']])
})

const wordCounts = (texts: string[]) => {
  const counts = new Map<string, number>()
  for (const word of texts.join(' ').split(/\s+/).filter(Boolean)) counts.set(word, (counts.get(word) ?? 0) + 1)
  return counts
}

const textsOf = (xml: string) => xml.replace(/<w:br\/>/g, '<w:t> </w:t>').split('</w:p>').map(allText)

test('a report keeps every word of the document, each as often as it was written, and only its project is added', async () => {
  const address = { id: 'a', type: 'p' as const, text: 'Kính gửi: Ban đầu tư, Hồ Phong\nTừ: Nhóm tư vấn\nNgày 22/12/2026', html: '<b>Kính gửi:</b> Ban đầu tư, Hồ Phong\n<b>Từ:</b> Nhóm tư vấn\n<b>Ngày</b> 22/12/2026' }
  const written: DocumentBody = [{ id: 'e', type: 'p', text: '' }, { id: 't', type: 'h', level: 1, text: 'Báo cáo thẩm định' }, address, ...LONG_REPORT, { id: 'tb', type: 'table', rows: [['Tháng', 'Số'], ['Một', '10'], ['Hai', '20']] }, { id: 'l', type: 'li', text: 'Việc cuối cùng.' }]
  const parts = await unzip((await exportDocx({ title: 'Báo cáo thẩm định', project: 'Thương vụ', body: written }, { at: AT })).bytes)
  const xml = part(parts, 'word/document.xml')
  const source = written.flatMap(b => (b.type === 'table' ? b.rows.flat() : 'text' in b ? [b.text ?? ''] : []))
  assert.deepEqual(wordCounts(textsOf(xml)), wordCounts(['Thương vụ', ...source]))
})

const factLines = (...texts: string[]): DocumentBody => texts.map((text, i) => ({ id: `f${i}`, type: 'p', text }))

test('separate lines that say who, when and which project all move up together, once each, and the first sentence of the report does not', async () => {
  const report: DocumentBody = [{ id: 'h', type: 'h', text: 'Tóm tắt' }, { id: 'p', type: 'p', text: 'Nên ký.' }]
  const cases: [string, string, DocumentBody][] = [
    ['Market review', 'Falcon', factLines('Prepared for: Banyan Crest', 'Date: 22 December 2026', '', 'Project: Falcon')],
    ['Thẩm định sơ bộ', 'Chim Ưng', factLines('Kính gửi: Ban đầu tư', 'Hà Nội, ngày 22 tháng 12 năm 2026', 'Dự án: Chim Ưng')],
    ['Thẩm định sơ bộ', '', factLines('Kính gửi: Ban đầu tư', 'TP. Hồ Chí Minh, ngày 22 tháng 12 năm 2026', 'Từ: Nhóm tư vấn')],
    ['Thẩm định sơ bộ', '', factLines('Kính gửi: Ban đầu tư', 'TP.HCM, ngày 22/12/2026')],
    ['Thẩm định sơ bộ', 'Chim Ưng nội bộ', factLines('Kính gửi: Ban đầu tư', 'Dự án: Chim Ưng', 'Ngày 22/12/2026')],
  ]
  for (const [title, project, facts] of cases) {
    const body = [...facts, ...report]
    const got = await openingOf(title, body, project)
    const said = facts.flatMap(b => ('text' in b && b.text ? [b.text] : []))
    assert.deepEqual(got, [['Title', title], ...said.map(text => ['Opening', text]), ['Heading2', 'Tóm tắt'], [null, 'Nên ký.']])
  }
  const sentence = 'Ngày 5 tháng 3 năm 2026, hai bên đã họp và chưa thống nhất giá.'
  assert.deepEqual(await openingOf('Biên bản', factLines(sentence), null), [['Title', 'Biên bản'], [null, sentence]])
})

test('a paragraph stays on the page of the table or list it introduces', async () => {
  const { xml } = await exported('Ghi chú', [{ id: 'a', type: 'p', text: 'Ba việc:' }, { id: 'b', type: 'li', text: 'Một' }, { id: 'c', type: 'p', text: 'Hết.' }, { id: 'd', type: 'p', text: 'Cuối.' }])
  assert.deepEqual(paragraphs(xml).filter(p => /<w:keepNext\/>/.test(p)).map(textOf), ['Ba việc:'])
})

test('a last row is a total only when its label says so, and a “Toàn …” row only when its numbers add up too', () => {
  const head = ['Khu vực', 'Cửa hàng', 'Doanh thu', 'Biên gộp']
  const regions = [['Quận 1', '7', '52,4', '27,8%'], ['Quận 7', '6', '38,9', '26,1%'], ['Thủ Đức', '9', '1.041,3', '24,2%']]
  const months = [['Month', 'Orders'], ['Jan', '10'], ['Feb', '20'], ['Mar', '30']]
  const cases: [string[][], boolean][] = [
    [[...months, ['Apr', '60']], false],
    [[head, ...regions, ['Bình Dương', '22', '1.132,6', '25,5%']], false],
    [[head, ...regions, ['Toàn chuỗi', '22', '1.132,6', '25,5%']], true],
    [[head, ...regions, ['Toàn cầu', '40', '9.000', '30%']], false],
    [[['Item', 'Value'], ['Total', '42']], true],
    [[...months, ['Grand total:', '61']], true],
    [[head, ...regions, ['Tổng cộng', '', '1.100', '']], true],
    [[head, ...regions, ['Cộng', '22', '1.132,6', '']], true],
    [[['Cách tính', 'Giá'], ['Theo thư chào', '315'], ['Cộng thêm đầu tư', '394']], false],
    [[['Người', 'Chức danh'], ['An', 'Luật sư'], ['Tổng Giám đốc', 'Lê Nam']], false],
    [[['Vị trí', 'Lương (triệu)'], ['Kế toán', '20'], ['Tổng Giám đốc', '90']], false],
  ]
  for (const [rows, total] of cases) assert.equal(endsInTotal(rows), total, rows.at(-1)?.join(' | '))
})

test('no template takes the house opening block or its running header', async () => {
  for (const layout of ['legal-memo', 'consulting-memo', 'dt-custom']) {
    const { xml, parts } = await templated('Báo cáo quý 1', [{ id: 'a', type: 'p', text: 'Kính gửi: Ban đầu tư' }, ...LONG_REPORT], { layout, format: pageFormat(MEMO_FORMAT), guidelines: [], fields: {} })
    assert.doesNotMatch(xml, /w:val="Opening"/, layout)
    assert.deepEqual(headerFiles(parts), [], layout)
  }
})

test('a table right-aligns its number columns and sets the total row bold', async () => {
  const { xml } = await exported('Bảng', [{ id: 't', type: 'table', rows: [['Tháng', 'Hoàn vốn', 'Ghi chú'], ['1', '7,0 lần', '3 cửa hàng mở'], ['Cộng', '193 tỷ', 'cả chuỗi']] }])
  const cells = [...xml.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map(m => m[0])
  assert.deepEqual(cells.map(c => /<w:jc w:val="right"\/>/.test(c)), [false, true, false, false, true, false, false, true, false])
  assert.deepEqual(cells.map(c => /<w:b\/>/.test(c)), [true, true, true, false, false, false, true, true, true])
  const step = await exported('Bảng', [{ id: 't', type: 'table', rows: [['Cách tính', 'Giá'], ['Theo thư chào', '315'], ['Cộng thêm đầu tư', '394']] }])
  assert.equal(count(step.xml, /<w:b\/>/), 2)
})

const sourceLink = (n: number) => `<a href="https://nguon.vn/${n}">Xem nguồn</a>`

const linksByRow = async (table: { rows: string[][]; cellHtml: (string | null)[][] }) => {
  const { xml, parts } = await exported('Bảng', [{ id: 't', type: 'table', ...table }])
  const rels = new Map([...part(parts, 'word/_rels/document.xml.rels').matchAll(/<Relationship [^>]*>/g)].map(m => [/Id="([^"]+)"/.exec(m[0])?.[1], /Target="([^"]+)"/.exec(m[0])?.[1]]))
  return { xml, links: [...xml.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map(m => rels.get(/<w:hyperlink [^>]*r:id="([^"]+)"/.exec(m[0])?.[1])) }
}

test('links and bold text inside a table cell reach the Word file, and a link never lands on another cell with the same text', async () => {
  const rows = [['Doanh nghiệp', 'Nguồn'], ['Viettel Post', 'Xem nguồn'], ['Delhivery', 'Xem nguồn'], ['Shadowfax', 'Xem nguồn']]
  const cellHtml = [[], ['<b>Viettel</b> Post', sourceLink(1)], [null, sourceLink(2)], [null, sourceLink(3)]]
  const whole = await linksByRow({ rows, cellHtml })
  assert.deepEqual(whole.links, [undefined, 'https://nguon.vn/1', 'https://nguon.vn/2', 'https://nguon.vn/3'])
  assert.match(whole.xml, /<w:b\/>[^/]*<\/w:rPr><w:t [^>]*>Viettel<|<w:b\/><w:bCs\/><\/w:rPr><w:t [^>]*>Viettel</)
  const shifted = await linksByRow({ rows: rows.toSpliced(1, 1), cellHtml })
  assert.deepEqual(shifted.links, [undefined, undefined, undefined])
  const edited = await linksByRow({ rows: rows.with(2, ['Delhivery', 'Chưa có nguồn']), cellHtml })
  assert.deepEqual(edited.links, [undefined, 'https://nguon.vn/1', undefined, 'https://nguon.vn/3'])
})

test('a document that names the mark of a table in its text keeps that text and its tables', async () => {
  const mark = '<legan:rows n="0"/>'
  const { xml } = await exported('Bảng', [{ id: 'p', type: 'p', text: mark }, { id: 't', type: 'table', rows: [['Kho'], [mark]] }])
  assert.deepEqual(paragraphs(xml).map(textOf).filter(Boolean), ['Bảng', ...Array.from([mark, 'Kho', mark], text => text.replace(/[<>"]/g, sign => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign] ?? ''))])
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

test('a small table stays on one page, and a longer one breaks only where two rows stay with its header and two at its end', async () => {
  assert.equal(await keptIn(3), 6)
  assert.equal(await keptIn(40), 6)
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

const cellsIn = (xml: string) => (xml.match(/<w:tr>[\s\S]*?<\/w:tr>/g) ?? []).map(row => (row.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []).map(textOf))

test('a chart’s numbers in a Word file follow the language of the document, and its names, other tables and the document itself stay as written', async () => {
  const amounts = [['-2.75', '1250000.5'], ['0', ''], ['12', '0.001']]
  const report = (names: string[], text: string): DocumentBody => {
    const rows = [['', 'Bản 1.5', 'Bản 2.5'], ...amounts.map((cells, i) => [names[i] ?? '', ...cells])]
    return [{ id: 'a', type: 'p', text }, { id: 'b', type: 'table', chartKind: 'line', rows }, { id: 'c', type: 'table', rows }]
  }
  const vietnamese = report(['Miền 1.2', '-2.75', 'Hà Nội'], 'Doanh thu của công ty tăng trong quý này.')
  const english = report(['Region 1.2', '-2.75', 'Boston'], 'The revenue of the company went up in this quarter.')
  const before = structuredClone([vietnamese, english])
  const written = (names: string[]) => [['', 'Bản 1.5', 'Bản 2.5'], ...amounts.map((cells, i) => [names[i], ...cells])]

  assert.deepEqual(cellsIn((await exported('Báo cáo doanh thu', vietnamese)).xml), [
    ['', 'Bản 1.5', 'Bản 2.5'], ['Miền 1.2', '-2,75', '1250000,5'], ['-2.75', '0', ''], ['Hà Nội', '12', '0,001'],
    ...written(['Miền 1.2', '-2.75', 'Hà Nội']),
  ])
  const names = ['Region 1.2', '-2.75', 'Boston']
  assert.deepEqual(cellsIn((await exported('Revenue report', english)).xml), [...written(names), ...written(names)])
  assert.deepEqual([vietnamese, english], before)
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
    fields: { to: 'Công ty TNHH Mây Đồng', from: 'Luật sư An', date: '16/12/2026', re: 'Gia hạn hợp đồng thuê' },
  })
  assert.equal(file.fileName, 'Rủi ro gia hạn.docx')
  const m = pgMar(xml)
  assert.deepEqual([m['top'], m['bottom'], m['left'], m['right']], [25, 25, 30, 20].map(twips))
  assert.match(styles, /w:ascii="Times New Roman"/)
  assert.match(styles, /<w:sz w:val="26"\/>/)
  assert.match(styles, /<w:jc w:val="both"\/>/)
  const text = allText(xml)
  for (const piece of ['BẢN GHI NHỚ PHÁP LÝ', 'Bảo mật, đặc quyền luật sư và khách hàng', 'Gửi:', 'Công ty TNHH Mây Đồng', 'Từ:', 'Luật sư An', 'V/v:', 'Gia hạn hợp đồng thuê', 'I. Tóm tắt', 'Gửi thông báo trước 24/12.']) assert.ok(text.includes(piece), piece)
  assert.doesNotMatch(xml, /w:val="Title"/)
  assert.match(xml, /<w:pStyle w:val="Heading1"\/>/)
})

test('a công văn exports with the Nghị định 30 header, a long date, the signature block and no page number on page one', async () => {
  const { xml, parts, styles } = await templated('Công văn gia hạn', [{ id: 'p', type: 'p', text: 'Công ty kính đề nghị Quý Sở xem xét.' }], {
    layout: 'cong-van', format: pageFormat(CONG_VAN_FORMAT), guidelines: [],
    fields: { org: 'Công ty Mây Đồng', number: '126/2026/CV-MĐ', place: 'Hà Nội', date: '16/12/2026', subject: 'V/v gia hạn', recipient: 'Sở Tài chính Hà Nội', signerTitle: 'Tổng Giám đốc', signer: 'Lê Nam', cc: 'Như trên;\nLưu: VT.' },
  })
  const m = pgMar(xml)
  assert.deepEqual([m['top'], m['bottom'], m['left'], m['right']], [20, 20, 30, 15].map(twips))
  const text = allText(xml)
  for (const piece of ['CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', 'Độc lập - Tự do - Hạnh phúc', 'Số: 126/2026/CV-MĐ', 'Hà Nội, ngày 16 tháng 12 năm 2026', 'Kính gửi: Sở Tài chính Hà Nội', 'Nơi nhận:', '- Lưu: VT.', 'Lê Nam']) assert.ok(text.includes(piece), piece)
  assert.match(xml, /<w:titlePg\/>/)
  assert.match(xml, /<w:ind w:firstLine="567"\/>/)
  assert.match(styles, /<w:docDefaults>[\s\S]*?w:ascii="Times New Roman"[\s\S]*?<w:sz w:val="28"\/>[\s\S]*?<\/w:docDefaults>/)
  assert.doesNotMatch(xml + styles, /Calibri|0E4A2E|EEF2EA/)
  assert.ok([...parts.keys()].some(k => /^word\/header\d*\.xml$/.test(k)))
})

const letter = async (subject: string, cc: string) => allText((await templated('Đề xuất', [{ id: 'p', type: 'p', text: 'Nội dung.' }], {
  layout: 'cong-van', format: pageFormat(CONG_VAN_FORMAT), guidelines: [], fields: { number: '07/2027/CV-LV', place: 'Cần Thơ', date: '04/01/2027', subject, cc },
})).xml)

test('a công văn puts V/v before its subject once, and prints no label for copies when there are none', async () => {
  for (const [subject, printed] of [['Đề xuất tập huấn', 'V/v Đề xuất tập huấn'], ['V/v gia hạn', 'V/v gia hạn'], ['v/v: gia hạn', 'v/v: gia hạn'], ['Về việc gia hạn', 'Về việc gia hạn'], ['  ', '']] as const) {
    const text = await letter(subject, '')
    assert.ok(text.includes(`Số: 07/2027/CV-LV${printed}CỘNG HÒA`), text)
    assert.doesNotMatch(text, /Nơi nhận/)
  }
  assert.match(await letter('Gia hạn', 'Lưu: VT.'), /Nơi nhận:- Lưu: VT\./)
})

const congVanHead = async (fields: Record<string, string>) => {
  const { xml } = await templated('Đề xuất', [{ id: 'p', type: 'p', text: 'Nội dung.' }], { layout: 'cong-van', format: pageFormat(CONG_VAN_FORMAT), guidelines: [], fields })
  return (/<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml)?.[0] ?? '').match(/<w:p>[\s\S]*?<\/w:p>/g) ?? []
}

test('a công văn joins place and date with a comma only when it has both, draws no line under a missing organisation, and keeps the height of its head', async () => {
  const org = 'Công ty Kestrel'
  for (const [place, date, printed] of [
    ['Cần Thơ', '04/01/2027', 'Cần Thơ, ngày 04 tháng 01 năm 2027'], ['Cần Thơ', '', 'Cần Thơ'], ['', '04/01/2027', 'ngày 04 tháng 01 năm 2027'], ['', '', ''], [' ', ' ', ''],
  ] as const) {
    const head = await congVanHead({ org, place, date })
    assert.equal(head.length, 8)
    const last = head.at(-1) ?? ''
    assert.equal(allText(last), printed)
    if (!printed) assert.match(last, /<w:pPr>[\s\S]*<w:rPr>[\s\S]*<w:sz w:val="26"\/>[\s\S]*<\/w:pPr>/)
  }
  for (const [fields, lines] of [[{ org }, 2], [{ parentOrg: org }, 2], [{}, 1], [{ org: ' ' }, 1]] as const) {
    const left = await congVanHead(fields)
    assert.equal(left.length, 'parentOrg' in fields ? 9 : 8)
    assert.equal(left.filter(p => p.includes('<w:pBdr>')).length, lines, JSON.stringify(fields))
  }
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

const OWN_FIELDS: Readonly<Record<string, readonly string[]>> = {
  plain: [],
  'consulting-memo': ['to', 'from', 'date'],
  'legal-memo': ['to', 'from', 'date', 're'],
  'cong-van': ['parentOrg', 'org', 'number', 'place', 'date', 'subject', 'recipient', 'signerTitle', 'signer', 'cc'],
}
const withFields = (layout: string, listed: { id: string; name: string; value: string }[], body: DocumentBody = [{ id: 'p', type: 'p', text: 'Nội dung.' }]) =>
  templated('Thư mời', body, { layout, format: pageFormat(MEMO_FORMAT), guidelines: [], fields: Object.fromEntries(listed.map(({ id, value }) => [id, value])), listed })
const timesIn = (text: string, said: string) => text.split(said).length - 1

test('a filled-in field that a layout does not print stands once above the text as name and value, and one that it prints stands once in its own place', async () => {
  for (const [layout, own] of Object.entries(OWN_FIELDS)) {
    const printed = own.map(id => ({ id, name: `Tên ${id}`, value: `Giá trị ${id};` }))
    const text = allText((await withFields(layout, [...printed, { id: 'contract', name: 'Số hợp đồng', value: 'HĐ-2027-14' }, { id: 'term', name: 'Thời hạn:', value: '12 tháng' }])).xml)
    const list = text.indexOf('Số hợp đồng:HĐ-2027-14Thời hạn:12 tháng')
    assert.ok(list > 0 && list < text.indexOf('Nội dung.'), `${layout}: ${text}`)
    if (['plain', 'consulting-memo'].includes(layout)) assert.ok(text.indexOf('Thư mời') < list, layout)
    for (const { id, name, value } of printed) assert.deepEqual([timesIn(text, value), timesIn(text, `${name}:`)], [1, 0], `${layout}: ${id}`)
  }
})

test('a template whose layout prints every filled-in field gives the same Word file as before, also with an empty field beside them', async () => {
  for (const [layout, own] of Object.entries(OWN_FIELDS)) {
    const printed = own.map(id => ({ id, name: `Tên ${id}`, value: `Giá trị ${id}` }))
    const { file } = await withFields(layout, [...printed, { id: 'contract', name: 'Số hợp đồng', value: '' }, { id: 'term', name: 'Thời hạn', value: ' \n ' }])
    const before = await templated('Thư mời', [{ id: 'p', type: 'p', text: 'Nội dung.' }], { layout, format: pageFormat(MEMO_FORMAT), guidelines: [], fields: Object.fromEntries(printed.map(({ id, value }) => [id, value])) })
    assert.ok(Buffer.from(file.bytes).equals(before.file.bytes), layout)
  }
})

test('the list of fields keeps a very long name and value whole, and never grows together with a table that opens the text', async () => {
  const [name, value] = ['Tên dài '.repeat(120).trim(), 'Giá trị dài '.repeat(900).trim()]
  for (const layout of Object.keys(OWN_FIELDS)) {
    const { xml } = await withFields(layout, [{ id: 'contract', name, value }], [{ id: 't', type: 'table', rows: [['Quý', 'Số'], ['Q1', '1']] }])
    const text = allText(xml)
    assert.ok(text.includes(`${name}:`) && text.includes(value), layout)
    assert.doesNotMatch(xml, /<\/w:tbl><w:tbl>/)
  }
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

test('a Word file exported twice is the same file, and every link keeps its address', async () => {
  const body: DocumentBody = [1, 2, 1].map((n, i) => ({ type: 'p', id: String(i), text: 'Xem nguồn', html: sourceLink(n) }))
  const title = 'rId123 r:id="rId123"'
  const { file, parts, xml } = await exported(title, body)
  const relationships = [...part(parts, 'word/_rels/document.xml.rels').matchAll(/<Relationship Id="([^"]+)"[^>]*Target="([^"]+)"/g)]
  const targets = new Map(relationships.map(m => [m[1], m[2]]))
  assert.equal(targets.size, relationships.length)
  assert.deepEqual([...xml.matchAll(/<w:hyperlink [^>]*r:id="([^"]+)"/g)].map(m => targets.get(m[1])), [1, 2, 1].map(n => /href="([^"]+)"/.exec(sourceLink(n))?.[1]))
  assert.ok(xml.includes('rId123 r:id=&quot;rId123&quot;'))
  const other = await exported(title, body.slice(1))
  assert.ok(!Buffer.from(file.bytes).equals(other.file.bytes))
  assert.ok(Buffer.from(file.bytes).equals((await exported(title, body)).file.bytes))
  const fresh = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { exportDocx } from '${new URL('./docx.ts', import.meta.url).href}'
    process.stdout.write((await exportDocx(JSON.parse(process.argv[1]), { at: new Date(process.argv[2]) })).bytes)
  `, JSON.stringify({ title, body }), AT.toISOString()])
  assertPackage(await unzip(fresh))
  assert.ok(fresh.equals(file.bytes))
})

test('links in text, tables and lists keep their own addresses beside pictures, headers and footers', async () => {
  const table = { type: 'table' as const, id: 't', rows: [['Xem nguồn']], cellHtml: [[sourceLink(2)]] }
  const alone = await exported('Table', [table])
  assert.match(alone.xml, /<w:hyperlink [^>]*r:id="rIdTable1"/)
  const picture: DrawnPicture = { type: 'picture', id: 'p', file: 'f', alt: 'Fruit', width: 4, height: 3, image: { type: 'png', bytes: png(4, 3) } }
  const body: DocumentBody = [
    { type: 'p', id: 'a', text: 'Xem nguồn', html: sourceLink(1) },
    table,
    picture,
    { type: 'li', id: 'b', text: 'Xem nguồn', html: sourceLink(3) },
  ]
  const { file, parts, xml } = await exported('Garden', body)
  const rels = part(parts, 'word/_rels/document.xml.rels')
  const ids = [...rels.matchAll(/<Relationship Id="([^"]+)"/g)].map(m => m[1])
  assert.equal(new Set(ids).size, ids.length)
  for (const kind of ['header', 'footer', 'image']) assert.ok(rels.includes(`/${kind}"`))
  const links = [...xml.matchAll(/<w:hyperlink [^>]*r:id="([^"]+)"/g)].map(m => m[1])
  assert.equal(links.length, 3)
  assert.equal(links[1], 'rIdTable1')
  const targets = new Map([...rels.matchAll(/<Relationship Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map(m => [m[1], m[2]]))
  assert.deepEqual(links.map(id => targets.get(id)), [1, 2, 3].map(n => /href="([^"]+)"/.exec(sourceLink(n))?.[1]))
  const undated = await unzip((await exportDocx({ title: 'Garden', body })).bytes)
  assertPackage(undated)
  assert.ok(part(undated, 'word/document.xml') === xml)
  assert.ok(Buffer.from(file.bytes).equals((await exported('Garden', body)).file.bytes))
})

const chartReport = (chart: ReportChart) => `Trước.\n\n\`\`\`legan-chart\n${JSON.stringify(chart)}\n\`\`\`\n\nSau.\n`

function chartBlocks(report: string): DocumentBody {
  const read = markdownToBlocks(report, { reportCharts: true })
  assert.ok(read.ok)
  return read.value
}

const chartCells = ({ categories, series }: ReportChart) => [['', ...series.map(s => s.name)], ...categories.map((name, at) => [name, ...series.map(s => (s.values[at] ?? null) === null ? '' : String(s.values[at]))])]

const IN_FULL: Readonly<Record<string, string>> = { '1e+21': '1000000000000000000000', '-1e-7': '-0,0000001' }
const vietnameseCells = (chart: ReportChart) => chartCells(chart).map((row, r) => row.map((cell, c) => (r && c ? IN_FULL[cell] ?? cell.replace('.', ',') : cell)))

const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const wordRows = (xml: string) => /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml)?.[0].match(/<w:tr>[\s\S]*?<\/w:tr>/g) ?? []
const wordCells = (row: string) => (row.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []).map(cell => textOf(cell).replace(/&(amp|lt|gt|quot|apos);/g, (_, sign: string) => SIGNS[sign] ?? '').replaceAll('\u00a0', ' '))

test('a chart in a report is a Word table with every name and number in place, and its first row repeats on each page', async () => {
  const long = 'Doanh thu từ khách hàng doanh nghiệp vừa và nhỏ tại các tỉnh miền Trung và Tây Nguyên, gồm cả hợp đồng ký lại trong quý và chưa trừ chiết khấu'
  const categories = Array.from({ length: 72 }, (_, i) => (i === 20 ? long : `Kỳ ${i + 1}`))
  const chart: ReportChart = {
    kind: 'line', categories,
    series: [
      { name: 'Thực hiện (tỷ đồng)', values: categories.map((_, i) => (i === 3 ? null : i === 4 ? 0 : i === 5 ? -2.75 : i + 0.5)) },
      { name: 'Kế hoạch (tỷ đồng)', values: categories.map((_, i) => (i === 6 ? null : i * 10)) },
    ],
  }
  const { xml } = await exported('Báo cáo doanh thu', chartBlocks(chartReport(chart)))
  const rows = wordRows(xml)
  assert.deepEqual(rows.map(wordCells), vietnameseCells(chart))
  assert.deepEqual(rows.flatMap((row, at) => (row.includes('<w:tblHeader/>') ? [at] : [])), [0])
})

function madeUpCharts(seed: number, many: number): ReportChart[] {
  let state = seed
  const below = (n: number) => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % n
  }
  const pick = <T>(from: readonly T[]): T => from[below(from.length)] as T
  const names = ['', 'Kế hoạch', 'Thực hiện', '売上 📈', 'a "b" \\ c', 'x | y', '```legan-chart', '<b>*_~[1]</b> &amp;', ' two  spaces ', '2026', '1. Một', '- gạch', '# đầu', '5 triệu', 'https://example.com/a?b=1&c=2', 'Miền Trung và Tây Nguyên '.repeat(20).trim()]
  const number = () => pick([() => null, () => 0, () => below(2_000_000) - 1_000_000, () => (below(2_000_000) - 1_000_000) / 100, () => pick([1e21, -1e-7, Number.MAX_SAFE_INTEGER])])()
  return Array.from({ length: many }, () => {
    const categories = Array.from({ length: 1 + below(below(20) ? 12 : 200) }, () => (below(3) ? pick(names) : `Kỳ ${below(100)}`))
    const series = Array.from({ length: 1 + below(below(20) ? 4 : 30) }, () => ({ name: pick(names), values: categories.map(number) }))
    return { kind: pick(['column', 'bar', 'line'] as const), categories, series }
  })
}

test('many made-up charts go from a report to a table and back with the same bytes, and into Word with the same cells, their numbers in the language of the report', async () => {
  const languages = new Set<string>()
  for (const [n, chart] of madeUpCharts(292, 1_000).entries()) {
    const report = chartReport(chart)
    const body = chartBlocks(report)
    const table = body[1]
    assert.ok(table?.type === 'table', `chart ${n}`)
    assert.deepEqual(table.rows, chartCells(chart), `chart ${n}`)
    const written = blocksToMarkdown(body)
    assert.equal(written, report, `chart ${n}`)
    if (n % 20) continue
    const { xml, parts } = await exported('Báo cáo', body)
    const language = /<w:lang w:val="([^"]+)"/.exec(part(parts, 'word/styles.xml'))?.[1] ?? ''
    languages.add(language)
    assert.deepEqual(wordRows(xml).map(wordCells), language === 'vi-VN' ? vietnameseCells(chart) : chartCells(chart), `chart ${n}`)
  }
  assert.deepEqual([...languages].toSorted(), ['en-US', 'vi-VN'])
})
