import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { createDeckEngine, type DeckFile } from 'legan-deck-engine'
import { LOOK } from './look.ts'

type Row = [string, number, number]
type Box = { x: number; y: number; w: number; h: number }
type Node = { id: string; box?: Box; layout?: { y?: { max: number } }; name?: string; origin?: { block: string }; plot?: { x: number }; text?: { chars: string; padding?: { l: number; r: number } } }
const engine = createDeckEngine({ look: LOOK })
const nodes = (deck: DeckFile) => Object.values((deck.fold as { nodes: Record<string, Node> }).nodes)

async function stored(rows: Row[], width: number, edits: [string, object][] = [], suffix = '') {
  let deck = engine.start('Sales')
  const session = engine.session({ id: 'sales', deck, onChange: async next => { deck = next } })
  const call = async (name: string, args: object) => {
    const response = await session.fetch(new Request('https://deck.invalid/tools', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    }))
    const text = await response.text()
    assert.doesNotMatch(text, /"isError":true/)
    return text
  }
  const id = /deck\\":\s*\\"([\w-]+)/.exec(await call('airdesign_get_app_state', {}))?.[1]
  assert.ok(id)
  const chart = {
    kind: 'block', block: 'target-against-actual', box: { x: 120, y: 80, w: width, h: 900 },
    title: 'Sales against plan', subtitle: 'Regional sales', source: '', target: 'Plan', focus: 'South', order: 'given', rows, suffix,
  }
  await call('airdesign_execute', { deck: id, script: `const slide = insert({ kind: "slide" }); insert({ parent: slide, ...${JSON.stringify(chart)} })` })
  for (const [name, changes] of edits) {
    const target = nodes(deck).find(each => each.name === name)?.id
    assert.ok(target, name)
    const reply = await call('airdesign_execute', { deck: id, script: `update(${JSON.stringify({ target, ...changes })})` })
    assert.doesNotMatch(reply, /ok\\":false/)
  }
  return structuredClone(deck)
}

async function drawing(saved: DeckFile) {
  const deck = engine.check(saved)
  assert.ok(deck)
  const painted = await engine.paint(deck)
  const html = painted.slides[1]?.html
  assert.ok(html)
  const bytes = await engine.pptx(deck)
  const zip = await JSZip.loadAsync(bytes)
  const xml = await zip.file('ppt/slides/slide2.xml')?.async('string')
  assert.ok(xml)
  const scale = 12_192_000 / painted.width
  const drawn = (name: string): Box => {
    const node = nodes(deck).find(each => each.name === name)
    assert.ok(node, name)
    const style = html.split(`data-node="${node.id}"`)[1]?.split('>')[0]
    assert.ok(style, name)
    const px = (key: string) => {
      const value = new RegExp(`${key}:([-0-9.]+)`).exec(style)?.[1]
      assert.ok(value, style)
      return Number(value)
    }
    const pad = node.text?.padding
    return { x: px('left') + (pad?.l ?? 0), y: px('top'), w: px('width') - (pad?.l ?? 0) - (pad?.r ?? 0), h: px('height') }
  }
  const shapeOf = (name: string) => xml.split('<p:sp>').map(part => part.split('</p:sp>')[0]).find(part => part?.includes(`name="${name}"`))
  const exported = (name: string): Box => {
    const shape = shapeOf(name)
    assert.ok(shape, name)
    const frame = /<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(shape)
    assert.ok(frame, name)
    const left = Number(/lIns="(\d+)"/.exec(shape)?.[1] ?? 0)
    const right = Number(/rIns="(\d+)"/.exec(shape)?.[1] ?? 0)
    return { x: (Number(frame[1]) + left) / scale, y: Number(frame[2]) / scale, w: (Number(frame[3]) - left - right) / scale, h: Number(frame[4]) / scale }
  }
  return { html, xml, drawn, exported, bytes, shapeOf }
}

const end = (box: Box) => box.x + box.w
const middle = (box: Box) => box.y + box.h / 2
const gap = 8

test('a saved chart puts both highlighted and grey actuals inside crowded bars on the slide and in PowerPoint', async () => {
  const saved = await stored([['South', 97, 100], ['North', 89, 90], ['West', 80, 80]], 1680)
  assert.equal(nodes(saved).find(node => node.name === 'Value: South')?.plot?.x, 100)
  const { drawn, exported, shapeOf } = await drawing(saved)
  assert.match(shapeOf('Value: South') ?? '', /<a:srgbClr val="FFFFFF"/)
  assert.match(shapeOf('Value: North') ?? '', /<a:srgbClr val="2F2F31"/)
  for (const box of [drawn, exported]) {
    for (const row of ['South', 'North']) {
      const bar = box(`Bar: ${row}`)
      const value = box(`Value: ${row}`)
      const mark = box(`Target: ${row}`)
      const plan = box(row === 'South' ? 'Series: Plan' : 'Target value: North')
      assert.ok(plan.y + plan.h <= mark.y && plan.y + plan.h <= value.y)
      assert.ok(Math.abs(middle(bar) - middle(value)) < 0.1)
      assert.ok(value.x >= bar.x && Math.abs(end(bar) - end(value) - gap) < 0.1, JSON.stringify({ row, bar, value }))
      assert.ok(end(value) + gap <= mark.x + mark.w / 2 + 0.1)
    }
    assert.ok(Math.abs(box('Value: West').x - end(box('Bar: West')) - gap) < 0.1)
  }
})

test('short and zero actuals stay separate from the row name and the nearby plan at minimum width', async () => {
  const { drawn, exported } = await drawing(await stored([['South', 3, 5], ['North', 0, 1], ['West', 99, 100], ['East', 116, 90]], 640))
  for (const box of [drawn, exported]) {
    for (const row of ['South', 'North', 'West', 'East']) {
      const label = box(`Name: ${row}`)
      const value = box(`Value: ${row}`)
      const mark = box(`Target: ${row}`)
      assert.ok(Math.abs(middle(value) - middle(mark)) < 0.1)
      assert.ok(end(label) + gap <= value.x + 0.1 || end(value) + gap <= label.x + 0.1)
      assert.ok(end(value) + gap <= mark.x + 0.1 || end(mark) + gap <= value.x + 0.1, JSON.stringify({ row, value, mark }))
    }
    assert.ok(end(box('Value: West')) < end(box('Bar: West')))
  }
})

const apart = (a: Box, b: Box) => end(a) <= b.x + 0.1 || end(b) <= a.x + 0.1 || a.y + a.h <= b.y + 0.1 || b.y + b.h <= a.y + 0.1

test('actuals that do not fit in their bars stand after the plan mark, whether the row name is short or long', async () => {
  const rows: Row[] = [['South', 3, 5], ['Miền Trung và Tây Nguyên', 2, 4], ['Nam', 0, 1], ['Miền núi phía Bắc', 4, 6], ['Huế', 5, 7], ['Đồng bằng sông Hồng', 99, 100]]
  const { drawn, exported } = await drawing(await stored(rows, 900))
  for (const box of [drawn, exported]) {
    for (const [row] of rows) {
      const [value, mark] = [box(`Value: ${row}`), box(`Target: ${row}`)]
      const fits = ['Huế', 'Đồng bằng sông Hồng'].includes(row)
      const found = JSON.stringify({ row, value, mark })
      if (fits) assert.ok(Math.abs(end(value) + gap - end(box(`Bar: ${row}`))) < 0.1, found)
      else assert.ok(value.x >= end(mark) + gap, found)
      assert.ok(apart(value, box(`Name: ${row}`)) && apart(value, box('Series: Plan')), found)
    }
    const spare = (row: string) => box(`Bar: ${row}`).w - box(`Value: ${row}`).w - 2 * gap
    assert.ok(spare('Miền núi phía Bắc') < 0 && spare('Miền núi phía Bắc') > -8, String(spare('Miền núi phía Bắc')))
    assert.ok(spare('Huế') >= 0 && spare('Huế') < 8, String(spare('Huế')))
  }
})

test('an actual just under the word for the plan stays clear of it', async () => {
  const rows: Row[] = [['South', 3, 5], ['Nam', 0, 1], ['Miền Trung và Tây Nguyên', 95, 96], ['Bắc', 99, 100]]
  for (const width of [640, 900, 1680]) {
    const { drawn, exported } = await drawing(await stored(rows, width))
    for (const box of [drawn, exported]) {
      for (const [row] of rows) {
        const [value, plan] = [box(`Value: ${row}`), box('Series: Plan')]
        assert.ok(apart(value, plan) && apart(value, box(`Target: ${row}`)) && end(value) <= width + 0.1, JSON.stringify({ width, row, value, plan }))
      }
    }
  }
})

test('beside the largest plan, actuals with a unit keep clear of the mark and the name and say the same on the slide, in the outline and in PowerPoint', async () => {
  const rows = Array.from({ length: 12 }, (_, at): Row => [['South', 'Miền Trung và Tây Nguyên', 'Nam'][at] ?? `N${at + 1}`, at, at + 1])
  rows[11] = ['Huế', 287.5, 288]
  const saved = await stored(rows, 640, [], ' tỷ đồng')
  const { drawn, exported, html, shapeOf } = await drawing(saved)
  const outline = JSON.stringify(engine.outline(saved))
  for (const [row, actual] of rows) {
    const said = `${actual.toFixed(1)} tỷ đồng`
    assert.equal(nodes(saved).find(node => node.name === `Value: ${row}`)?.text?.chars.replaceAll('\u00a0', ' '), said)
    for (const text of [html, outline, shapeOf(`Value: ${row}`) ?? '']) assert.ok(text.replaceAll('\u00a0', ' ').includes(said), said)
    for (const box of [drawn, exported]) {
      const [value, mark] = [box(`Value: ${row}`), box(`Target: ${row}`)]
      const found = JSON.stringify({ row, value, mark })
      assert.ok(value.x >= mark.x + mark.w / 2 + gap - 0.1 && end(value) <= 640.1, found)
      assert.ok(rows.every(([name]) => apart(value, box(`Name: ${name}`))), found)
    }
  }
  await assert.rejects(stored([['South', -3, 5], ['Nam', 1, 2]], 640))
})

test('in a chart with many rows, actuals after the plan marks stay inside the chart and clear of every name', async () => {
  const rows = Array.from({ length: 22 }, (_, at): Row => [at === 0 ? 'South' : at % 3 ? `N${at}` : `Miền Bắc ${at}`, 9_997 - at, 10_000 + at])
  const { drawn, exported } = await drawing(await stored(rows, 900))
  for (const box of [drawn, exported]) {
    for (const [row] of rows) {
      const [value, mark] = [box(`Value: ${row}`), box(`Target: ${row}`)]
      const found = JSON.stringify({ row, value, mark })
      assert.ok(value.x >= mark.x + mark.w / 2 + gap - 0.1 && end(value) <= 900.1, found)
      assert.ok(rows.every(([name]) => apart(value, box(`Name: ${name}`))), found)
    }
  }
})

test('an uncrowded chart draws and exports exactly like its original saved shapes', async () => {
  const saved = await stored([['South', 42, 96], ['North', 116, 90], ['West', 80, 80], ['East', 22, 75]], 1680)
  const shapes = structuredClone(saved)
  const chart = nodes(shapes).find(node => node.origin?.block.endsWith('target-against-actual'))
  assert.ok(chart)
  delete chart.origin
  const before = await drawing(shapes)
  const after = await drawing(saved)
  assert.equal(after.html, before.html)
  assert.equal(after.xml, before.xml)
  for (const box of [after.drawn, after.exported]) {
    for (const row of ['South', 'North', 'West', 'East']) {
      assert.ok(Math.abs(box(`Value: ${row}`).x - end(box(`Bar: ${row}`)) - gap) < 0.1)
    }
  }
})

test('long actuals clear a shared plan line in every row at minimum width', async () => {
  const rows = Array.from({ length: 25 }, (_, index): Row => [index === 0 ? 'South' : `Area ${index}`, 12000000 - index, 12000001])
  const { drawn, exported } = await drawing(await stored(rows, 640))
  for (const box of [drawn, exported]) {
    const line = box('Target line')
    for (const [row] of rows) {
      const value = box(`Value: ${row}`)
      const bar = box(`Bar: ${row}`)
      assert.ok(Math.abs(middle(value) - middle(bar)) < 0.1)
      assert.ok(bar.h < value.h)
      assert.ok(value.x >= line.x + line.w / 2 + gap - 0.1 && end(value) <= 640.1)
    }
  }
})

test('opening and exporting a crowded chart twice leaves the saved deck and both drawings unchanged', async () => {
  const saved = await stored([['South', 97, 100], ['North', 89, 90]], 1680)
  const original = structuredClone(saved)
  const first = await drawing(saved)
  const second = await drawing(saved)
  assert.deepEqual(saved, original)
  assert.equal(first.html, second.html)
  assert.ok(Buffer.from(first.bytes).equals(second.bytes))
})

test('a retyped actual keeps the edited layout', async () => {
  const saved = await stored([['South', 97, 100], ['North', 89, 90]], 1680, [['Value: South', { text: '61' }]])
  assert.equal(nodes(saved).find(node => node.name === 'Value: South')?.text?.chars, '61')
  const { drawn, exported } = await drawing(saved)
  for (const box of [drawn, exported]) {
    assert.ok(box('Value: South').x > end(box('Target: South')))
  }
})

test('a moved number, resized bar or moved plan keeps the edited layout', async () => {
  const edits = [['Value: South', 'x', 54], ['Bar: South', 'w', 70], ['Target: South', 'x', 86]] as const
  for (const [name, field, coordinate] of edits) {
    const saved = await stored([['South', 97, 100], ['North', 89, 90]], 1680, [[name, { box: { [field]: coordinate } }]])
    assert.equal(nodes(saved).find(node => node.name === name)?.box?.[field], coordinate, name)
    const { drawn, exported } = await drawing(saved)
    for (const box of [drawn, exported]) {
      assert.ok(box('Value: South').x > end(box('Bar: South')), name)
    }
  }
})

for (const shortfall of [0, 1]) {
  test(shortfall ? 'an actual stays outside a bar one pixel shorter than the text' : 'an actual fits inside a bar exactly as high as the text', async () => {
    const saved = await stored([['South', 97, 100], ['North', 116, 90]], 1680)
    const sample = await drawing(saved)
    const band = nodes(saved).find(node => node.name === 'Plot')?.layout?.y
    assert.ok(band)
    band.max = sample.drawn('Value: South').h - shortfall
    const { drawn, exported } = await drawing(saved)
    for (const box of [drawn, exported]) {
      const bar = box('Bar: South')
      const value = box('Value: South')
      assert.ok(Math.abs(value.h - bar.h - shortfall) < 0.001, JSON.stringify({ bar, value }))
      if (shortfall) assert.ok(value.x >= end(box('Target: South')) + gap - 0.1)
      else assert.ok(Math.abs(end(value) + gap - end(bar)) < 0.1)
    }
  })
}
