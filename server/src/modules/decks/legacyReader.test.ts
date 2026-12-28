import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDeckEngine, type SourceSlide } from 'legan-deck-engine'
import { createEngine, DeckEngineError, type EngineLimits } from './engine.ts'
import { mayFit, OLD_MOST, readLegacy } from './legacyReader.ts'
import { LOOK } from './look.ts'
import { MAX_DECK_BYTES } from './wire.ts'

const engine = createDeckEngine({ look: LOOK })
const blank = { title: '', body: '', notes: '', source: '' }
const slides: SourceSlide[] = [
  { ...blank, id: '1', layout: 'title', title: 'Kế hoạch', body: 'Tháng 7' },
  { ...blank, id: '2', layout: 'action', title: 'Mở cửa', body: 'Dòng một\nDòng hai', source: 'Sổ tay', notes: 'Ghi chú' },
  { ...blank, id: '3', layout: 'section', title: 'Phần hai', body: 'Nội dung' },
  { ...blank, id: '4', layout: 'twoColumn', title: 'So sánh', columns: [{ heading: 'Trước', text: 'Giữ' }, { heading: 'Sau', text: 'Bỏ' }] },
  { ...blank, id: '5', layout: 'chart', title: 'Lãi', chart: { label: 'Lãi', unit: 'đ', series: [{ label: 'A', value: -1.5 }, { label: 'B', value: 3 }] } },
  { ...blank, id: '6', layout: 'table', title: 'Giá', table: { columns: ['Mục', 'Giá'], rows: [['Bánh', '12']] } },
  { ...blank, id: '7', layout: 'chart', chart: { label: '', unit: '', series: [] } },
]
const input = { name: 'Kế hoạch', slides }

function confined(limits: Partial<EngineLimits> = {}) {
  const logs: Record<string, unknown>[] = []
  const write = (event: string, fields?: object) => void logs.push({ event, ...fields })
  return { logs, engine: createEngine({ working: 2, awake: 1, memoryMb: 700, togetherMb: 1_400, ...limits }, { info: write, warn: write }) }
}

test('old slides become the same checked design in the confined engine as in the package, in order and with every word', async () => {
  const original = structuredClone(input)
  const { engine: apart } = confined()
  try {
    const design = await apart.fromSlides('a', input)
    assert.ok(design)
    assert.deepEqual(design, await readLegacy(engine, input))
    assert.deepEqual(input, original)
    const outline = await apart.outline('a', design)
    assert.deepEqual(outline.map(({ title, notes }) => [title, notes]), slides.map(({ title, notes }) => [title, notes]))
      const said = JSON.stringify(outline)
    for (const words of ['Tháng 7', 'Dòng hai', 'Sổ tay', 'Trước', 'Bỏ', 'Bánh', '12']) assert.ok(said.includes(words), words)
    assert.equal((await apart.paint('a', design)).slides.length, slides.length)
  } finally {
    apart.end()
  }
})

test('slides that cannot be kept whole give no design', async () => {
  const { engine: apart } = confined()
  const many = Array.from({ length: 51 }, (_, at): SourceSlide => ({ ...blank, id: `${at}`, layout: 'action', title: `Trang ${at}` }))
  try {
    assert.equal(await apart.fromSlides('a', { name: 'Many', slides: many }), null)
    assert.ok(await apart.fromSlides('a', { name: 'Fewer', slides: many.slice(0, 2) }))
  } finally {
    apart.end()
  }
})

test('a converted design follows the size rule of every deck', async () => {
  const design = engine.start('Size')
  const size = Buffer.byteLength(JSON.stringify(design))
  const padded = (bytes: number) => ({ ...design, extra: 'x'.repeat(bytes - size - Buffer.byteLength(',"extra":""')) })
  for (const [bytes, kept] of [[MAX_DECK_BYTES, true], [MAX_DECK_BYTES + 1, false]] as const) {
    const made = padded(bytes)
    assert.equal(Buffer.byteLength(JSON.stringify(made)), bytes)
    assert.equal(await readLegacy({ fromSlides: async () => design, check: () => made }, input), kept ? made : null)
  }
})

const page = (text: string, id = 'a'): SourceSlide => ({ ...blank, id, layout: 'action', body: text })
const rows = (count: number): SourceSlide => ({ ...blank, id: 'a', layout: 'table', table: { columns: ['Mục'], rows: Array.from({ length: count }, () => ['1']) } })
const fits = (...of: SourceSlide[]) => mayFit({ name: '', slides: of })
const said = (length: number): SourceSlide => ({ ...page(''), notes: 'x'.repeat(length) })

test('slides are measured before they are converted', () => {
  const full = 'x'.repeat(OLD_MOST.slideText - 'aaction'.length)
  const whole = OLD_MOST.text / OLD_MOST.slideText
  assert.deepEqual([fits(page(full)), fits(page(`${full}x`))], [true, false])
  assert.deepEqual([fits(rows(OLD_MOST.rows)), fits(rows(OLD_MOST.rows + 1)), fits(rows(OLD_MOST.rows), rows(1))], [true, false, false])
  assert.deepEqual([fits(...Array(whole).fill(page(full))), fits(...Array(whole).fill(page(full)), page('x'))], [true, false])
  assert.deepEqual([fits(said(OLD_MOST.notes)), fits(said(OLD_MOST.notes), said(1))], [true, false])
  assert.deepEqual([fits(...Array(OLD_MOST.slides).fill(page(''))), fits(...Array(OLD_MOST.slides + 1).fill(page('')))], [true, false])
})

const points = (count: number): SourceSlide => ({ ...page(''), layout: 'chart', chart: { label: '', unit: '', series: Array.from({ length: count }, (_, at) => ({ label: '', value: at })) } })
const cells = (columns: number): SourceSlide => ({ ...page(''), layout: 'table', table: { columns: Array(columns).fill(''), rows: [Array(columns).fill(''), Array(columns).fill('')] } })

test('every chart point and every table cell is measured', () => {
  assert.deepEqual([fits(points(200)), fits(points(OLD_MOST.slideText))], [true, false])
  assert.deepEqual([fits(cells(50)), fits(cells(OLD_MOST.slideText / 2))], [true, false])
})

test('old slides are converted beside the drawing of other decks', async () => {
  const { engine: apart, logs } = confined({ readMs: 1 })
  try {
    const design = engine.start('Khác')
    await apart.outline('a', design)
    const painting = apart.paint('a', design)
    await assert.rejects(apart.fromSlides('a', input), (error: DeckEngineError) => error.reason === 'timeout')
    assert.equal((await painting).slides.length, 1)
    assert.deepEqual(logs.filter(({ event }) => event === 'decks.process_ended').map(({ runId, reason }) => [runId, reason]), [['reading', 'timeout']])
  } finally {
    apart.end()
  }
})

test('the wait for a place to read old slides is short, and the drawing before it goes on', async () => {
  const { engine: apart, logs } = confined({ working: 1, readWaitMs: 1 })
  try {
    const painting = apart.paint('a', engine.start('Khác'))
    await assert.rejects(apart.fromSlides('a', input), (error: DeckEngineError) => error.reason === 'no_slot')
    assert.equal((await painting).slides.length, 1)
    assert.ok(await apart.fromSlides('a', input))
    assert.equal(logs.filter(({ event }) => event === 'decks.no_slot').length, 1)
  } finally {
    apart.end()
  }
})

test('the caller gets a whole design or an answer', async () => {
  await assert.rejects(readLegacy({ fromSlides: () => Promise.reject(new Error('The fonts of this deck could not be loaded.')), check: value => engine.check(value) }, input), /fonts/)
})

test('an engine that has ended says so to its caller', async () => {
  const { engine: apart } = confined()
  apart.end()
  await assert.rejects(apart.fromSlides('a', input), DeckEngineError)
})
