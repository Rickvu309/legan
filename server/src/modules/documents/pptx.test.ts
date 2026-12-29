import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { Deck } from './model.ts'
import { BODY_FLOOR_PT, exportPptx } from './pptx.ts'
import { chartValueFormat } from './chartValues.ts'
import cases from './chartValues.json' with { type: 'json' }
import { SAMPLE } from './fixtures.testkit.ts'
import { assertPackage, count, part, unzip, type Parts } from './ooxml.testkit.ts'

const AT = new Date('2026-12-16T09:00:00Z')

async function exported(title: string, slides: Deck['slides']) {
  const file = await exportPptx({ title, slides }, { at: AT })
  const parts = await unzip(file.bytes)
  assertPackage(parts)
  return { file, parts }
}

const texts = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1] ?? '')
const relsOf = (parts: Parts, path: string) => {
  const dir = path.slice(0, path.lastIndexOf('/'))
  const name = path.slice(path.lastIndexOf('/') + 1)
  return part(parts, `${dir}/_rels/${name}.rels`)
}
const chartOf = (parts: Parts, slide: number) => {
  const target = /Target="(?:\.\.|\/ppt)\/charts\/(chart\d+\.xml)"/.exec(relsOf(parts, `ppt/slides/slide${slide}.xml`))?.[1]
  return target ? `ppt/charts/${target}` : null
}

test('the title of every slide and of its layout stands on the left', async () => {
  const { parts } = await exported('Báo cáo', SAMPLE.slides)
  const aligned = (folder: string) => [...parts].filter(([path]) => new RegExp(`^ppt/${folder}/[^/]+\\.xml$`).test(path))
    .flatMap(([, xml]) => (xml.match(/<p:sp>.*?<\/p:sp>/gs) ?? []).filter(shape => /<p:ph [^>]*type="title"/.test(shape)))
    .map(shape => [...shape.matchAll(/<a:pPr\b[^>]*>/g)].map(([properties]) => /algn="(\w+)"/.exec(properties)?.[1]))
  assert.deepEqual(aligned('slides'), SAMPLE.slides.map(() => ['l']))
  assert.deepEqual(aligned('slideLayouts'), Array.from({ length: 6 }, () => ['l']))
})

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
  assert.deepEqual(texts(slide(3)), ['Thị trường', '3', '01', 'Phần này chứng minh điều gì'])
  assert.deepEqual(texts(slide(4)), ['Doanh thu tăng đều', 'Nguồn: BCTC', '4', 'Doanh thu, tỷ đồng', 'ĐIỂM CHÍNH', 'Tăng 18% mỗi năm'])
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
  assert.deepEqual(labelTexts(chart), ['-3\u00a0"%"'])
  assert.match(part(parts, 'docProps/core.xml'), /<dc:title>&lt;b&gt;&amp;(&quot;|")Tổng&lt;\/b&gt; ('|&apos;)kết('|&apos;)<\/dc:title>/)
})

test('an empty deck still exports a valid file', async () => {
  const { file, parts } = await exported('', [])
  assert.equal(file.fileName, 'Untitled deck.pptx')
  assert.equal(count(part(parts, 'ppt/presentation.xml'), /<p:sldId /), 0)
  assert.equal([...parts.keys()].filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p)).length, 0)
  assert.match(part(parts, '[Content_Types].xml'), /<Override PartName="\/ppt\/slideMasters\/slideMaster1\.xml" ContentType="application\/vnd\.openxmlformats-officedocument\.presentationml\.slideMaster\+xml"\/>/)
})

test('a very long table continues on following slides with its header row and title', async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => [`Hàng ${i + 1}`, String(i)])
  const { parts } = await exported('Dài', [
    { id: 't', layout: 'table', title: 'Bảng dài', body: '', notes: 'Ghi chú', source: 'Nguồn: BCTC', table: { columns: ['Tên', 'Số'], rows } },
    { id: 'e', layout: 'section', title: 'Hết', body: '', notes: '', source: '' },
  ])
  const found = tables(parts)
  const slides = slidePaths(parts)
  assert.equal(slides.length, found.length + 1)
  assert.ok(found.length > 1)
  assert.deepEqual(found.map(t => t.title), found.map((_, i) => (i ? 'Bảng dài (tiếp theo)' : 'Bảng dài')))
  for (const t of found) {
    assert.equal(count(part(parts, t.path), /<a:tbl>/), 1)
    assert.deepEqual(t.rows[0], ['Tên', 'Số'])
    assert.ok(t.bottom <= SLIDE_H, `${t.path} runs below the slide`)
  }
  assert.deepEqual(found.flatMap(t => t.rows.slice(1)), rows)
  slides.forEach((path, i) => assert.ok(texts(part(parts, path)).includes(String(i + 1)), `${path} is numbered ${i + 1}`))
  const notes = [...parts.keys()].filter(p => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(p)).filter(p => texts(part(parts, p)).includes('Ghi chú'))
  assert.equal(notes.length, 1, 'speaker notes stay on the first slide only')
})

const chart = (unit: string) => ({ label: 'Doanh thu', unit, series: [{ label: 'T1', value: 131 }, { label: 'T3', value: 172 }] })

test('a chart without a takeaway draws no empty panel', async () => {
  const { parts } = await exported('Quý 1', [
    { id: 'a', layout: 'chart', title: 'Tháng 3 cao nhất', body: '', notes: '', source: '', chart: chart('triệu đồng') },
    { id: 'b', layout: 'chart', title: 'Tăng trưởng', body: 'Tăng đều', notes: '', source: '', chart: chart('%') },
  ])
  assert.ok(!texts(part(parts, 'ppt/slides/slide1.xml')).includes('ĐIỂM CHÍNH'))
  assert.ok(texts(part(parts, 'ppt/slides/slide2.xml')).includes('ĐIỂM CHÍNH'))
})

const EN = { group: ',', decimal: '.' }
const VI = { group: '.', decimal: ',' }
const marksOf = (locale: string) => (locale === 'vi-VN' ? VI : EN)

function grouped(value: number, decimals: number, marks: typeof EN) {
  const [whole = '', fraction] = value.toFixed(decimals).split('.')
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, marks.group) + (fraction ? marks.decimal + fraction : '')
}

function render(code: string, value: number, marks = EN) {
  let out = ''
  let numbers = 0
  for (let rest = code; rest;) {
    const quoted = /^"([^"]*)"/.exec(rest)
    const escaped = /^\\([\s\S])/u.exec(rest)
    const number = /^#,##0(?:\.(0+))?/.exec(rest)
    const token = quoted ?? escaped ?? number
    if (!token) assert.fail(`format code ${JSON.stringify(code)} has a token this reader does not know at ${JSON.stringify(rest)}`)
    if (token === number) {
      numbers += 1
      out += grouped(Math.abs(value), number[1]?.length ?? 0, marks)
    } else out += token[1]
    rest = rest.slice(token[0].length)
  }
  assert.equal(numbers, 1, `format code ${JSON.stringify(code)} holds one number`)
  return (value < 0 ? '-' : '') + out
}

const unxml = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

function labels(chartXml: string) {
  const series = /<c:ser>[\s\S]*?<\/c:ser>/.exec(chartXml)?.[0] ?? ''
  const values = [...(/<c:val>[\s\S]*?<\/c:val>/.exec(series)?.[0] ?? '').matchAll(/<c:pt idx="(\d+)"><c:v>([^<]*)<\/c:v>/g)].map(m => Number(m[2]))
  const group = /<c:dLbls>[\s\S]*?<\/c:dLbls>/.exec(series)?.[0] ?? ''
  const own = new Map([...group.matchAll(/<c:dLbl><c:idx val="(\d+)"\/><c:numFmt formatCode="([^"]*)" sourceLinked="0"\/>/g)].map(m => [Number(m[1]), unxml(m[2] ?? '')]))
  const shared = unxml(/<c:numFmt formatCode="([^"]*)"/.exec(group.replace(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g, ''))?.[1] ?? '')
  return values.map((value, idx) => ({ value, code: own.get(idx) ?? shared }))
}

const labelTexts = (chartXml: string, marks = EN) => labels(chartXml).map(l => render(l.code, l.value, marks))

test('a chart value and its unit get the format code that reads as the screen does, in every agreed case', () => {
  assert.equal(cases.vectors.length, 28)
  for (const c of cases.vectors) {
    const code = chartValueFormat(c.value, c.unit)
    assert.equal(render(code, c.value, marksOf(c.locale)), c.text, `${c.value} ${JSON.stringify(c.unit)} in ${c.locale} with ${JSON.stringify(code)}`)
  }
})

test('the format code of a chart value keeps a quote or a backslash in its unit as plain text', () => {
  for (const unit of ['"%"', 'a\\b', '"', '\\', 'x";0;"y', '\\"']) {
    assert.equal(render(chartValueFormat(-1234.5, unit), -1234.5), `-1,234.5\u00a0${unit}`, unit)
  }
})

const MIXED: Deck['slides'] = [
  { id: 'w', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: { label: 'Doanh thu', unit: 'million VND', series: [{ label: 'T1', value: 131.2 }, { label: 'T2', value: 172 }, { label: 'T3', value: 1234567.125 }] } },
  { id: 'm', layout: 'chart', title: 'Chi phí', body: '', notes: '', source: '', chart: { label: 'Chi phí', unit: '$', series: [{ label: 'A', value: 40 }, { label: 'B', value: -1234.5 }, { label: 'C', value: 0.25 }] } },
  { id: 'p', layout: 'chart', title: 'Biên', body: '', notes: '', source: '', chart: { label: 'Biên', unit: '%', series: [{ label: 'A', value: 22 }, { label: 'B', value: 21.5 }] } },
]

test('each bar of an exported chart carries the format code its own value needs', async () => {
  const { parts } = await exported('Biểu đồ', MIXED)
  const read = (n: number) => part(parts, chartOf(parts, n) ?? '')
  assert.deepEqual(labels(read(1)).map(l => l.code), ['#,##0.0"\u00a0million VND"', '#,##0"\u00a0million VND"', '#,##0.000"\u00a0million VND"'])
  assert.deepEqual(labelTexts(read(1)), ['131.2\u00a0million VND', '172\u00a0million VND', '1,234,567.125\u00a0million VND'])
  assert.deepEqual(labelTexts(read(1), VI), ['131,2\u00a0million VND', '172\u00a0million VND', '1.234.567,125\u00a0million VND'])
  assert.deepEqual(labels(read(2)).map(l => l.code), ['"$"#,##0', '"$"#,##0.0', '"$"#,##0.00'])
  assert.deepEqual(labelTexts(read(2)), ['$40', '-$1,234.5', '$0.25'])
  assert.deepEqual(labelTexts(read(3)), ['22%', '21.5%'])
  for (const n of [1, 2, 3]) {
    const series = /<c:ser>[\s\S]*?<\/c:ser>/.exec(read(n))?.[0] ?? ''
    const own = [...series.matchAll(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g)].map(m => m[0])
    assert.equal(own.length, MIXED[n - 1]?.chart?.series.length, `chart ${n} has one label per bar`)
    for (const dLbl of own) {
      assert.match(dLbl, /^<c:dLbl><c:idx val="\d+"\/><c:numFmt [^>]*\/><c:txPr>[\s\S]*<\/c:txPr><c:showLegendKey val="0"\/><c:showVal val="1"\/><c:showCatName val="0"\/><c:showSerName val="0"\/><c:showPercent val="0"\/><c:showBubbleSize val="0"\/><\/c:dLbl>$/)
      assert.match(dLbl, /<a:defRPr b="1"[^>]*sz="1390"[\s\S]*<a:latin typeface="Arial"\/>/)
    }
  }
})

const barFills = (xml: string) => [...xml.matchAll(/<c:dPt>[\s\S]*?<a:srgbClr val="([0-9A-F]{6})"/g)].map(m => m[1])

const revenue = (series: [string, number][]) => ({ label: 'Doanh thu', unit: 'million VND', series: series.map(([label, value]) => ({ label, value })) })

test('a chart highlights its largest actual bar, greys the others and keeps estimates light', async () => {
  const { parts } = await exported('Biểu đồ', [
    { id: 'c1', layout: 'chart', title: 'Tháng 3 cao nhất', body: '', notes: '', source: '', chart: revenue([['Tháng 1', 131.2], ['Tháng 2', 128.05], ['Tháng 3', 171.85]]) },
    { id: 'c2', layout: 'chart', title: 'Dự báo', body: '', notes: '', source: '', chart: revenue([['2025', 90], ['2026', 120], ['2027E', 150]]) },
  ])
  assert.deepEqual(barFills(part(parts, chartOf(parts, 1) ?? '')), ['BFC3C8', 'BFC3C8', '288164'])
  assert.deepEqual(barFills(part(parts, chartOf(parts, 2) ?? '')), ['BFC3C8', '288164', 'A3C9BC'])
})

const valueAxisScaling = (xml: string) => /<c:valAx>[\s\S]*?<\/c:scaling>/.exec(xml)?.[0] ?? ''
const barValues = (xml: string) => [...(/<c:val>[\s\S]*?<\/c:val>/.exec(xml)?.[0] ?? '').matchAll(/<c:v>([^<]*)<\/c:v>/g)].map(m => Number(m[1]))

test('a chart with a value below zero keeps that value and leaves its axis free to go below zero', async () => {
  const { parts } = await exported('Biểu đồ', MIXED)
  const read = (n: number) => part(parts, chartOf(parts, n) ?? '')
  assert.deepEqual(barValues(read(2)), [40, -1234.5, 0.25])
  assert.doesNotMatch(valueAxisScaling(read(2)), /<c:min /)
  assert.match(valueAxisScaling(read(1)), /<c:min val="0"\/>/)
})

const LONG_TITLE = 'Doanh thu bán lẻ tiện lợi tăng đều qua ba năm và vượt kế hoạch ở mọi vùng, nhất là miền Nam'
const LONG_BODY = Array.from({ length: 12 }, (_, i) => `Lý do ${i + 1}: cửa hàng mới mở ở khu dân cư đông, chi phí thuê thấp và khách quay lại nhiều.`).join('\n')
const TABLE_ROWS = Array.from({ length: 25 }, (_, i) => [`Chỉ tiêu ${i + 1}`, String((i + 1) * 37)])
const EVERY_LAYOUT: Deck['slides'] = [
  { id: 'l1', layout: 'title', title: 'Báo cáo thẩm định', body: 'Phúc An', notes: '', source: '' },
  { id: 'l2', layout: 'action', title: LONG_TITLE, body: LONG_BODY, notes: '', source: 'Nguồn: Legan' },
  { id: 'l3', layout: 'chart', title: 'Doanh thu tăng đều', body: 'Tăng 18%', notes: '', source: '', chart: { label: 'Doanh thu', unit: '', series: [{ label: '2024', value: 1 }] } },
  { id: 'l4', layout: 'twoColumn', title: 'Điểm mạnh và rủi ro', body: '', notes: '', source: '', columns: [{ heading: 'Mạnh', text: 'Một' }, { heading: 'Rủi ro', text: 'Hai' }] },
  { id: 'l5', layout: 'table', title: 'Kết quả theo chỉ tiêu', body: '', notes: '', source: '', table: { columns: ['Chỉ tiêu', 'Giá trị'], rows: TABLE_ROWS.slice(0, 2) } },
  { id: 'l6', layout: 'section', title: 'Thị trường', body: '', notes: '', source: '' },
]
const LAYOUT_NAMES: Record<Deck['slides'][number]['layout'], string> = { title: 'Title', action: 'Action title', chart: 'Chart', twoColumn: 'Two columns', table: 'Table', section: 'Section' }
const SLIDE_H = 6858000
const shapes = (xml: string) => [...xml.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g)].map(m => m[0])
const slidePaths = (parts: Parts) => [...parts.keys()].filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p)).toSorted((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]))
const layoutOf = (parts: Parts, slide: string) => {
  const target = /Target="\.\.\/slideLayouts\/(slideLayout\d+\.xml)"/.exec(relsOf(parts, slide))?.[1]
  return target ? part(parts, `ppt/slideLayouts/${target}`) : ''
}

test('every slide holds its title in PowerPoint’s title placeholder', async () => {
  const { parts } = await exported('Mọi bố cục', EVERY_LAYOUT)
  EVERY_LAYOUT.forEach((s, i) => {
    const titled = shapes(part(parts, `ppt/slides/slide${i + 1}.xml`)).filter(sp => /<p:ph\b[^>]*\btype="(title|ctrTitle)"/.test(sp))
    assert.equal(titled.length, 1, `slide ${i + 1} (${s.layout}) has one title placeholder`)
    assert.equal(texts(titled[0] ?? '').join(''), s.title, `slide ${i + 1} title placeholder holds its title`)
  })
  const action = shapes(part(parts, 'ppt/slides/slide2.xml')).find(sp => /<p:ph\b[^>]*type="title"/.test(sp)) ?? ''
  assert.match(action, /<a:off x="633968" y="798556"\/><a:ext cx="10923759" cy="777221"\/>/, 'the title keeps its place and size')
  assert.match(action, /sz="2450" b="1"/)
  assert.match(action, /<a:srgbClr val="202124"\/>/)
})

test('every slide uses a slide layout named for its Legan layout', async () => {
  const { parts } = await exported('Mọi bố cục', EVERY_LAYOUT)
  EVERY_LAYOUT.forEach((s, i) => {
    const name = /<p:cSld name="([^"]*)"/.exec(layoutOf(parts, `ppt/slides/slide${i + 1}.xml`))?.[1]
    assert.equal(name, LAYOUT_NAMES[s.layout], `slide ${i + 1} (${s.layout})`)
  })
  const layouts = [...parts.keys()].filter(p => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(p)).map(p => part(parts, p))
  assert.deepEqual(layouts.map(l => /<p:cSld name="([^"]*)"/.exec(l)?.[1]).toSorted(), Object.values(LAYOUT_NAMES).toSorted())
  for (const l of layouts) assert.match(l, /<p:ph\b[^>]*type="title"/)
  assert.equal(count(part(parts, 'ppt/slideMasters/slideMaster1.xml'), /<p:sldLayoutId /), 6)
})

test('a long body asks PowerPoint to fit it and keeps every word', async () => {
  const { parts } = await exported('Dài', [EVERY_LAYOUT[1] as Deck['slides'][number]])
  const body = shapes(part(parts, 'ppt/slides/slide1.xml')).find(sp => sp.includes('Lý do 1:')) ?? ''
  assert.match(body, /<a:normAutofit\b/, 'the body text frame shrinks to fit')
  const sizes = [...body.matchAll(/<a:rPr\b[^>]* sz="(\d+)"/g)].map(m => Number(m[1]) / 100)
  assert.ok(sizes.every(size => size < 16.8 && size >= BODY_FLOOR_PT), `the body is set smaller, down to the floor: ${sizes.join(', ')}`)
  assert.deepEqual(texts(body), LONG_BODY.split('\n'))
})

function tables(parts: Parts) {
  return slidePaths(parts).flatMap(path => {
    const xml = part(parts, path)
    const frame = /<p:graphicFrame>[\s\S]*?<\/p:graphicFrame>/.exec(xml)?.[0]
    if (!frame) return []
    const top = Number(/<p:xfrm><a:off x="\d+" y="(\d+)"\/>/.exec(frame)?.[1])
    const rows = [...frame.matchAll(/<a:tr h="(\d+)">([\s\S]*?)<\/a:tr>/g)]
    const height = rows.reduce((sum, [, h, row = '']) => {
      const cell = /<a:tcPr[^>]*marT="(\d+)"[^>]*marB="(\d+)"/.exec(row) ?? /<a:tcPr[^>]*marB="(\d+)"[^>]*marT="(\d+)"/.exec(row)
      const size = Math.max(...[...row.matchAll(/ sz="(\d+)"/g)].map(m => Number(m[1])))
      const measured = (cell ? Number(cell[1]) + Number(cell[2]) : 0) + (size / 100) * 1.2 * 12700
      return sum + Math.max(Number(h), measured)
    }, 0)
    return [{ path, bottom: top + height, title: texts(shapes(xml).find(sp => /<p:ph\b[^>]*type="title"/.test(sp)) ?? '').join(''), rows: rows.map(([, , row = '']) => texts(row)) }]
  })
}

test('a long table never runs below the slide', async () => {
  const { parts } = await exported('Bảng', [{ ...(EVERY_LAYOUT[4] as Deck['slides'][number]), table: { columns: ['Chỉ tiêu', 'Giá trị'], rows: TABLE_ROWS } }])
  const found = tables(parts)
  assert.ok(found.length > 1)
  for (const t of found) assert.ok(t.bottom <= SLIDE_H, `${t.path}: the table ends at ${Math.round(t.bottom)} EMU, below the slide at ${SLIDE_H}`)
  assert.deepEqual(found.flatMap(t => t.rows.slice(1)), TABLE_ROWS)
})

test('a chart with no data exports its title and no bars', async () => {
  for (const empty of [{ label: '', unit: '', series: [] }, undefined]) {
    const { parts } = await exported('Trống', [{ id: 'c', layout: 'chart', title: 'Doanh thu', body: '', notes: '', source: '', chart: empty }])
    const slide = part(parts, 'ppt/slides/slide1.xml')
    assert.ok(texts(slide).includes('Doanh thu'))
    assert.equal(chartOf(parts, 1), null)
    assert.equal([...parts.keys()].filter(p => p.startsWith('ppt/charts/')).length, 0)
    assert.ok(!texts(slide).some(t => /^(40|55|70|2024|2025|2026)$/.test(t ?? '')))
  }
})

test('a body too long for the floor size keeps every word at the floor and leaves the rest to PowerPoint’s autofit', async () => {
  const body = Array.from({ length: 60 }, (_, i) => `Dòng ${i + 1} với nhiều chữ để không vừa trang ngay cả khi chữ đã nhỏ nhất có thể.`).join('\n')
  const { parts } = await exported('Rất dài', [{ id: 'a', layout: 'action', title: 'Rất dài', body, notes: '', source: '' }])
  const frame = shapes(part(parts, 'ppt/slides/slide1.xml')).find(sp => sp.includes('Dòng 1 ')) ?? ''
  assert.match(frame, /<a:normAutofit\b/)
  assert.deepEqual([...new Set([...frame.matchAll(/<a:rPr\b[^>]* sz="(\d+)"/g)].map(m => Number(m[1])))], [BODY_FLOOR_PT * 100])
  assert.deepEqual(texts(frame), body.split('\n'))
})

test('the wall clock never reaches a PowerPoint export: the same date gives the same bytes, and every part carries that date', async t => {
  const slides = SAMPLE.slides.filter(s => s.layout !== 'chart')
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-03-01T10:00:00Z') })
  const first = await exportPptx({ title: 'Kế hoạch', slides }, { at: AT })
  t.mock.timers.tick(7_000)
  const second = await exportPptx({ title: 'Kế hoạch', slides }, { at: AT })
  assert.deepEqual(second.bytes, first.bytes)
  const zip = await JSZip.loadAsync(second.bytes)
  for (const file of Object.values(zip.files)) assert.equal(file.date.toISOString(), '2026-12-16T09:00:00.000Z', file.name)
})

const beat = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => [`Quận ${from + i}`, String((from + i) * 10 + 90), String((from + i) * 10 + 100)])
const beatSlide = (id: string, title: string, rows: string[][]): Deck['slides'][number] => ({ id, layout: 'table', title, body: '', notes: '', source: '', table: { columns: ['Item', 'Plan', 'Actual'], rows } })
const bodySizes = (parts: Parts, path: string) => {
  const frame = /<p:graphicFrame>[\s\S]*?<\/p:graphicFrame>/.exec(part(parts, path))?.[0] ?? ''
  return [...new Set([...frame.matchAll(/<a:tr h="\d+">([\s\S]*?)<\/a:tr>/g)].slice(1).flatMap(([, row = '']) => [...row.matchAll(/ sz="(\d+)"/g)].map(m => Number(m[1]))))]
}
const chainPages = async (slides: Deck['slides']) => {
  const { parts } = await exported('Tuyến', slides)
  const found = tables(parts)
  for (const t of found) assert.ok(t.bottom <= SLIDE_H, `${t.path}: the table ends at ${Math.round(t.bottom)} EMU, below the slide at ${SLIDE_H}`)
  return { pages: slidePaths(parts).length, titles: found.map(t => t.title), rows: found.map(t => t.rows.length - 1), sizes: [...new Set(found.flatMap(t => bodySizes(parts, t.path)))] }
}

test('a table slide and the slide that continues it export as two pages at one size', async () => {
  const got = await chainPages([beatSlide('a', 'The pilot beat plan', beat(1, 10)), beatSlide('b', 'The pilot beat plan (continued)', beat(11, 16))])
  assert.deepEqual({ pages: got.pages, titles: got.titles, rows: got.rows, oneSize: got.sizes.length }, { pages: 2, titles: ['The pilot beat plan', 'The pilot beat plan (continued)'], rows: [10, 6], oneSize: 1 })
  assert.ok((got.sizes[0] ?? 0) < 1540, `the chain shrinks below full size to keep ten rows on one page: ${got.sizes[0]}`)
})

test('a chain that fits only at the floor size still exports one page per slide, every page at the floor', async () => {
  const got = await chainPages([beatSlide('a', 'The pilot beat plan', beat(1, 11)), beatSlide('b', 'The pilot beat plan (continued)', beat(12, 14))])
  assert.deepEqual({ pages: got.pages, rows: got.rows, sizes: got.sizes }, { pages: 2, rows: [11, 3], sizes: [930] })
})

test('a chain that overflows even at the floor size splits only the rows that do not fit, at the floor, and never doubles (continued)', async () => {
  const got = await chainPages([beatSlide('a', 'The pilot beat plan', beat(1, 12)), beatSlide('b', 'The pilot beat plan (continued)', beat(13, 18))])
  assert.deepEqual(got, { pages: 3, titles: ['The pilot beat plan', 'The pilot beat plan (continued)', 'The pilot beat plan (continued)'], rows: [11, 1, 6], sizes: [930] })
})

test('a table slide that is not part of a chain keeps full size when it fits', async () => {
  const got = await chainPages([beatSlide('a', 'The pilot beat plan', beat(1, 4)), beatSlide('b', 'Another table', beat(5, 15))])
  assert.equal(got.pages, 2)
  const { parts } = await exported('Tuyến', [beatSlide('a', 'The pilot beat plan', beat(1, 4))])
  assert.deepEqual(bodySizes(parts, slidePaths(parts)[0] ?? ''), [1540])
})

test('a deck exported twice is the same file, and every chart keeps its own numbers', async () => {
  const slides: Deck['slides'] = Array.from({ length: 11 }, (_, i) => ({
    id: String(i), layout: 'chart', title: 'chart10.xml', body: '', notes: '', source: '',
    chart: { label: 'Harvest', unit: '', series: [{ label: 'Apple', value: 32 + i }, { label: 'Pear', value: 73 + i }] },
  }))
  const title = 'Fruit'
  const { file, parts } = await exported(title, slides)
  const zip = await JSZip.loadAsync(file.bytes)
  for (const [i, slide] of slides.entries()) {
    const n = i + 1
    const path = `ppt/slides/slide${n}.xml`
    const chartPath = `ppt/charts/chart${n}.xml`
    assert.equal(chartOf(parts, n), chartPath)
    assert.ok(texts(part(parts, path)).includes('chart10.xml'))
    const id = /<c:chart [^>]*r:id="([^"]+)"/.exec(part(parts, path))?.[1]
    assert.ok(relsOf(parts, path).includes(`Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="/${chartPath}"`))
    const book = `embeddings/Microsoft_Excel_Worksheet${n}.xlsx`
    const data = /<c:externalData r:id="([^"]+)"/.exec(part(parts, chartPath))?.[1]
    assert.ok(relsOf(parts, chartPath).includes(`Id="${data}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="../${book}"`))
    const values = slide.chart?.series.map(p => String(p.value))
    const cache = /<c:val>([\s\S]*?)<\/c:val>/.exec(part(parts, chartPath))?.[1] ?? ''
    assert.deepEqual([...cache.matchAll(/<c:v>([^<]+)<\/c:v>/g)].map(m => m[1]), values)
    const bytes = await zip.file('ppt/' + book)?.async('uint8array')
    assert.ok(bytes)
    const sheet = await unzip(bytes)
    assertPackage(sheet)
    assert.deepEqual([...part(sheet, 'xl/worksheets/sheet1.xml').matchAll(/<c r="B\d+"><v>([^<]+)<\/v>/g)].map(m => m[1]), values)
    for (const entry of Object.values((await JSZip.loadAsync(bytes)).files)) assert.equal(+entry.date, +AT)
    for (const tag of ['created', 'modified']) assert.ok(part(sheet, 'docProps/core.xml').includes(`2026-12-16T09:00:00Z</dcterms:${tag}>`))
  }
  const other = await exported(title, slides.slice(0, 2))
  assert.ok(!Buffer.from(file.bytes).equals(other.file.bytes))
  assert.ok(Buffer.from(file.bytes).equals((await exported(title, slides)).file.bytes))
  const fresh = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { exportPptx } from '${new URL('./pptx.ts', import.meta.url).href}'
    process.stdout.write((await exportPptx(JSON.parse(process.argv[1]), { at: new Date(process.argv[2]) })).bytes)
  `, JSON.stringify({ title, slides }), AT.toISOString()])
  assertPackage(await unzip(fresh))
  assert.ok(fresh.equals(file.bytes))
})

test('speaker notes keep their lines in the PowerPoint file', async () => {
  const { parts } = await exported('Coffee shop', [{ id: 'a', layout: 'action', title: 'The idea', body: 'A small shop', notes: 'Greet the guests\nPrice < 5 & more\n\nAsk for the decision', source: '' }])
  const xml = part(parts, 'ppt/notesSlides/notesSlide1.xml')
  const spoken = [...xml.matchAll(/<a:p>[\s\S]*?<\/a:p>/g)].map(([paragraph]) => texts(paragraph).join(''))
  assert.deepEqual(spoken.slice(0, 4), ['Greet the guests', 'Price &lt; 5 &amp; more', '', 'Ask for the decision'])
  assertPackage(parts)
})

test('only a year with an E after it is drawn as an estimate, and a word in capitals is not', async () => {
  const { parts } = await exported('Coffee shop', [
    { id: 'c1', layout: 'chart', title: 'Coffee sells most', body: '', notes: '', source: '', chart: revenue([['COFFEE', 150], ['TEA', 90], ['2027E', 60], ['2027 E', 50], ['Plan E', 40]]) },
  ])
  assert.deepEqual(barFills(part(parts, chartOf(parts, 1) ?? '')), ['288164', 'BFC3C8', 'A3C9BC', 'A3C9BC', 'BFC3C8'])
})
