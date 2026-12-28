import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import JSZip from 'jszip'
import { filePages } from './documentPages.ts'
import { saveWord } from './documentWord.ts'
import { TEMPLATE_FORMATS } from './pageFormats.ts'

const state = { workspace: { name: 'Kestrel' }, issues: [], documents: [], projects: [{ id: 'q1', name: 'Tư vấn thuế' }] }
const title = 'Báo cáo quý I'
const body = [{ id: 'a', type: 'h' as const, text: title }, { id: 'b', type: 'p' as const, text: 'Kính gửi: Ban điều hành' }, { id: 'c', type: 'p' as const, text: 'Doanh thu tăng 18 %.' }]

async function download(t: TestContext, pages: ReturnType<typeof filePages>) {
  let file: Blob | undefined
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => { file = blob; return 'blob:test' })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.assign(globalThis, { document: { createElement: () => ({ click() {} }) } })
  t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
  await saveWord({ title, workspace: state.workspace.name, ...pages })
  assert.ok(file)
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  return zip.file('word/document.xml')!.async('string')
}

test('Word keeps the title once and puts one rule under the last opening fact', async t => {
  const xml = await download(t, filePages({ title, body, project: 'q1' }, state, null))
  assert.equal(xml.split(title).length, 2)
  assert.equal(xml.split('<w:pBdr>').length, 2)
  assert.match(xml, /Kính gửi: Ban điều hành.*<w:bottom .*Tư vấn thuế.*Doanh thu tăng 18%\./)
})

test('Word places the công văn letterhead and recipients before the body and the signature after it', async t => {
  const fields = { org: 'Kestrel', number: '12', subject: 'Gia hạn', recipient: 'Ban A\nBan B', signer: 'An', date: '3/2/2027' }
  const xml = await download(t, filePages({ title, fields, body: body.slice(2) }, state, { id: 'custom', layout: 'cong-van', format: TEMPLATE_FORMATS['cong-van'] }))
  assert.ok(!xml.includes(title))
  assert.match(xml, /<w:tbl>.*Kestrel.*Số: 12.*V\/v Gia hạn.*Độc lập.*ngày 03 tháng 02 năm 2027.*<\/w:tbl>.*Kính gửi:.*- Ban A;.*- Ban B;.*Doanh thu tăng.*<w:tbl>.*>An<.*<\/w:tbl>/)
  assert.match(xml, /Times New Roman/)
  assert.match(xml, /<w:headerReference.*<w:titlePg/)
})

test('Word opens a legal memo with localized confidential text and its fields', async t => {
  const fields = { to: 'Ban A', from: 'Ban B', re: 'Gia hạn' }
  const xml = await download(t, filePages({ title, fields, guidelines: ['confidential'], body: body.slice(2) }, state, { id: 'legal-memo', format: TEMPLATE_FORMATS['legal-memo'] }))
  assert.ok(!xml.includes(title))
  assert.match(xml, /BẢN GHI NHỚ PHÁP LÝ.*Bảo mật.*Gửi:.*Ban A.*Từ:.*Ban B.*V\/v:.*Gia hạn.*Doanh thu tăng/)
})
