import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import JSZip from 'jszip'
import { createDeckEngine, type DeckFile, type PaintedDeck, type SourceSlide } from 'legan-deck-engine'

const PACKAGE = join(dirname(fileURLToPath(import.meta.resolve('legan-deck-engine'))), '../..')
const look = { font: 'Calibri', screenFont: 'Calibri,sans-serif', colors: { accent1: '#077045' }, boldStyles: ['title'] }
let reached = 0
globalThis.fetch = () => {
  reached++
  return Promise.reject(new Error('the deck engine reached for the network'))
}
const engine = createDeckEngine({ look })

function openDeck() {
  const held = { deck: engine.start('Quý 1') }
  const session = engine.session({ id: 'test', deck: held.deck, onChange: async next => { held.deck = next } })
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await session.fetch(new Request('https://legan.app/tools', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }))
    return response.text()
  }
  const run = async (script: string) => {
    const id = /deck\\":\s*\\"([\w-]+)/.exec(await call('airdesign_get_app_state', {}))?.[1]
    const text = await call('airdesign_execute', { deck: id, script })
    assert.ok(!text.includes('"isError":true'), text)
    return { id, runId: /runId\\":\s*\\"([\w-]+)/.exec(text)?.[1] }
  }
  return { held, call, run }
}

async function twoSlides(picture = false): Promise<DeckFile> {
  const { held, run } = openDeck()
  await run('update({ target: "s:4", text: "Doanh thu vượt kế hoạch" })')
  await run('const s = insert({ kind: "slide" }); insert({ kind: "block", block: "column", parent: s, box: { x: 120, y: 240, w: 1400, h: 600 }, title: "", subtitle: "Tỷ đồng", rows: [["Tháng 1", 131.2], ["Tháng 2", 128.1], ["Tháng 3", 171.9]], focus: "Tháng 3", source: "Sổ bán hàng" })')
  if (picture) await run('insert({ parent: "s:3", kind: "icon", icon: "star", box: { x: 80, y: 240, w: 120, h: 120 } })')
  return held.deck
}

test('the packaged deck engine draws and exports a deck with no network', async () => {
  const deck = await twoSlides()
  assert.deepEqual(engine.outline(deck).length, 2)
  const { slides } = await engine.paint(deck)
  assert.match(slides[0]?.html ?? '', /Doanh thu vượt/)
  assert.match(slides[1]?.html ?? '', />171\.9</)
  assert.match(slides[1]?.html ?? '', />2<\/span>/, 'the second slide shows its page number')
  assert.doesNotMatch(slides.map(slide => slide.html).join(''), /airdesign-face/)
  assert.equal(Buffer.from(await engine.pdf(deck)).subarray(0, 5).toString(), '%PDF-')
})

test('the agent can look at a slide it made', async () => {
  const { held, call, run } = openDeck()
  const { id } = await run('update({ target: "s:4", text: "Doanh thu" })')
  const seen = await call('airdesign_execute', { deck: id, script: 'screenshot({ target: "s:3" })' })
  const picture = /"type":"image","data":"([^"]+)"/.exec(seen)?.[1]
  assert.ok(picture, seen.slice(0, 600))
  assert.deepEqual([...Buffer.from(picture, 'base64').subarray(0, 3)], [0xff, 0xd8, 0xff])
  assert.ok(engine.check(held.deck))
})

test('the same deck gives the same PowerPoint file with its picture, chart and workbook', async () => {
  const deck = await twoSlides(true)
  const first = await engine.pptx(deck)
  const zip = await JSZip.loadAsync(first)
  assert.match(await zip.file('ppt/slides/slide1.xml')?.async('string') ?? '', /<p:pic>/)
  const chart = await zip.file('ppt/charts/chart1.xml')?.async('string')
  assert.match(chart ?? '', /<c:barChart>/)
  assert.match(chart ?? '', /<c:v>171\.9<\/c:v>/)
  const book = await zip.file('ppt/embeddings/chart1.xlsx')?.async('uint8array')
  assert.ok(book)
  const sheet = await (await JSZip.loadAsync(book)).file('xl/worksheets/sheet1.xml')?.async('string')
  assert.match(sheet ?? '', /<v>171\.9<\/v>/)
  await new Promise(resolve => setTimeout(resolve, 2100))
  assert.ok(Buffer.from(first).equals(await engine.pptx(deck)))
})

test('a chart that writes 6,8 stays a real chart, shows 6,8 to every reader, and keeps the text in step with the number', async () => {
  const { held, run } = openDeck()
  await run('const s = insert({ kind: "slide" }); const b = insert({ kind: "block", block: "column", parent: s, box: { x: 120, y: 240, w: 1400, h: 600 }, title: "", subtitle: "Tỷ đồng", rows: [["2026", 6.8], ["2027", 7.8]], focus: "2026", source: "" })')
  const spoken = JSON.parse(JSON.stringify(held.deck).replaceAll('"chars":"6.8"', '"chars":"6,8"').replaceAll('"chars":"7.8"', '"chars":"7,8"')) as DeckFile
  const zip = await JSZip.loadAsync(await engine.pptx(spoken))
  const chart = (await zip.file('ppt/charts/chart1.xml')?.async('string')) ?? ''
  assert.deepEqual([...chart.matchAll(/type="CELLRANGE">.*?<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]), ['6,8', '7,8'])
  assert.match(chart, /<c15:f>Sheet1!\$C\$2:\$C\$3<\/c15:f>/)
  const book = await zip.file('ppt/embeddings/chart1.xlsx')?.async('uint8array')
  const sheet = (await (await JSZip.loadAsync(book ?? new Uint8Array())).file('xl/worksheets/sheet1.xml')?.async('string')) ?? ''
  assert.match(sheet, /<c r="B2"><v>6\.8<\/v><\/c>/)
  assert.match(sheet, /<c r="C2" t="str"><f>[^<]*B2[^<]*<\/f><v>6,8<\/v><\/c>/)
})

test('a deck with many icons downloads with little memory', async () => {
  const { held, run } = openDeck()
  await run(`const names = ["star", "heart", "house", "users", "calendar", "truck", "bell", "camera", "cloud", "clock"]
    for (const from of [0, 6]) {
      const slide = insert({ kind: "slide" })
      for (let row = 0; row < 6; row++) names.forEach((icon, i) => {
        const side = 122 + (from + row + i) % 12
        insert({ parent: slide, kind: "icon", icon, box: { x: i * 180, y: row * 180, w: side, h: side } })
      })
    }`)
  await engine.pptx(await twoSlides())
  const before = process.memoryUsage().rss
  await engine.pptx(held.deck)
  const grownMb = (process.memoryUsage().rss - before) / 2 ** 20
  assert.ok(grownMb < 120, `the process grew by ${Math.round(grownMb)} MB`)
})

test('closing a deck names each bar chart that was drawn by hand, once', async () => {
  const { held, call, run } = openDeck()
  const { id, runId } = await run('const s = insert({ kind: "slide" }); [300, 420, 520].forEach((h, i) => insert({ parent: s, kind: "shape", shape: "rect", fill: "accent1", box: { x: 200 + i * 300, y: 900 - h, w: 160, h } }))')
  assert.deepEqual(await engine.drawnCharts(held.deck), [{ slide: 2, kind: 'column' }])
  assert.match(await call('airdesign_stop_run', { deck: id, runId }), /slide 2 \(a column chart: use kit\/column\)/)
  assert.doesNotMatch(await call('airdesign_stop_run', { deck: id, runId }), /drawn by hand/)
  assert.deepEqual(await engine.drawnCharts(await twoSlides()), [])
})

test('a table line that just fits keeps its breaks in PowerPoint', async () => {
  const { held, run } = openDeck()
  const rows = [
    ['Decision', 'Why', 'What to weigh', 'Who and when'],
    ['1. Approve $1.2M for rooftop solar at Cà Mau', 'Expected payback is 4.5 years, or about $0.27M saved a year', 'With the line, debt could reach about 2.7x EBITDA, against a 3.0x limit', 'Board decides on 14 January. CEO then names an owner and start date'],
    ['2. Approve hiring a full-time CFO', 'The finance team reports to the CEO today', 'The salary is still to be proposed, and is not in the 2.7x', 'Board decides on 14 January. CEO then proposes pay and a hiring date'],
  ]
  await run(`insert({ kind: "block", block: "table", parent: insert({ kind: "slide" }), box: { x: 120, y: 240, w: 1680, h: 600 }, rows: ${JSON.stringify(rows)} })`)
  const files = await JSZip.loadAsync(await engine.pptx(held.deck))
  const slide = await files.file('ppt/slides/slide2.xml')?.async('text') ?? ''
  const shapeOf = (text: string) => slide.split('<p:sp>').find(part => part.includes(`<a:t>${text}`)) ?? ''
  const cell = shapeOf('Board decides on 14 January. CEO then proposes')
  assert.match(cell, /<a:bodyPr wrap="square"/)
  assert.match(cell, /<a:rPr [^>]*kern="100"/)
  const [wide, asked] = [cell, shapeOf('Who and when')].map(shape => Number(/<a:ext cx="(\d+)"/.exec(shape)?.[1])) as [number, number]
  assert.ok(Math.abs(wide / asked - 1.01) < 0.0001, 'a cell that wraps has 1% to spare')
})

test('a font the package does not carry becomes the house font, and is never downloaded', async () => {
  const { held, run } = openDeck()
  await run('update({ target: "s:4", text: "Lobster title" })')
  const named = JSON.parse(JSON.stringify(held.deck).replaceAll('"chars":"Lobster title","spans":[]', '"chars":"Lobster title","spans":[{"end":13,"font":"Lobster"}]').replace(/"fonts":\{[^}]*\}/, '"fonts":{"heading":"Playfair Display","body":"Inter"}')) as DeckFile
  assert.match(JSON.stringify(named), /"font":"Lobster"/)
  const slides = await JSZip.loadAsync(await engine.pptx(named))
  const xml = await slides.file('ppt/slides/slide1.xml')?.async('string')
  assert.match(xml ?? '', /Lobster title/)
  assert.deepEqual([...new Set([...(xml ?? '').matchAll(/latin typeface="([^"]+)"/g)].map(m => m[1]))], ['Calibri'])
  assert.ok((await engine.pdf(named)).byteLength > 1000)
  assert.doesNotMatch(JSON.stringify(engine.check(named)), /"Lobster"|Playfair|Inter/)
  assert.equal(reached, 0)
})

test('the shapes Legan draws itself fill their box and keep their PowerPoint name', async () => {
  const names = ['triangle', 'diamond', 'homePlate', 'chevron', 'roundRect', 'frame', 'pieWedge', 'star5', 'rightArrow', 'leftArrow', 'upArrow', 'downArrow']
  const { held, run } = openDeck()
  await run(`const s = insert({ kind: "slide" }); ${JSON.stringify(names)}.forEach((shape, i) => insert({ parent: s, kind: "shape", shape, fill: "accent1", box: { x: 100 + (i % 6) * 290, y: 200 + Math.floor(i / 6) * 330, w: 240, h: 240 } }))`)
  const xml = await (await JSZip.loadAsync(await engine.pptx(held.deck))).file('ppt/slides/slide2.xml')?.async('string')
  for (const name of names) assert.match(xml ?? '', new RegExp(`prst="${name}"`))
  const html = (await engine.paint(held.deck)).slides[1]?.html ?? ''
  const paths = [...html.matchAll(/path\(&quot;(M.+?)&quot;\)/g)].map(m => (m[1] ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [])
  assert.equal(paths.length, names.length)
  for (const [i, numbers] of paths.entries()) assert.ok(Math.max(...numbers) >= 239 && Math.max(...numbers) <= 241, `${names[i]} reaches ${Math.max(...numbers)}`)
})

async function exportIcons(icons: [string, number][]) {
  const { held, run } = openDeck()
  await run(`${JSON.stringify(icons)}.forEach(([icon, size], i) => insert({ parent: "s:3", kind: "icon", icon, box: { x: 80 + i * 180, y: 240, w: size, h: size } }))`)
  const zip = await JSZip.loadAsync(await engine.pptx(held.deck))
  const xml = await zip.file('ppt/slides/slide1.xml')?.async('string')
  assert.equal(xml?.match(/<p:pic>/g)?.length, icons.length)
  const media = zip.file(/^ppt\/media\/.*\.(png|svg)$/)
  return Promise.all(media.map(file => file.async('base64')))
}

test('PowerPoint shares repeated icons and clears the drawing surface between different icons', async () => {
  const star: [string, number] = ['star', 64]
  const arrow: [string, number] = ['arrow-right', 64]
  const small: [string, number] = ['star', 32]
  const together = await exportIcons([star, arrow, star, small])
  const separate = []
  for (const icon of [star, arrow, small]) separate.push(...await exportIcons([icon]))
  assert.equal(together.length, 6)
  assert.deepEqual(together.toSorted(), separate.toSorted())
})

type PaintedSlide = PaintedDeck['slides'][number]
const ENTITIES: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' }
const readable = (html: string) => Array.from(html.matchAll(/(?:^|>)([^<]*)/g), ([, words = '']) => words).join('').replace(/&(?:amp|lt|gt);/g, sign => ENTITIES[sign] ?? sign)
const chartIn = async (script: string) => {
  const { held, run } = openDeck()
  await run(script)
  const slide = (await engine.paint(held.deck)).slides[1] as PaintedSlide
  return { deck: held.deck, slide }
}

const BRIDGE = `insert({ kind: "block", block: "waterfall", parent: insert({ kind: "slide" }), box: { x: 120, y: 240, w: 1680, h: 640 }, title: "", subtitle: "Cash, $M", start: ["Dec", 0.1], steps: [["Sales", 0.2], ["Half year", 0.3], ["Rent", -0.4]], subtotals: ["Half year"], end: "Sep", source: "" })`

test('a person edits the start and the steps of a waterfall, and its totals follow', async () => {
  const { deck, slide } = await chartIn(BRIDGE)
  const chart = slide.charts[0]
  assert.ok(chart)
  assert.deepEqual([chart.categories, chart.series], [['Dec', 'Sales', 'Rent'], [{ name: 'Cash, $M', values: [0.1, 0.2, -0.4] }]])
  const edit = (values: (number | null)[]) => engine.edit(deck, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: [{ name: 'Cash, $M', values }] })
  const saved = await edit([0.7, 0.1, -0.5])
  assert.equal(saved.status, 'saved', JSON.stringify(saved))
  const next = (await engine.paint((saved as { deck: DeckFile }).deck)).slides[1] as PaintedSlide
  assert.deepEqual(next.charts[0]?.series[0]?.values, [0.7, 0.1, -0.5])
  for (const shown of ['0.7', '+0.1', '0.8', '−0.5', '0.3']) assert.ok(next.html.includes(`>${shown}<`), shown)
  assert.deepEqual(await edit([0.7, null, -0.5]), { status: 'refused', why: 'Every step in this chart needs a number.' })
})

test('only the title that runs over the subtitle is marked as too long', async () => {
  const { deck, slide } = await chartIn('const s = insert({ kind: "slide" }); insert({ parent: s, kind: "text", textStyle: "title", text: "Doanh thu", box: { x: 120, y: 80, w: 1680, h: 80 } }); insert({ parent: s, kind: "text", textStyle: "body", text: "Quý 1", box: { x: 120, y: 170, w: 1680, h: 60 } })')
  const marks = ({ texts }: PaintedSlide) => texts.map(text => text.over ?? false)
  assert.deepEqual(marks(slide), [false, false])
  const long = await engine.edit(deck, { kind: 'text', node: slide.texts[0]?.node ?? '', was: 'Doanh thu', text: 'Doanh thu vượt kế hoạch ở mọi vùng '.repeat(6) })
  assert.equal(long.status, 'saved')
  assert.deepEqual(marks((await engine.paint((long as { deck: DeckFile }).deck)).slides[1] as PaintedSlide), [true, false])
})

test('a growth label keeps its comma when it is the only label written with one', async () => {
  const { held, run } = openDeck()
  await run('insert({ kind: "block", block: "column", parent: insert({ kind: "slide" }), box: { x: 120, y: 240, w: 1400, h: 600 }, title: "", subtitle: "Biên lãi", rows: [["2026", 10], ["2027", 13.5]], focus: "", change: "Tăng", suffix: "%", source: "" })')
  const drawn = (await engine.paint(held.deck)).slides[1] as PaintedSlide
  const label = [...drawn.html.slice(0, drawn.html.search(/Tăng\s\+3\.5\spts/)).matchAll(/data-node="([^"]+)"/g)].at(-1)?.[1]
  const chart = drawn.charts[0]
  assert.ok(label && chart)
  await run(`update({ target: "${label}", text: "Tăng +3,5 pts" })`)
  const saved = await engine.edit(held.deck, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: [{ name: 'Biên lãi', values: [10, 14.2] }] })
  assert.equal(saved.status, 'saved', JSON.stringify(saved))
  const { html } = (await engine.paint((saved as { deck: DeckFile }).deck)).slides[1] as PaintedSlide
  assert.match(html, />Tăng\s\+4,2\spts</)
})

const slideOf = (layout: SourceSlide['layout'], fields: Partial<SourceSlide> = {}): SourceSlide => ({ id: layout, layout, title: `Tiêu đề ${layout}`, body: '', source: '', notes: '', ...fields })
const SIX: readonly SourceSlide[] = [
  slideOf('title', { title: 'Báo cáo Quý 1', body: 'Hội đồng quản trị\nTháng 4', notes: 'Chào mọi người' }),
  slideOf('section', { title: 'Kết quả', body: 'Phần một', source: 'Sổ cái' }),
  slideOf('action', { body: 'Doanh thu tăng\nDoanh thu tăng\n\nChi phí <giảm> & ổn định', source: 'Sổ bán hàng', notes: 'Nói chậm\n\nDừng ở đây' }),
  slideOf('twoColumn', { columns: [{ heading: 'Được', text: 'Nhanh hơn\nRẻ hơn' }, { heading: 'Mất', text: 'Phải học lại' }], source: 'Phỏng vấn' }),
  slideOf('chart', { body: 'Tháng 2 lỗ', source: 'Sổ quỹ', chart: { label: 'Lãi ròng', unit: 'tỷ đồng', series: [{ label: 'Tháng 1', value: 12.25 }, { label: 'Tháng 2', value: -3.5 }, { label: 'Tháng 3', value: 0 }] } }),
  slideOf('table', { source: 'Kho', table: { columns: ['Mặt hàng', 'Số lượng', ''], rows: [['Gạo', '1.200', ''], ['Gạo', '−35', 'trả lại'], ['', '', '']] } }),
]
const importedDeck = async (slides: readonly SourceSlide[]) => {
  const deck = await engine.fromSlides({ name: 'Báo cáo', slides })
  assert.ok(deck, 'the slides become a deck')
  const { slides: painted } = await engine.paint(deck)
  for (const { texts, title } of painted) assert.deepEqual(texts.filter(text => text.over), [], title)
  return { deck, outline: engine.outline(deck), painted }
}
const partsOf = async (deck: DeckFile, pattern: RegExp) => {
  const zip = await JSZip.loadAsync(await engine.pptx(deck))
  return Promise.all(zip.file(pattern).toSorted((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })).map(file => file.async('string')))
}
const wordsOf = (slide: SourceSlide) => [slide.title, ...slide.body.split('\n'), slide.source, ...(slide.columns ?? []).flatMap(({ heading, text }) => [heading, ...text.split('\n')]), ...(slide.table ? [slide.table.columns, ...slide.table.rows].flat() : []), ...(slide.chart ? [slide.chart.label, ...slide.chart.series.map(point => point.label)] : [])].filter(Boolean)

for (const slide of SIX) {
  test(`a ${slide.layout} slide keeps its words, source and notes on the screen and in PowerPoint`, async () => {
    const { deck, outline, painted } = await importedDeck([slide])
    assert.deepEqual([outline.length, outline[0]?.title, outline[0]?.notes], [1, slide.title, slide.notes])
    const [shown, xml] = [readable(painted[0]?.html ?? ''), readable((await partsOf(deck, /^ppt\/(slides\/slide|charts\/chart)\d+\.xml$/)).join(''))]
    for (const word of wordsOf(slide)) {
      assert.ok(shown.includes(word), `the slide shows ${word}`)
      assert.ok(xml.includes(word), `PowerPoint holds ${word}`)
    }
  })
}

test('a mixed deck keeps its order and its notes, reads the same twice and leaves its source alone', async () => {
  const source = structuredClone(SIX)
  const { deck, outline } = await importedDeck(source)
  assert.deepEqual(source, SIX)
  assert.deepEqual(outline.map(({ title, notes }) => [title, notes]), SIX.map(({ title, notes }) => [title, notes]))
  assert.deepEqual(await engine.fromSlides({ name: 'Báo cáo', slides: SIX }), deck)
  assert.deepEqual(engine.check(deck), deck)
  assert.deepEqual(await engine.drawnCharts(deck), [])
  const notes = (await partsOf(deck, /^ppt\/notesSlides\/notesSlide\d+\.xml$/)).map(readable).join('|')
  assert.match(notes, /Chào mọi người.*Nói chậm.*Dừng ở đây/s)
})

test('a chart keeps its label, unit and signed values, in PowerPoint too, and stays editable', async () => {
  const { deck, painted } = await importedDeck([SIX[4] as SourceSlide])
  const chart = painted[0]?.charts[0]
  assert.ok(chart)
  assert.deepEqual([chart.categories, chart.series], [['Tháng 1', 'Tháng 2', 'Tháng 3'], [{ name: 'Lãi ròng', values: [12.25, -3.5, 0] }]])
  assert.ok(readable(painted[0]?.html ?? '').includes('−3.50\u00a0tỷ đồng'))
  const zip = await JSZip.loadAsync(await engine.pptx(deck))
  const book = await zip.file('ppt/embeddings/chart1.xlsx')?.async('uint8array')
  const sheet = await (await JSZip.loadAsync(book ?? new Uint8Array())).file('xl/worksheets/sheet1.xml')?.async('string') ?? ''
  assert.deepEqual([...sheet.matchAll(/<c r="B[234]"><v>([^<]*)</g)].map(found => Number(found[1])), [12.25, -3.5, 0])
  const saved = await engine.edit(deck, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: [{ name: 'Lãi ròng', values: [12.25, -4, 1] }] })
  assert.equal(saved.status, 'saved', JSON.stringify(saved))
})

test('each kind of text of an imported deck can be edited', async () => {
  const { deck, painted } = await importedDeck(SIX)
  for (const was of ['Kết quả', 'Sổ bán hàng', 'Mất', 'Phải học lại', '1.200']) {
    const node = painted.flatMap(({ texts }) => texts).find(({ text }) => text === was)?.node
    assert.ok(node, was)
    const saved = await engine.edit(deck, { kind: 'text', node, was, text: `${was} mới` })
    assert.equal(saved.status, 'saved', JSON.stringify(saved))
    assert.ok(JSON.stringify((saved as { deck: DeckFile }).deck).includes(`${was} mới`))
  }
})

test('long text and tall tables go on over more slides, with nothing left out and before the next slide', async () => {
  const lines = Array.from({ length: 60 }, (_, at) => `Ý ${at + 1}: doanh thu của vùng này đã tăng đều trong cả năm và còn có thể tăng thêm`)
  const rows = Array.from({ length: 90 }, (_, at) => [`Hàng ${at + 1}`, String(at * -7), at % 9 ? 'đủ' : 'Cần đặt thêm vì kho sắp hết và nhà cung cấp giao chậm hơn hai tuần so với hợp đồng'])
  const paragraph = `${'Một đoạn văn dài không xuống dòng. '.repeat(120)}Hết.`
  const notes = 'Ghi chú dài. '.repeat(1_500)
  const { deck, outline } = await importedDeck([slideOf('action', { body: lines.join('\n'), source: 'Sổ' }), slideOf('table', { table: { columns: ['Tên', 'Số', 'Ghi chú'], rows } }), slideOf('twoColumn', { columns: [{ heading: 'Dài', text: paragraph }, { heading: 'Ngắn', text: 'Một dòng' }], notes }), slideOf('title', { title: 'Hết' })])
  const on = (title: string) => outline.filter(slide => slide.title === title)
  assert.deepEqual([...new Set(outline.map(({ title }) => title))], ['Tiêu đề action', 'Tiêu đề table', 'Tiêu đề twoColumn', 'Hết'])
  assert.deepEqual(on('Tiêu đề action').flatMap(({ texts }) => texts.slice(1, -1).join('\n').split('\n')), lines)
  assert.deepEqual(on('Tiêu đề table').flatMap(({ texts }) => texts.slice(4)), rows.flat())
  assert.equal(on('Tiêu đề twoColumn').flatMap(({ texts }) => texts.filter(text => text.startsWith('Một đoạn') || text.includes('dài không'))).join(' '), paragraph)
  assert.equal(on('Tiêu đề twoColumn').map(slide => slide.notes).join(''), notes)
  assert.ok(engine.check(deck))
})

test('blank slides stay blank, and an empty chart gets no points', async () => {
  const blank = (['title', 'section', 'action', 'twoColumn', 'chart', 'table'] as const).map(layout => slideOf(layout, { title: '', ...(layout === 'twoColumn' && { columns: [{ heading: '', text: '' }, { heading: '', text: '' }] }), ...(layout === 'chart' && { chart: { label: '', unit: '', series: [] } }), ...(layout === 'table' && { table: { columns: ['', ''], rows: [] } }) }))
  const { outline, painted } = await importedDeck([...blank, slideOf('chart', { chart: { label: 'Doanh thu', unit: 'tỷ', series: [] } })])
  assert.deepEqual(outline.slice(0, 6).map(({ texts }) => texts), blank.map(() => []))
  assert.deepEqual(outline[6]?.texts, ['Tiêu đề chart', 'Doanh thu', 'tỷ'])
  assert.deepEqual(painted.flatMap(({ charts }) => charts), [])
  for (const { texts } of painted) assert.ok(texts.some(({ title }) => title), 'the title can be typed into')
})

test('points without a name and points with the same name keep their values in order', async () => {
  const series = [['Quý 1', 1], ['', 2], ['', -3], ['Quý 1', 4]] as const
  const { painted } = await importedDeck([slideOf('chart', { chart: { label: 'Lãi', unit: '%', series: series.map(([label, value]) => ({ label, value })) } })])
  const charts = painted.flatMap(slide => slide.charts)
  assert.deepEqual(charts.flatMap(({ categories }) => categories.map(name => name.replaceAll('\u200b', ''))), series.map(([label]) => label))
  assert.deepEqual(charts.flatMap(chart => chart.series.flatMap(({ values }) => values)), series.map(([, value]) => value))
})

test('words a slide keeps but its layout does not show go on the slide after it', async () => {
  const { outline } = await importedDeck([slideOf('twoColumn', { body: 'Ý cũ', columns: [{ heading: 'A', text: 'Một' }, { heading: 'B', text: 'Hai' }] }), slideOf('title', { title: 'Hết' })])
  assert.deepEqual(outline.map(({ texts }) => texts), [['Tiêu đề twoColumn', 'A', 'Một', 'B', 'Hai'], ['Tiêu đề twoColumn', 'Ý cũ'], ['Hết']])
})

test('a deck with a very long name still opens, with its slides whole', async () => {
  const deck = await engine.fromSlides({ name: 'Báo cáo thẩm định\n'.repeat(40), slides: SIX })
  assert.ok(deck)
  assert.equal(engine.outline(deck).length, SIX.length)
})

const many = (count: number) => Array.from({ length: count }, (_, at) => slideOf('action', { title: `Trang ${at + 1}` }))

test('a deck of 50 slides opens and can be edited, and one that needs more gives no deck', async () => {
  const { deck, painted } = await importedDeck(many(50))
  const last = painted.at(-1)?.texts[0]
  assert.equal(last?.text, 'Trang 50')
  assert.equal((await engine.edit(deck, { kind: 'text', node: last.node, was: last.text, text: 'Hết' })).status, 'saved')
  assert.equal(await engine.fromSlides({ name: 'Báo cáo', slides: many(51) }), null)
  const paged = many(30).map(slide => ({ ...slide, body: Array.from({ length: 30 }, (_, at) => `Ý ${at + 1}`).join('\n') }))
  assert.ok((await importedDeck(paged.slice(0, 2))).outline.length > 3)
  assert.equal(await engine.fromSlides({ name: 'Báo cáo', slides: paged }), null)
})

test('a deck with more parts than a design can hold gives no deck', async () => {
  const full = Array.from({ length: 45 }, () => slideOf('table', { table: { columns: Array<string>(16).fill('A'), rows: Array.from({ length: 8 }, () => Array<string>(16).fill('1')) } }))
  assert.equal((await importedDeck(full.slice(0, 2))).outline.length, 2)
  assert.equal(await engine.fromSlides({ name: 'Báo cáo', slides: full }), null)
})

test('a title, a heading or a chart label that is far too long is refused before it is measured', async () => {
  const words = 'Doanh thu vượt kế hoạch '.repeat(12_000)
  const began = performance.now()
  for (const slide of [
    slideOf('action', { title: words }),
    slideOf('title', { title: words }),
    slideOf('twoColumn', { columns: [{ heading: words, text: '' }, { heading: 'Sau', text: '' }] }),
    slideOf('chart', { chart: { label: words, unit: '', series: [] } }),
  ]) assert.equal(await engine.fromSlides({ name: 'Dài', slides: [slide] }), null)
  assert.ok(performance.now() - began < 5_000)
})

test('slides that cannot be kept whole give no deck', async () => {
  const wide = Array.from({ length: 50 }, (_, at) => `Cột ${at}`)
  const refused = [
    [],
    [SIX[0] as SourceSlide, slideOf('table', { table: { columns: wide, rows: [wide] } })],
    [slideOf('table', { table: { columns: ['Một ô'], rows: [['rất dài '.repeat(900)]] } })],
    [slideOf('chart', { chart: { label: '', unit: '', series: [{ label: 'Quá lớn', value: 1e16 }] } })],
    [slideOf('action', { title: 'Tiêu đề quá dài '.repeat(400) })],
  ]
  for (const slides of refused) assert.equal(await engine.fromSlides({ name: 'Báo cáo', slides }), null)
})

test('what is not a deck is refused', () => {
  const deck = engine.start('x')
  for (const bad of [null, {}, { format: 'other', fold: deck.fold }, { format: 'airdesign-1', fold: { nodes: 'x' } }]) assert.equal(engine.check(bad), null)
  assert.ok(engine.check(deck))
})

test('the package carries its licences and none of the marks its notice excludes', () => {
  for (const file of ['LICENSE', 'NOTICE', 'licences/packages/fonts/licenses/HarfBuzz.txt', 'fonts/Geist-OFL.txt', 'THIRD-PARTY-NOTICES']) assert.ok(existsSync(join(PACKAGE, file)), file)
  assert.match(readFileSync(join(PACKAGE, 'LICENSE'), 'utf8'), /MIT License/)
  const notices = readFileSync(join(PACKAGE, 'THIRD-PARTY-NOTICES'), 'utf8')
  for (const name of ['react', 'react-dom', 'quickjs-emscripten-core', '@jitl/quickjs-wasmfile-release-sync', 'harfbuzzjs', 'pdfjs-dist']) assert.match(notices, new RegExp(`^${name} \\d`, 'm'), name)
  const files = readdirSync(PACKAGE, { recursive: true, encoding: 'utf8' })
  assert.deepEqual(files.filter(file => /logo-set|LiberationSans|\.test\.|sharp/.test(file)), [])
  for (const pack of ['aws', 'azure', 'gcp', 'k8s', 'tech']) {
    const chunk = files.find(file => new RegExp(`^dist/server/${pack}-\\w+\\.js$`).test(file))
    assert.ok(chunk === undefined || readFileSync(join(PACKAGE, chunk)).byteLength < 600, `${pack} icons are in the package`)
  }
})

test('the studio guides say how many figures fit in a deck', () => {
  const folder = join(PACKAGE, 'files')
  const guides = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('SKILL.md'))
  assert.ok(guides.includes('procedures/studio/SKILL.md'))
  for (const file of guides) {
    const guide = readFileSync(join(folder, file), 'utf8')
    if (/\bstudio\b/i.test(guide)) assert.ok(guide.includes('Use at most one 3D figure with studio light in each deck, also where this guide asks for more. A second one makes the deck too large to save. Show the others as plans.'), file)
  }
})

const SIGNS = ['- 35', '+ 35', '* 35', '-35', '−35', '-12,5', '1. Quý', '12. Quý', '# Quý', '> Quý', '**Quý**', '*Quý*', '`Quý`', '[a](b)', '~~cũ~~', '++x++', 'a\\*b', '\\- 5', '<b>x</b>', 'a_b_c', '--', '- [ ] x', '![a](b)', '(5)', '$5', '-  35', '1. Gạo', '12. Tháng', '* Huế', '+ 7', '**Quan trọng**', 'Giá **mới**', '*ghi chú*', '[Nguồn](https://example.com)', '++mới++', 'a \\* b', '## Mục nhỏ', '> 5%', '_tên_', '__tên__', '2 * 3 * 4', '---']
const chartWith = (label: string, unit: string, point: string) => slideOf('chart', { title: '', chart: { label, unit, series: [{ label: point, value: 4 }, { label: 'B', value: 7 }] } })
const PLACES: Readonly<Record<string, (words: string) => SourceSlide>> = {
  'a cell': words => slideOf('table', { title: '', table: { columns: ['Mục', 'Giá'], rows: [[words, words], ['B', words]] } }),
  'a column name': words => slideOf('table', { title: '', table: { columns: ['Mục', words], rows: [['B', '7']] } }),
  'a chart label': words => chartWith(words, '', 'A'),
  'a point': words => chartWith('Lãi', '', words),
  'a unit': words => chartWith('Lãi', words, 'A'),
  'the label of an empty chart': words => slideOf('chart', { title: '', chart: { label: words, unit: words, series: [] } }),
  'a title': words => slideOf('action', { title: words }),
  'a body': words => slideOf('action', { title: '', body: `${words}\n${words}` }),
  'a column': words => slideOf('twoColumn', { title: '', columns: [{ heading: words, text: words }, { heading: 'B', text: words }] }),
  'a source': words => slideOf('action', { title: '', source: words }),
}
const plainSpaces = (text: string) => text.replaceAll('\u00a0', ' ')
const unquoted = (xml: string) => xml.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
const times = (text: string, words: string) => text.split(words).length - 1

for (const [place, slide] of Object.entries(PLACES)) {
  test(`${place} of a deck made from slide data keeps every character on the screen, in the outline and in PowerPoint`, async () => {
    const deck = await engine.fromSlides({ name: 'x', slides: SIGNS.map(words => slide(words)) })
    assert.ok(deck)
    const [painted, outline] = [(await engine.paint(deck)).slides, engine.outline(deck)]
    const files = await partsOf(deck, /^ppt\/slides\/slide\d+\.xml$/)
    const charts = await partsOf(deck, /^ppt\/charts\/chart\d+\.xml$/)
    for (const [at, words] of SIGNS.entries()) {
      const most = Math.max(1, times(JSON.stringify(Object.values(slide('\u0001')).filter(each => each !== 'chart')), '\\u0001'))
      const shown = plainSpaces((painted[at]?.html ?? '').split('data-line').map(readable).join('|'))
      const read = plainSpaces([outline[at]?.title, ...(outline[at]?.texts ?? [])].join('|'))
      const file = plainSpaces(place === 'a unit' ? unquoted(charts[at] ?? '') : readable((files[at] ?? '').replaceAll('</a:t>', '|') + (place === 'a point' ? (charts[at] ?? '') : '')))
      const least = place === 'a unit' ? 2 : most
      for (const [where, text] of [['screen', shown], ['outline', read]] as const) assert.ok(times(text, words) >= least, `${words} on the ${where}: ${text}`)
      assert.ok(file.includes(words), `${words} in PowerPoint: ${file}`)
      if (/^[-+*] |^\d+\. /.test(words) && place !== 'a body' && place !== 'a column') assert.ok(!shown.includes('•'), shown)
    }
    if (place === 'a point' || place === 'a unit' || place === 'a chart label') assert.equal(charts.length, SIGNS.length, 'every chart stays a chart in PowerPoint')
  })
}

const UNITS = ['**Quan trọng**', '[Nguồn](https://example.com)', '++mới++', 'Giá **mới**', '- Gạo\n- Muối', '- a', '~~x~~', 'a \\* b', '. a', ') a', '- 5', '%', 'tỷ đồng']
const labelsIn = (slide: PaintedSlide | undefined) => (slide?.html ?? '').split('data-line').map(line => plainSpaces(readable(line.slice(line.indexOf('>') + 1))).trim())
const labelled = (value: string, unit: string) => `|${value}${unit === '%' ? '' : ' '}${unit.replaceAll('\n', '|')}|`
const inLines = (texts: readonly string[]) => `|${texts.join('|').replaceAll('\n', '|')}|`

test('the value label of a chart made from slide data is its number and its unit, before and after an edit', async () => {
  for (const unit of UNITS) {
    const deck = await engine.fromSlides({ name: 'x', slides: [slideOf('chart', { title: '', chart: { label: '', unit, series: [{ label: '', value: 0 }] } }), slideOf('chart', { title: '', chart: { label: 'Lãi', unit, series: [{ label: 'A', value: -731 }, { label: 'B', value: 12.5 }] } })] })
    assert.ok(deck, unit)
    const [first, second] = (await engine.paint(deck)).slides
    assert.ok(inLines(labelsIn(first)).includes(labelled('0', unit)), inLines(labelsIn(first)))
    const texts = inLines(engine.outline(deck).flatMap(slide => slide.texts.map(plainSpaces)))
    for (const value of ['−731.0', '12.5']) for (const [where, words] of [['screen', inLines(labelsIn(second))], ['outline', texts]] as const) assert.ok(words.includes(labelled(value, unit)), `${where}: ${words}`)
    const [drawn, charts] = [await partsOf(deck, /^ppt\/slides\/slide\d+\.xml$/), await partsOf(deck, /^ppt\/charts\/chart\d+\.xml$/)]
    const formats = charts.flatMap(chart => [...unquoted(chart).matchAll(/formatCode="(.*?)" sourceLinked/gs)].map(([, format]) => plainSpaces(format ?? '')))
    const file = `${inLines(drawn.map(xml => plainSpaces(readable(xml.replaceAll('</a:t>', '|')))))}${formats.join('|')}`
    assert.ok(file.includes(labelled('', unit).slice(1, -1).split('|')[0]!), file)
    assert.doesNotMatch(file, /[\d"]\\ /)

    const chart = second?.charts[0]
    assert.ok(chart)
    const saved = await engine.edit(deck, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: chart.series.map(series => ({ ...series, values: [4, 12.5] })) })
    assert.ok(saved.status === 'saved', JSON.stringify(saved))
    assert.ok(inLines(labelsIn((await engine.paint(saved.deck)).slides[1])).includes(labelled('4.0', unit)), unit)
  }
})

test('the numbers and words of a chart can be edited and keep their characters', async () => {
  const { deck, painted } = await importedDeck([chartWith('**Lãi**', '~~đ~~', '- 35')])
  const [chart, label] = [painted[0]?.charts[0], painted[0]?.texts.find(({ text }) => text === '- 35')]
  assert.ok(chart && label)
  assert.deepEqual([chart.categories, chart.series[0]?.name], [['- 35', 'B'], '**Lãi**'])
  const saved = await engine.edit(deck, { kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series, series: [{ name: '**Lãi**', values: [5, 7] }] })
  assert.equal(saved.status, 'saved', JSON.stringify(saved))
  const renamed = await engine.edit((saved as { deck: DeckFile }).deck, { kind: 'text', node: label.node, was: '- 35', text: '1. *Quý*' })
  assert.equal(renamed.status, 'saved', JSON.stringify(renamed))
  const next = (await engine.paint((renamed as { deck: DeckFile }).deck)).slides[0]
  assert.deepEqual([next?.charts[0]?.categories, next?.charts[0]?.series], [['1. *Quý*', 'B'], [{ name: '**Lãi**', values: [5, 7] }]])
  assert.ok(next?.texts.some(({ text }) => text === '1. *Quý*') && next.texts.some(({ text }) => text === '**Lãi**'))
})

const NUMBERS = ['- 35', '+ 5', '* 5', '1. 5', '- 35 %', '+ 7,5', '- $4', '−35']
const chartOf = (words: readonly string[]) => `insert({ kind: "block", block: "column", parent: insert({ kind: "slide" }), box: { x: 120, y: 200, w: 1600, h: 600 }, title: "", subtitle: "Lãi", rows: ${JSON.stringify(words.map((name, at) => [name, at + 1]))}, focus: "", source: "" })`

test('a signed number that the agent writes in a table or a chart stays as written, and its bold and lists still work', async () => {
  const { held, run } = openDeck()
  const table = [['Tên', '- 1'], ...NUMBERS.map(words => [words, words]), ['**Đậm**', '- Một\n- Hai']]
  await run(`const p = insert({ kind: "slide" }); insert({ kind: "block", block: "table", parent: p, box: { x: 120, y: 160, w: 1600, h: 800 }, title: "", rows: ${JSON.stringify(table)}, focus: "", source: "" }); ${chartOf(NUMBERS)}; ${chartOf(NUMBERS.filter(words => !words.endsWith('%')))}`)
  const [, drawn, chart] = (await engine.paint(held.deck)).slides
  assert.deepEqual([...new Set(engine.outline(held.deck)[1]?.texts.map(plainSpaces))], ['Tên', '- 1', ...NUMBERS, 'Đậm', 'Một\nHai'])
  assert.match(drawn?.html ?? '', /font-weight:700[^>]*>Đậm</)
  assert.deepEqual([(drawn?.html ?? '').split('•').length - 1, chart?.charts[0]?.categories, chart?.html.includes('•')], [2, NUMBERS, false])
  assert.equal((await partsOf(held.deck, /^ppt\/charts\/chart\d+\.xml$/)).length, 1)
})
