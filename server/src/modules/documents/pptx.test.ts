import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Deck } from './model.ts'
import { exportPptx } from './pptx.ts'
import { SAMPLE } from './fixtures.testkit.ts'
import { assertPackage, count, part, unzip, type Parts } from './ooxml.testkit.ts'

const AT = new Date('2026-12-16T09:00:00Z')

async function exported(title: string, slides: Deck['slides']) {
  const file = await exportPptx({ title, slides }, { at: AT })
  const parts = await unzip(file.bytes)
  assertPackage(parts)
  return { file, parts }
}

const texts = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1])
const relsOf = (parts: Parts, path: string) => {
  const dir = path.slice(0, path.lastIndexOf('/'))
  const name = path.slice(path.lastIndexOf('/') + 1)
  return part(parts, `${dir}/_rels/${name}.rels`)
}
const chartOf = (parts: Parts, slide: number) => {
  const target = /Target="(?:\.\.|\/ppt)\/charts\/(chart\d+\.xml)"/.exec(relsOf(parts, `ppt/slides/slide${slide}.xml`))?.[1]
  return target ? `ppt/charts/${target}` : null
}

test('every layout exports as editable PowerPoint objects', async () => {
  const { file, parts } = await exported('Báo cáo: thẩm định / Phúc An', SAMPLE.slides)
  assert.equal(file.fileName, 'Báo cáo- thẩm định - Phúc An.pptx')
  assert.equal(file.contentType, 'application/vnd.openxmlformats-officedocument.presentationml.presentation')

  const presentation = part(parts, 'ppt/presentation.xml')
  assert.equal(count(presentation, /<p:sldId /), 7)
  assert.ok(presentation.indexOf('<p:notesMasterIdLst>') < presentation.indexOf('<p:sldIdLst>'), 'notes master list comes before the slide list')
  assert.match(presentation, /<p:sldSz cx="12192000" cy="6858000"\/>/)

  const slide = (n: number) => part(parts, `ppt/slides/slide${n}.xml`)
  assert.deepEqual(texts(slide(1)), ['Báo cáo thẩm định – Phúc An', 'Target company', 'Prepared for the investment committee', 'Draft'])
  assert.deepEqual(texts(slide(2)), ['Bán lẻ tiện lợi là con đường nhanh nhất', 'Nguồn: Legan', '2', 'Lý do một', 'Lý do hai'])
  assert.deepEqual(texts(slide(3)), ['3', '01', 'Thị trường', 'Phần này chứng minh điều gì'])
  assert.deepEqual(texts(slide(4)), ['Doanh thu tăng đều', 'Nguồn: BCTC', '4', 'Doanh thu, tỷ đồng', 'KEY TAKEAWAY', 'Tăng 18% mỗi năm'])
  assert.deepEqual(texts(slide(5)), ['Điểm mạnh và rủi ro', '5', 'Điểm mạnh', 'Một', 'Hai', 'Rủi ro', 'Ba'])
  assert.deepEqual(texts(slide(6)), ['Kết quả so với kế hoạch', '6', 'Chỉ tiêu', 'Kế hoạch', 'Doanh thu', '1.480', 'EBITDA', '148'])
  assert.deepEqual(texts(slide(7)), ['Bố cục cũ giữ lại', '7', 'x'])

  assert.equal(count(slide(2), /<a:buChar char="&#x25A0;"\/>/), 2)
  assert.equal(count(slide(5), /<a:buChar char="&#x25A0;"\/>/), 3)

  const chart = chartOf(parts, 4)
  assert.ok(chart, 'slide 4 links a chart part')
  const chartXml = part(parts, chart)
  assert.equal(count(chartXml, /<c:barChart>/), 1)
  assert.match(chartXml, /<c:barDir val="col"\/>/)
  assert.deepEqual([...chartXml.matchAll(/<c:cat>[\s\S]*?<\/c:cat>/g)].flatMap(m => [...m[0].matchAll(/<c:v>([^<]*)<\/c:v>/g)].map(v => v[1])), ['2024', '2025', '2026E'])
  assert.deepEqual([...chartXml.matchAll(/<c:val>[\s\S]*?<\/c:val>/g)].flatMap(m => [...m[0].matchAll(/<c:v>([^<]*)<\/c:v>/g)].map(v => v[1])), ['1250', '1480', '1720.5'])
  const bar = /<c:barChart>[\s\S]*?<\/c:barChart>/.exec(chartXml)?.[0] ?? ''
  assert.equal(count(bar.replace(/<c:ser>[\s\S]*?<\/c:ser>/g, ''), /<c:axId /), 2)
  const series = /<c:ser>[\s\S]*?<\/c:ser>/.exec(chartXml)?.[0] ?? ''
  assert.ok(series.lastIndexOf('<c:dPt>') < series.indexOf('<c:dLbls>'), 'data points come before data labels')
  assert.match(series, /<c:dPt>[\s\S]*?<c:idx val="2"\/>[\s\S]*?<a:srgbClr val="A3C9BC"\/>/)
  const workbook = /Target="(?:\.\.|\/ppt)\/(embeddings\/[^"]+\.xlsx)"/.exec(relsOf(parts, chart))?.[1]
  assert.ok(workbook && parts.has(`ppt/${workbook}`), 'the chart carries its data workbook')
  for (const n of [1, 2, 3, 5, 6, 7]) assert.equal(chartOf(parts, n), null, `slide ${n} has no chart`)

  assert.equal(count(slide(6), /<a:tbl>/), 1)
  assert.equal(count(slide(6), /<a:tr /), 3)
  assert.equal(count(slide(6), /<a:tc>|<a:tc /), 6)
  for (const n of [1, 2, 3, 4, 5, 7]) assert.equal(count(slide(n), /<a:tbl>/), 0)

  const notes = /Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/.exec(relsOf(parts, 'ppt/slides/slide2.xml'))?.[1]
  assert.ok(notes)
  assert.ok(texts(part(parts, `ppt/notesSlides/${notes}`)).includes('Nhấn mạnh 320 cửa hàng.'))

  for (const [path, xml] of parts) {
    if (!path.endsWith('.xml')) continue
    assert.doesNotMatch(xml, /lang="en-US"|<c:lang val="en-US"\/>/, `${path} still says en-US`)
    assert.equal(xml.normalize('NFC'), xml, `${path} is not NFC`)
  }
  for (const n of [1, 2, 3, 4, 5, 6, 7]) {
    const runs = [...slide(n).matchAll(/<a:rPr\b[^>]*>/g)].map(m => m[0])
    assert.ok(runs.length > 0)
    for (const r of runs) assert.match(r, /lang="vi-VN"/)
    for (const latin of slide(n).matchAll(/<a:latin typeface="([^"]+)"/g)) assert.equal(latin[1], 'Arial')
  }
  assert.match(part(parts, 'ppt/theme/theme1.xml'), /<a:majorFont><a:latin typeface="Arial"/)
  assert.match(part(parts, 'docProps/core.xml'), /<dcterms:modified[^>]*>2026-12-16T09:00:00Z<\/dcterms:modified>/)
})

test('decomposed Vietnamese and XML characters are written safely', async () => {
  const hostile = '<b>&"Tổng</b> \'kết\''
  const { parts } = await exported(hostile.normalize('NFD'), [
    { id: 'a', layout: 'chart', title: hostile.normalize('NFD'), body: hostile, notes: hostile, source: hostile, chart: { label: hostile, unit: '"%"', series: [{ label: hostile, value: -3 }] } },
    { id: 'b', layout: 'table', title: '', body: '', notes: '', source: '', table: { columns: [hostile], rows: [[hostile.normalize('NFD')]] } },
    { id: 'c', layout: 'twoColumn', title: '', body: '', notes: '', source: '', columns: [{ heading: hostile, text: hostile }, { heading: '', text: '' }] },
  ])
  const escaped = '&lt;b&gt;&amp;&quot;Tổng&lt;/b&gt; &apos;kết&apos;'
  const slide1 = part(parts, 'ppt/slides/slide1.xml')
  assert.equal(texts(slide1).filter(t => t === escaped).length, 4)
  assert.ok(texts(part(parts, 'ppt/slides/slide2.xml')).filter(t => t === escaped).length === 2)
  const chart = part(parts, chartOf(parts, 1) as string)
  assert.match(chart, /<c:v>&lt;b&gt;&amp;(&quot;|")Tổng&lt;\/b&gt; ('|&apos;)kết('|&apos;)<\/c:v>/)
  assert.match(chart, /formatCode="#,##0&quot;%&quot;"|<c:numFmt formatCode="#,##0&quot;%&quot;"/)
  assert.doesNotMatch(chart, /<c:min val="0"\/>/)
  assert.match(part(parts, 'docProps/core.xml'), /<dc:title>&lt;b&gt;&amp;(&quot;|")Tổng&lt;\/b&gt; ('|&apos;)kết('|&apos;)<\/dc:title>/)
})

test('an empty deck still exports a valid file', async () => {
  const { file, parts } = await exported('', [])
  assert.equal(file.fileName, 'Untitled deck.pptx')
  assert.equal(count(part(parts, 'ppt/presentation.xml'), /<p:sldId /), 0)
  assert.equal([...parts.keys()].filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p)).length, 0)
  assert.match(part(parts, '[Content_Types].xml'), /<Override PartName="\/ppt\/slideMasters\/slideMaster1\.xml" ContentType="application\/vnd\.openxmlformats-officedocument\.presentationml\.slideMaster\+xml"\/>/)
})

test('a very long table stays one native table on its slide', async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => [`Hàng ${i + 1}`, String(i)])
  const { parts } = await exported('Dài', [{ id: 't', layout: 'table', title: 'Bảng dài', body: '', notes: '', source: '', table: { columns: ['Tên', 'Số'], rows } }])
  const slide = part(parts, 'ppt/slides/slide1.xml')
  assert.equal(count(slide, /<a:tbl>/), 1)
  assert.equal(count(slide, /<a:tr /), 1001)
  assert.equal([...parts.keys()].filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p)).length, 1)
})

const chart = (unit: string) => ({ label: 'Doanh thu', unit, series: [{ label: 'T1', value: 131 }, { label: 'T3', value: 172 }] })

test('a chart without a takeaway draws no empty panel, and a word unit is set apart from the number', async () => {
  const { parts } = await exported('Quý 1', [
    { id: 'a', layout: 'chart', title: 'Tháng 3 cao nhất', body: '', notes: '', source: '', chart: chart('triệu đồng') },
    { id: 'b', layout: 'chart', title: 'Tăng trưởng', body: 'Tăng đều', notes: '', source: '', chart: chart('%') },
  ])
  assert.ok(!texts(part(parts, 'ppt/slides/slide1.xml')).includes('KEY TAKEAWAY'))
  assert.ok(texts(part(parts, 'ppt/slides/slide2.xml')).includes('KEY TAKEAWAY'))
  const code = (n: number) => /<c:numFmt formatCode="([^"]*)"/.exec(part(parts, chartOf(parts, n) ?? ''))?.[1]
  assert.equal(code(1), '#,##0&quot; triệu đồng&quot;')
  assert.equal(code(2), '#,##0&quot;%&quot;')
})
