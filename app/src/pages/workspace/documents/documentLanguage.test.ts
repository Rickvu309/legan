import assert from 'node:assert/strict'
import test from 'node:test'
import type { Block, SlideTable } from '../../../../../shared/index.ts'
import { deckLanguage, documentLanguage } from './documentLanguage.ts'
import { filePages } from './documentPages.ts'
import { TEMPLATE_FORMATS } from './pageFormats.ts'

const VIETNAMESE = 'Hợp đồng thuê văn phòng hết hạn vào cuối tháng ba, nên bên thuê cần gửi thông báo trước đó.'
const ENGLISH = 'The office lease ends in late March, so the tenant has to send its notice before that day.'
const p = (text: string, i = 0): Block => ({ id: 'p' + i, type: 'p', text })
const of = (text: string) => documentLanguage({ title: '', body: [p(text)] })

test('a document is in the language of its own words', () => {
  const cases: [string, 'vi' | 'en', string][] = [
    ['Vietnamese', 'vi', VIETNAMESE],
    ['English', 'en', ENGLISH],
    ['English that names Vietnamese people and firms', 'en', 'We recommend that Nguyễn Văn Đức and Công ty Cổ phần Phúc An sign the lease before March.'],
    ['short English with a Vietnamese name and place', 'en', 'Call Trần Thị Hằng at Đà Nẵng'],
    ['Vietnamese with English terms', 'vi', 'Phần due diligence cho deal này cần chốt trước deadline, team legal sẽ review term sheet và SPA với bên seller.'],
    ['Vietnamese capitals', 'vi', 'BÁO CÁO TÀI CHÍNH'],
    ['English capitals', 'en', 'OFFICE LEASE'],
    ['French', 'en', 'La société a été créée à Paris où elle emploie déjà près de cent personnes, là où le marché était très porteur.'],
    ['Portuguese', 'en', 'A empresa não está à venda, mas já há interesse e é só o começo da operação.'],
    ['Italian', 'en', 'La società è già più grande, perciò può così crescere.'],
    ['Spanish', 'en', 'La empresa está creciendo más rápido que él previó, según el último año.'],
    ['Japanese', 'en', '契約書の確認'],
  ]
  for (const [what, language, text] of cases) {
    assert.equal(of(text), language, what)
    assert.equal(of(text.normalize('NFD')), language, `${what}, accents typed as separate marks`)
  }
})

test('with few words the title and the fields tell the language, and with none it is Vietnamese', () => {
  assert.equal(documentLanguage({ title: 'Office lease', fields: { to: 'Nguyễn Văn Đức, giám đốc công ty cổ phần Phúc An' } }), 'en')
  assert.equal(documentLanguage({ title: 'Gia hạn hợp đồng', body: [p('')] }), 'vi')
  assert.equal(documentLanguage({ title: 'Untitled', fields: { re: 'Renewal of the lease' } }), 'en')
  for (const title of ['', 'Untitled', '2027', null]) {
    assert.equal(documentLanguage({ title, fields: { to: 'Ban Giám đốc' } }), 'vi', String(title))
    assert.equal(documentLanguage({ title, body: [p('12 / 2026')], fields: { date: '16/12/2026' } }), 'vi', String(title))
  }
  assert.equal(documentLanguage({ title: '', fields: { to: 'The board of directors' } }), 'en')
})

test('figures, dates and single letters in a table do not tell the language', () => {
  const rows = Array.from({ length: 200 }, (_, i) => [`Q${i % 4 + 1}/2026`, `${i}.500.000`, '12tr', 'x', '16/12/2026'])
  const memo = (text: string, head: string[]) => documentLanguage({ title: '', body: [p(text), { id: 't', type: 'table', rows: [head, ...rows] }] })
  assert.equal(memo('Doanh thu tăng đều trong quý.', ['Quý', 'Doanh thu', 'Chi phí', 'Ghi chú', 'Ngày']), 'vi')
  assert.equal(memo('Revenue grew in each quarter.', ['Quarter', 'Revenue', 'Costs', 'Note', 'Date']), 'en')
})

test('a deck that is mostly titles is in the language of its titles', () => {
  const deck = (titles: string[], table?: SlideTable) => deckLanguage(titles.map(title => ({ title, body: '', ...(table ? { table } : {}) })))
  assert.equal(deck(['Growth Plan for Phúc An', 'Market Overview', 'Stores in Hà Nội and Đà Nẵng', 'Next Steps']), 'en')
  assert.equal(deck(['Market Overview', 'Next Steps']), 'en')
  assert.equal(deck(['Kế Hoạch Tăng Trưởng', 'Tổng Quan Thị Trường', 'Cửa Hàng và Kho Tại Hà Nội', 'Bước Tiếp Theo']), 'vi')
  assert.equal(deck(['Kế hoạch tăng trưởng', 'Tổng quan thị trường']), 'vi')
  assert.equal(deck([]), 'vi')
})

test('code, addresses of pages and mail do not tell the language', () => {
  assert.equal(documentLanguage({ title: 'Gia hạn', body: [{ id: 'c', type: 'code', text: ENGLISH }, p('xem https://example.com/the/lease/of/the/office www.example.com/a/b hello@example.com')] }), 'vi')
})

test('a memo keeps its language while more of it is written', () => {
  for (const [text, language] of [[VIETNAMESE, 'vi'], [ENGLISH, 'en']] as const) {
    const words = `${text} ${text}`.split(' ')
    const read = words.map((_, i) => documentLanguage({ title: text, body: [p(words.slice(0, i + 1).join(' '))] }))
    assert.deepEqual([...new Set(read)], [language])
  }
})

test('the language of a very long text is told from its start, in a short time', () => {
  const body = Array.from({ length: 3_000 }, (_, i) => p(ENGLISH.repeat(100), i))
  const from = performance.now()
  for (let i = 0; i < 20; i++) assert.equal(documentLanguage({ title: '', body }), 'en')
  assert.ok((performance.now() - from) / 20 < 50)
})

const printed = (layout: keyof typeof TEMPLATE_FORMATS, title: string, text: string, guidelines: string[] = []) => {
  const doc = { title, body: [p(text)], guidelines, fields: { to: 'Trần Văn Đức', from: 'Lê Nam', date: '16/12/2026', re: '' } }
  const { blocks } = filePages(doc as Parameters<typeof filePages>[0], { workspace: { name: 'W' }, issues: [], documents: [] }, { id: layout, layout, format: TEMPLATE_FORMATS[layout] })
  return blocks.flatMap(b => (b.type === 'grid' ? b.cells.flat().map(line => line.text) : [])).filter(Boolean)
}

test('the labels of a memo on the page are in the language of the memo', () => {
  assert.deepEqual(printed('consulting-memo', 'Office lease', ENGLISH), ['MEMO', 'Office lease', 'To:', 'Trần Văn Đức', 'From:', 'Lê Nam', 'Date:', '16/12/2026'])
  assert.deepEqual(printed('consulting-memo', 'Gia hạn hợp đồng', VIETNAMESE), ['GHI NHỚ', 'Gia hạn hợp đồng', 'Gửi:', 'Trần Văn Đức', 'Từ:', 'Lê Nam', 'Ngày:', '16/12/2026'])
  assert.deepEqual(printed('legal-memo', 'Office lease', ENGLISH, ['confidential']), ['LEGAL MEMO', 'Privileged and confidential', 'To:', 'Trần Văn Đức', 'From:', 'Lê Nam', 'Date:', '16/12/2026', 'Re:'])
  assert.deepEqual(printed('legal-memo', 'Gia hạn hợp đồng', VIETNAMESE, ['confidential']), ['BẢN GHI NHỚ PHÁP LÝ', 'Bảo mật, đặc quyền luật sư và khách hàng', 'Gửi:', 'Trần Văn Đức', 'Từ:', 'Lê Nam', 'Ngày:', '16/12/2026', 'V/v:'])
})

test('a công văn keeps its Vietnamese labels, whatever its text is', () => {
  assert.deepEqual(printed('cong-van', 'Office lease', ENGLISH).filter(text => /CỘNG HÒA|Kính gửi|Số/.test(text)), printed('cong-van', 'Gia hạn', VIETNAMESE).filter(text => /CỘNG HÒA|Kính gửi|Số/.test(text)))
  assert.ok(printed('cong-van', 'Office lease', ENGLISH).includes('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'))
})
