import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import JSZip from 'jszip'
import { createDeckEngine, type DeckFile } from 'legan-deck-engine'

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
