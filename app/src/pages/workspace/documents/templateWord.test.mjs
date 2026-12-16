// Generates Word files from the demo documents and reads them back.
// Run from app/: node --test src/pages/workspace/documents/templateWord.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { demoDocs, docTemplates } from './documentTemplates.js'
import { docxBuffer, mmToTwips } from './templateWord.js'
import { missingFields } from './documentBlocks.js'

const templateOf = doc => docTemplates.find(t => t.id === doc.template)
const docs = demoDocs(Date.UTC(2026, 11, 16, 8))
const byId = id => docs.find(d => d.id === id)

async function documentXml(doc) {
  const zip = await JSZip.loadAsync(await docxBuffer(doc, templateOf(doc)))
  const files = Object.keys(zip.files)
  return { files, xml: await zip.file('word/document.xml').async('string'), zip }
}
const text = xml => [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('')
const pgMar = xml => Object.fromEntries([...xml.match(/<w:pgMar [^>]*>/)[0].matchAll(/w:(\w+)="(\d+)"/g)].map(([, k, v]) => [k, Number(v)]))

test('Công văn exports on A4 with Nghị định 30 margins, Times New Roman and its official parts', async () => {
  const doc = byId('cong-van-gia-han')
  assert.deepEqual(missingFields(doc, templateOf(doc)), [])
  const { xml, zip } = await documentXml(doc)
  const margins = pgMar(xml)
  assert.equal(margins.top, mmToTwips(20))
  assert.equal(margins.bottom, mmToTwips(20))
  assert.equal(margins.left, mmToTwips(30))
  assert.equal(margins.right, mmToTwips(15))
  assert.match(xml, /<w:pgSz w:w="11906" w:h="16838"/)
  const body = text(xml)
  for (const part of ['CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', 'Độc lập - Tự do - Hạnh phúc', 'Số: 126/2026/CV-HT',
    'Hà Nội, ngày 16 tháng 12 năm 2026', 'Kính gửi: Sở Tài chính Thành phố Hà Nội', 'Nơi nhận:', 'Lê Hoàng Nam',
    'Công ty kính đề nghị Quý Sở xem xét, cho phép gia hạn']) assert.ok(body.includes(part), part)
  assert.match(xml, /w:ascii="Times New Roman"/)
  assert.match(xml, /<w:sz w:val="28"\/>/, 'body text is 14 pt')
  assert.match(xml, /<w:titlePg\/>/, 'no page number on the first page')
  const styles = await zip.file('word/styles.xml').async('string')
  assert.match(styles, /Times New Roman/)
})

test('Legal memo keeps its own margins, the confidentiality line and the risk table', async () => {
  const doc = byId('lease-memo')
  const { xml } = await documentXml(doc)
  const margins = pgMar(xml)
  assert.deepEqual([margins.top, margins.bottom, margins.left, margins.right], [25, 25, 30, 20].map(mmToTwips))
  const body = text(xml)
  for (const part of ['BẢN GHI NHỚ PHÁP LÝ', 'Bảo mật, đặc quyền luật sư và khách hàng', 'Mất quyền gia hạn', 'Đàm phán mức trần 5% mỗi năm', '1.\tMất quyền gia hạn']) {
    assert.ok(body.includes(part), part)
  }
  assert.equal((xml.match(/<w:tbl>/g) || []).length, 2, 'field table and risk table')
  assert.match(xml, /<w:sz w:val="26"\/>/, 'body text is 13 pt')
})

test('Consulting memo uses Arial 11 with 20 mm margins', async () => {
  const doc = byId('market-entry')
  const { xml } = await documentXml(doc)
  assert.deepEqual(Object.values(pgMar(xml)).slice(0, 4), [20, 20, 20, 20].map(mmToTwips))
  assert.match(xml, /w:ascii="Arial"/)
  assert.ok(text(xml).includes('Khuyến nghị thâm nhập chuỗi nhà thuốc bán lẻ'))
})

test('A Công văn without a number is reported before export', () => {
  const doc = { ...byId('cong-van-gia-han'), fields: { ...byId('cong-van-gia-han').fields, number: '', recipient: ' ' } }
  assert.deepEqual(missingFields(doc, templateOf(doc)).map(f => f.label), ['Number', 'To'])
})
