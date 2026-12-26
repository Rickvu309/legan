import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportDocx, type ExportableDocument } from './docx.ts'
import { para, readPdf, template } from './fixtures.testkit.ts'
import type { Slide } from './model.ts'
import { part, unzip, type Parts } from './ooxml.testkit.ts'
import { exportPdf } from './pdf.ts'
import { exportPptx } from './pptx.ts'

const AT = new Date('2026-12-16T09:00:00Z')
const FIELDS = { to: 'Trần Văn Đức', from: 'Công ty Phúc An', date: '16/12/2026', re: '' }
const TEXTS = {
  vi: { title: 'Gia hạn thuê văn phòng', text: 'Hợp đồng hết hạn vào cuối tháng ba, nên bên thuê cần gửi thông báo trước đó.' },
  en: { title: 'Office lease', text: 'The lease ends in late March, so Nguyễn Thị Hằng has to send the notice before that day.' },
}
type Language = keyof typeof TEXTS

const memo = (language: Language, layout: string): ExportableDocument => {
  const { title, text } = TEXTS[language]
  const made = template(layout, 'Arial', FIELDS)
  return { title, body: [para('1', text)], template: { ...made, guidelines: ['confidential'] } }
}
const LABELS: [string, Language, string[]][] = [
  ['consulting-memo', 'vi', ['GHI NHỚ', 'Gửi:', 'Từ:', 'Ngày:']],
  ['consulting-memo', 'en', ['MEMO', 'To:', 'From:', 'Date:']],
  ['legal-memo', 'vi', ['BẢN GHI NHỚ PHÁP LÝ', 'Bảo mật, đặc quyền luật sư và khách hàng', 'Gửi:', 'Từ:', 'Ngày:', 'V/v:']],
  ['legal-memo', 'en', ['LEGAL MEMO', 'Privileged and confidential', 'To:', 'From:', 'Date:', 'Re:']],
]
const written = (document: ExportableDocument): string[] => [document.title, ...document.body.map(b => ('text' in b ? b.text ?? '' : '')), ...Object.values(FIELDS)]
const wordParts = async (document: ExportableDocument) => unzip((await exportDocx(document, { at: AT })).bytes)
const wordText = (parts: Parts) => [...part(parts, 'word/document.xml').matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1] ?? '')
const wordMark = (parts: Parts) => /<w:lang w:val="([^"]+)"/.exec(part(parts, 'word/styles.xml'))?.[1]
const pdfMark = (bytes: Uint8Array) => /\/Lang \(([^)]+)\)/.exec(Buffer.from(bytes).toString('latin1'))?.[1]

test('the labels and the language mark of a memo in Word and PDF are in the language of the memo', async () => {
  for (const [layout, language, labels] of LABELS) {
    const document = memo(language, layout)
    const mark = language === 'vi' ? 'vi-VN' : 'en-US'
    const parts = await wordParts(document)
    assert.deepEqual(wordText(parts).filter(text => text && !written(document).includes(text)), labels, `${layout}, ${language}`)
    assert.equal(wordMark(parts), mark)
    const { bytes } = await exportPdf(document, { at: AT })
    const { text } = await readPdf(bytes)
    for (const label of labels) assert.ok(text.includes(label), `${layout}, ${language}: ${label}`)
    assert.equal(pdfMark(bytes), mark)
  }
})

test('a công văn keeps its Vietnamese labels and mark, whatever its text is', async () => {
  const letters = await Promise.all((['vi', 'en'] as const).map(async language => {
    const document = memo(language, 'cong-van')
    const parts = await wordParts(document)
    assert.equal(wordMark(parts), 'vi-VN')
    assert.equal(pdfMark((await exportPdf(document, { at: AT })).bytes), 'vi-VN')
    return wordText(parts).filter(text => !written(document).includes(text))
  }))
  assert.deepEqual(letters[1], letters[0])
  assert.ok(letters[0]?.includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'))
})

test('a report without a template has the mark of its language', async () => {
  for (const [language, mark] of [['vi', 'vi-VN'], ['en', 'en-US']] as const) assert.equal(wordMark(await wordParts({ ...memo(language, ''), template: null })), mark)
})

const DECKS = {
  vi: { chart: 'Doanh thu tăng đều', takeaway: 'Tăng nhanh nhất vào tháng ba', table: 'Kế hoạch mở cửa hàng', label: 'ĐIỂM CHÍNH', next: 'Kế hoạch mở cửa hàng (tiếp theo)', mark: 'vi-VN' },
  en: { chart: 'Revenue keeps growing', takeaway: 'March grew the fastest', table: 'Plan for new stores', label: 'KEY TAKEAWAY', next: 'Plan for new stores (continued)', mark: 'en-US' },
}

test('the fixed words and the language mark of a deck are in the language of the deck', async () => {
  for (const { chart, takeaway, table, label, next, mark } of Object.values(DECKS)) {
    const slides: Slide[] = [
      { id: 'a', layout: 'chart', title: chart, body: takeaway, notes: 'Note', source: '', chart: { label: 'VND', unit: '', series: [{ label: 'T1', value: 1 }] } },
      { id: 'b', layout: 'table', title: table, body: '', notes: '', source: '', table: { columns: ['A', 'B'], rows: Array.from({ length: 20 }, (_, i) => [`Phúc An ${i}`, `${i}`]) } },
    ]
    const parts = await unzip((await exportPptx({ title: 'Deck', slides }, { at: AT })).bytes)
    const texts = [...parts].filter(([path]) => /^ppt\/slides\/[^/]+\.xml$/.test(path)).flatMap(([, xml]) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]))
    assert.ok(texts.includes(label), label)
    assert.ok(texts.includes(next), next)
    const marks = [...parts.values()].flatMap(xml => [...xml.matchAll(/ lang="([^"]+)"|<c:lang val="([^"]+)"/g)].map(m => m[1] ?? m[2]))
    assert.deepEqual([...new Set(marks)], [mark])
  }
})
