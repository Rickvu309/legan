import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportDocx } from './docx.ts'
import { markdownToBlocks } from './markdown.ts'
import type { DocumentBody } from './model.ts'
import { assertPackage, count, part, unzip } from './ooxml.testkit.ts'

const AT = new Date('2026-12-16T09:00:00Z')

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
  assert.match(defaults, /<w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Arial" w:hAnsi="Arial"\/>/)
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

test('a body that opens with the title as a heading shows the title once', async () => {
  const { xml } = await exported('Báo cáo quý 1', [{ id: 'e', type: 'p', text: '' }, { id: 'h', type: 'h', level: 1, text: 'Báo cáo Quý 1' }, { id: 'p', type: 'p', text: 'Nội dung.' }])
  const ps = paragraphs(xml).filter(p => textOf(p))
  assert.deepEqual(ps.map(p => [styleOf(p), textOf(p)]), [['Heading1', 'Báo cáo Quý 1'], [null, 'Nội dung.']])
  const other = await exported('Báo cáo quý 1', [{ id: 'h', type: 'h', level: 1, text: 'Tóm tắt' }])
  assert.deepEqual(paragraphs(other.xml).filter(p => textOf(p)).map(p => [styleOf(p), textOf(p)]), [['Title', 'Báo cáo quý 1'], ['Heading1', 'Tóm tắt']])
})
