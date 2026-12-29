import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import JSZip from 'jszip'
import { saveWord } from './documentWord.ts'
import { TEMPLATE_FORMATS } from './pageFormats.ts'

type Source = Extract<Parameters<typeof saveWord>[0], { doc: unknown }>

const state = { workspace: { name: 'Kestrel' }, issues: [], documents: [], projects: [{ id: 'q1', name: 'Tư vấn thuế' }] }
const title = 'Báo cáo quý I'
const body = [{ id: 'a', type: 'h' as const, text: title }, { id: 'b', type: 'p' as const, text: 'Kính gửi: Ban điều hành' }, { id: 'c', type: 'p' as const, text: 'Doanh thu tăng 18 %.' }]

async function download(t: TestContext, input: Parameters<typeof saveWord>[0]) {
  let file: Blob | undefined
  const link = { download: '', click() {} }
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => { file = blob; return 'blob:test' })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.assign(globalThis, { document: { createElement: () => link } })
  t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
  await saveWord(input)
  assert.ok(file)
  assert.equal(link.download, `${title}.docx`)
  const zip = await JSZip.loadAsync(await file.arrayBuffer())
  const part = (name: string) => zip.file(name)!.async('string')
  assert.match(await part('docProps/core.xml'), new RegExp(`<dc:title>${title}</dc:title>`))
  const xml = await part('word/document.xml'), links = await part('word/_rels/document.xml.rels')
  const header = async (type: 'default' | 'first') => {
    const id = new RegExp(`<w:headerReference w:type="${type}" r:id="([^"]+)"`).exec(xml)?.[1]
    const target = links.split('<Relationship ').find(link => link.includes(`Id="${id}"`))
    return id && target ? part('word/' + /Target="([^"]+)"/.exec(target)![1]) : null
  }
  return { xml, onFirst: await header('first'), onLater: await header('default') }
}

const inDemo = (t: TestContext, doc: Omit<Source['doc'], 'title'>, template: Source['template'] = null) => download(t, { doc: { ...doc, title }, state, template })

test('Word keeps the title once and puts one rule under the last opening fact', async t => {
  const { xml } = await inDemo(t, { body, project: 'q1' })
  assert.equal(xml.split(title).length, 2)
  assert.equal(xml.split('<w:pBdr>').length, 2)
  assert.match(xml, /Kính gửi: Ban điều hành.*<w:bottom .*Tư vấn thuế.*Doanh thu tăng 18%\./)
})

test('Word shows the title at the top from page 2 on when the document has no template', async t => {
  const { xml, onFirst, onLater } = await inDemo(t, { body })
  assert.match(xml, /<w:titlePg/)
  assert.ok(onLater?.includes(title))
  assert.ok(onFirst && !onFirst.includes('<w:t'))
  assert.equal(xml.match(/<w:footerReference /g)?.length, 2)
})

test('Word places the công văn letterhead and recipients before the body and the signature after it', async t => {
  const fields = { org: 'Kestrel', number: '12', subject: 'Gia hạn', recipient: 'Ban A\nBan B', signer: 'An', date: '3/2/2027' }
  const { xml, onLater } = await inDemo(t, { fields, body: body.slice(2) }, { id: 'custom', layout: 'cong-van', format: TEMPLATE_FORMATS['cong-van'] })
  assert.ok(!xml.includes(title))
  assert.match(xml, /<w:tbl>.*Kestrel.*Số: 12.*V\/v Gia hạn.*Độc lập.*ngày 03 tháng 02 năm 2027.*<\/w:tbl>.*Kính gửi:.*- Ban A;.*- Ban B;.*Doanh thu tăng.*<w:tbl>.*>An<.*<\/w:tbl>/)
  assert.match(xml, /Times New Roman/)
  assert.match(xml, /<w:titlePg/)
  assert.ok(onLater?.includes('PAGE') && !onLater.includes(title))
})

test('Word opens a legal memo with localized confidential text and its fields', async t => {
  const fields = { to: 'Ban A', from: 'Ban B', re: 'Gia hạn' }
  const { xml, onLater } = await inDemo(t, { fields, guidelines: ['confidential'], body: body.slice(2) }, { id: 'legal-memo', format: TEMPLATE_FORMATS['legal-memo'] })
  assert.ok(!xml.includes(title))
  assert.match(xml, /BẢN GHI NHỚ PHÁP LÝ.*Bảo mật.*Gửi:.*Ban A.*Từ:.*Ban B.*V\/v:.*Gia hạn.*Doanh thu tăng/)
  assert.equal(onLater, null)
})

test('Word saves the plain title and paragraphs of the public site', async t => {
  const { xml, onLater } = await download(t, { title, workspace: 'Kestrel', blocks: [{ id: 'title', type: 'title', text: title }, { id: 'p', type: 'p', text: 'Doanh thu tăng 18 %.' }] })
  assert.match(xml, new RegExp(`${title}.*Doanh thu tăng 18%\\.`))
  assert.equal(onLater, null)
})
