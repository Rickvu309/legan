import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Slide, SlideLayout } from '../../../../../shared/index.ts'
import { deckTemplates } from './deckTemplates.ts'
import { LAYOUTS, changeLayout, chartValues, chartValuesShown, slideFrom, isDirty, isEstimate, newDeckDoc, numberLocale, numericColumns, restoredTo, slidesKey, withCell, withColumn, withHeading, withSlide, withVersion } from './deckSlides.ts'
import { numberFrom } from './rowEdits.ts'

let n = 0
const newId = () => 'slide-' + ++n
const at = (minute: number) => `2026-12-16T09:${String(minute).padStart(2, '0')}:00`
const apply = <D, C>(deck: D, changes: C) => ({ ...deck, ...changes })
const storyline = () => deckTemplates().find(t => t.id === 'storyline')!

test('a new deck is a document of kind deck with its template slides saved as version 1', () => {
  const deck = newDeckDoc({ id: 'deck-1', template: storyline(), me: 'mv', at: at(0), place: { project: 'q1-launch', team: 'mkt' }, newId })
  assert.equal(deck.kind, 'deck')
  assert.equal(deck.project, 'q1-launch')
  assert.equal(deck.slides.length, storyline().slides.length)
  assert.deepEqual(deck.versions!.map(v => v.n), [1])
  assert.equal(isDirty(deck), false)
  assert.ok(deck.slides.every(s => s.id), 'every slide has an id')
})

test('a deck document round-trips through versions', () => {
  let deck = newDeckDoc({ id: 'deck-2', template: storyline(), title: 'Thâm nhập thị trường', me: 'mv', at: at(0), newId })
  const v1 = deck.slides
  assert.equal(v1[0]!.title, 'Thâm nhập thị trường')

  deck = apply(deck, { slides: [...deck.slides.map((s, i) => i === 1 ? { ...s, title: 'Mua lại nhanh hơn tự xây' } : s), { ...v1[1]!, id: newId(), title: 'Slide mới' }] })
  assert.equal(isDirty(deck), true)
  deck = apply(deck, withVersion(deck, { note: 'Sharpened the answer', by: 'mv', at: at(5) }))
  assert.equal(isDirty(deck), false)
  const v2 = deck.slides

  const before = deck.slides[1]
  deck = apply(deck, { slides: deck.slides.map((s, i) => i === 1 ? changeLayout(s, 'twoColumn') : s) })
  assert.equal(deck.slides[1]!.layout, 'twoColumn')
  assert.equal(deck.slides[1]!.title, before!.title)
  assert.equal(deck.slides[1]!.source, before!.source)
  assert.equal(deck.slides[1]!.columns!.length, 2)
  deck = apply(deck, withVersion(deck, { note: 'Two columns', by: 'mv', at: at(9) }))

  deck = apply(deck, restoredTo(deck, 1, { by: 'mv', at: at(12) }))
  assert.equal(slidesKey(deck.slides), slidesKey(v1))
  assert.deepEqual(deck.versions!.map(v => v.n), [4, 3, 2, 1])
  assert.equal(deck.versions![0]!.note, 'Restored version 1')
  assert.equal(isDirty(deck), false)

  deck = apply(deck, restoredTo(deck, 2, { by: 'mv', at: at(15) }))
  assert.equal(slidesKey(deck.slides), slidesKey(v2))
  const copy = JSON.parse(JSON.stringify(deck))
  assert.deepEqual(copy, deck)
  assert.equal(restoredTo(deck, 99, { by: 'mv', at: at(20) }), null)
})

test('a deck made for the signed-in app keeps no versions on the record', () => {
  const deck = newDeckDoc({ id: 'deck-3', template: storyline(), me: 'mv', at: at(0), newId, history: false })
  assert.equal('versions' in deck, false)
  assert.equal(isDirty(deck), false)
})

test('an edit changes one slide and leaves the list, the others and the input as they were', () => {
  const slides = [{ id: 'a', title: 'One', notes: '' }, { id: 'b', title: 'Two', notes: '' }] as Slide[]
  const next = withSlide(slides, 'b', { notes: 'Say the number first' })
  assert.deepEqual(next.map(s => s.id), ['a', 'b'])
  assert.equal(next[0], slides[0])
  assert.deepEqual(next[1], { id: 'b', title: 'Two', notes: 'Say the number first' })
  assert.equal(slides[1]!.notes, '')
  assert.deepEqual(withSlide(slides, 'missing', { title: 'x' }), slides)
})

test('column and table edits write one column, cell or heading', () => {
  const columns = [{ heading: 'Build', text: 'Slow' }, { heading: 'Buy', text: 'Fast' }]
  assert.deepEqual(withColumn(columns, 1, { text: 'Fast\nCostly' }), [columns[0], { heading: 'Buy', text: 'Fast\nCostly' }])
  const table = { columns: ['Metric', 'Plan'], rows: [['Revenue', '120'], ['EBITDA', '']] }
  assert.deepEqual(withCell(table, 1, 1, '18'), { columns: ['Metric', 'Plan'], rows: [['Revenue', '120'], ['EBITDA', '18']] })
  assert.deepEqual(withHeading(table, 1, 'Target'), { columns: ['Metric', 'Target'], rows: table.rows })
  assert.deepEqual(table.rows[1], ['EBITDA', ''])
  assert.deepEqual(numericColumns(table), [false, true])
})

test('a chart writes its numbers the way its own slide writes numbers', () => {
  const chart = { label: 'Revenue', unit: 'M VND', series: [] }
  assert.equal(chartValues({ title: 'Revenue reached 431.1M VND', chart })(131.2), '131.2\u00a0M VND')
  assert.equal(chartValues({ title: 'Cups a day', body: 'March passed 1,100 cups a day', chart })(1240), '1,240\u00a0M VND')
  assert.equal(chartValues({ title: 'Doanh thu đạt 431,1 triệu', chart })(131.2), '131,2\u00a0M VND')
  assert.equal(chartValues({ title: 'Đạt 1.240 điểm bán', chart })(1240), '1.240\u00a0M VND')
  assert.equal(chartValues({ title: 'Plan', table: { columns: ['Metric', 'Actual'], rows: [['Price', '131.20']] } })(131.2), '131.2')
})

test('a chart whose Vietnamese slide writes no separated numbers keeps the Vietnamese format', () => {
  assert.equal(chartValues({ title: 'Số ly bán mỗi ngày tăng đều', body: 'Mở cửa năm 2026, chiếm 38% doanh thu', chart: { label: 'Số ly', unit: '', series: [] } })(1240.5), '1.240,5')
})

test('a chart whose English slide writes no separated numbers uses the English format', () => {
  assert.equal(chartValues({ title: 'Daily cups grew every month', body: 'Opened in 2026, 38% of sales', chart: { label: 'Cups', unit: '', series: [] } })(1240.5), '1,240.5')
  assert.equal(chartValues({ title: 'Pi is 3.14159' })(1.5), '1.5')
})

test('a chart whose slide does not tell its language keeps the Vietnamese format', () => {
  for (const title of ['', 'Q1 2026', 'Doanh thu', 'Doanh thu VND', 'Doanh thu Riverside', 'Chi phi thang dau', 'Umsatz im März', 'Coûts du premier mois']) {
    assert.equal(numberLocale({ title }), 'vi-VN', title)
    assert.equal(numberFrom('4.800', numberLocale({ title })), 4800, title)
  }
})

test('an English slide that names a Vietnamese place is still English', () => {
  assert.equal(numberLocale({ title: 'Costs of the first shop in Hà Nội' }), 'en-US')
})

test('the numbers on a slide decide before its language', () => {
  assert.equal(numberLocale({ title: 'The first month costs 12,5 million' }), 'vi-VN')
  assert.equal(numberLocale({ title: 'Doanh thu đạt 12.5 triệu' }), 'en-US')
})

test('a number typed with a comma for thousands keeps its size on an English slide', () => {
  const costs = slideFrom({
    layout: 'chart', title: 'The first month costs the most', body: 'Rent and training fall away after March',
    chart: { label: 'Costs in dollars', unit: '', series: [{ label: 'March', value: 9500 }, { label: 'April', value: 6200 }] },
  }, 'costs')
  assert.equal(numberFrom('4,800', numberLocale(costs)), 4800)
  assert.equal(chartValues(costs)(4800), '4,800')
})

const SHOWN: Record<SlideLayout, (s: Slide) => (string | undefined)[]> = {
  title: s => [s.title, s.body],
  section: s => [s.title, s.body, s.source],
  action: s => [s.title, s.body, s.source],
  chart: s => [s.title, s.body, s.source, s.chart?.label, ...(s.chart?.series ?? []).flatMap(p => [p.label, chartValues(s)(p.value)])],
  twoColumn: s => [s.title, s.source, ...(s.columns ?? []).flatMap(c => [c.heading, c.text])],
  table: s => [s.title, s.source, ...(s.table ? [...s.table.columns, ...s.table.rows.flat()] : [])],
}
const shown = (s: Slide) => SHOWN[s.layout](s).join('\n')
const words = (s: Slide) => SHOWN[s.layout](s).flatMap(t => (t || '').split(/[\s|:]+/)).filter(Boolean)

const FULL: Record<SlideLayout, Partial<Slide>> = {
  title: { title: 'Kiosk plan', body: 'Harbor Coffee board' },
  section: { title: 'Evidence', body: 'Three pilot kiosks', source: 'Pilot report' },
  action: { title: 'Kiosks pay back fast', body: 'Rent is a third\nTwo staff per shift', source: 'Store accounts' },
  chart: { title: 'Cups grew', body: 'March passed break-even', source: 'Till export', chart: { label: 'Cups a day', unit: '', series: [{ label: 'Jan', value: 820 }, { label: 'Feb', value: 1010 }] } },
  twoColumn: { title: 'Lease or buy', source: 'Broker quotes', columns: [{ heading: 'Lease', text: 'No upfront cost\nExit after two years' }, { heading: 'Buy', text: 'Nine billion upfront' }] },
  table: { title: 'Pilot against plan', source: 'Pilot memo', table: { columns: ['Metric', 'Plan', 'Actual'], rows: [['Cups', '1000', '1240'], ['Margin', '18%', '22%']] } },
}
const slide = (layout: SlideLayout): Slide => ({ id: 's', layout, title: '', body: '', notes: 'Pause here', source: '', ...structuredClone(FULL[layout]) })

for (const from of LAYOUTS.map(l => l.id)) {
  for (const to of LAYOUTS.map(l => l.id)) {
    if (from === to) continue
    test(`switching ${from} to ${to} keeps every word on the slide`, () => {
      const next = changeLayout(slide(from), to)
      assert.equal(next.layout, to)
      const text = shown(next)
      for (const word of words(slide(from))) assert.ok(text.includes(word), `"${word}" from ${from} is not shown on ${to}:\n${text}`)
      assert.equal(next.notes, 'Pause here')
    })
  }
}

test('a one-line body goes into the first column, with no made-up text', () => {
  const next = changeLayout({ ...slide('action'), body: 'Q1 revenue reached 431.1M VND' }, 'twoColumn')
  assert.equal(next.columns![0]!.text, 'Q1 revenue reached 431.1M VND')
  assert.doesNotMatch(shown(next), /Option A|Option B|\bPoint\b/)
})

test('two columns back to bullets keeps both columns, and back again keeps them apart', () => {
  const bullets = changeLayout(slide('twoColumn'), 'action')
  for (const line of ['Lease', 'No upfront cost', 'Exit after two years', 'Buy', 'Nine billion upfront']) assert.match(bullets.body, new RegExp(line))
  const columns = changeLayout(bullets, 'twoColumn')
  assert.ok(columns.columns!.every(c => c.text || c.heading), 'both columns hold text')
  for (const line of ['No upfront cost', 'Nine billion upfront']) assert.match(shown(columns), new RegExp(line))
})

test('a switch and its way back leave no hidden copy that could come back stale', () => {
  const there = changeLayout(slide('action'), 'twoColumn')
  const edited = { ...there, columns: there.columns!.map((c, i) => i === 0 ? { ...c, text: 'Edited in columns' } : c) }
  const back = changeLayout(edited, 'action')
  assert.match(back.body, /Edited in columns/)
  assert.doesNotMatch(back.body, /Rent is a third/)
})

test('a slide the old switch hid text on gets that text back, without the placeholders', () => {
  const hidden = { id: 's', layout: 'twoColumn' as const, title: 'Revenue', body: 'Q1 revenue reached 431.1M VND', notes: '', source: '', columns: [{ heading: 'Option A', text: 'Point' }, { heading: 'Option B', text: 'Point' }] }
  const back = changeLayout(hidden, 'action')
  assert.equal(back.body, 'Q1 revenue reached 431.1M VND')
  assert.equal(back.columns, undefined)
})

test('a chart value becomes text the way the slide shows it', () => {
  const slide = slideFrom({ layout: 'chart', title: 'Sales', chart: { label: 'Sales', unit: 'million VND', series: [{ label: 'Q1', value: 1234.5 }] } }, 'u-2')
  assert.equal(chartValues(slide)(1234.5), '1,234.5\u00a0million VND')
})

test('a chart switched to two columns keeps the space between a value and a word unit', () => {
  const chart = slideFrom({ layout: 'chart', title: 'Revenue', body: '', chart: { label: 'Revenue', unit: 'million VND', series: [{ label: 'January', value: 131.2 }, { label: 'February', value: 140 }] } }, 'u-1')
  const columns = changeLayout(chart, 'twoColumn').columns!.flatMap(c => c.text.split('\n'))
  assert.deepEqual(columns, ['Revenue', 'January: 131.2\u00a0million VND', 'February: 140\u00a0million VND'])
})

const COACHING = ['Title', 'Subtitle', 'State the message of this slide in one sentence', 'Supporting point', 'Say what the chart shows', 'Takeaway',
  'Compare two options in one sentence', 'Option A', 'Option B', 'Point', 'What the table proves', 'Item', 'Value', 'Note', 'Section name', 'What this section proves']
const savedText = (s: Slide) => [s.title, s.body, s.source, s.chart?.label, s.chart?.unit, ...(s.columns ?? []).flatMap(c => [c.heading, c.text]), ...(s.table ? [...s.table.columns, ...s.table.rows.flat()] : [])]

for (const { id: layout } of LAYOUTS) {
  test(`a new ${layout} slide saves no text, so nothing of ours reaches Present or an export`, () => {
    const made = slideFrom({ layout }, 'new')
    assert.deepEqual(savedText(made).filter(Boolean), [])
    for (const line of COACHING) assert.ok(!JSON.stringify(made).includes(`"${line}"`), `${layout} saves "${line}"`)
  })
}

test('a slide switched to a table or two columns gets empty cells, not our words', () => {
  const blank = slideFrom({ layout: 'action' }, 'b')
  assert.deepEqual(savedText(changeLayout(blank, 'table')).filter(Boolean), [])
  assert.deepEqual(savedText(changeLayout(blank, 'twoColumn')).filter(Boolean), [])
})
const STRUCTURE = new Set<string | undefined>(['The decision we need today', 'Due diligence report', 'Recommendation and valuation range', 'Revenue', 'Strengths', 'Risks',
  'Board update', 'Results against plan', 'Metric', 'Plan', 'Actual', 'Gap', 'EBITDA', 'Decisions needed from the board'])
for (const template of deckTemplates()) {
  test(`a new ${template.id} deck saves its structure and none of our coaching`, () => {
    let n = 0
    const deck = newDeckDoc({ id: 'deck-new', template, me: 'mv', at: '2026-01-01T00:00:00.000Z', newId: () => `s${++n}` })
    const saved = deck.slides.flatMap(savedText).filter(Boolean)
    assert.deepEqual(saved.filter(line => !STRUCTURE.has(line)), [])
    assert.deepEqual(deck.versions![0]!.slides.flatMap(savedText).filter(Boolean), saved)
  })
}

test('a chart value below zero shows a true minus, and the plain text keeps the typed hyphen', () => {
  const slide = { title: 'Profit', chart: { label: 'Profit', unit: 'M VND', series: [] } }
  assert.equal(chartValuesShown(slide)(-4), '\u22124\u00a0M VND')
  assert.equal(chartValuesShown(slide)(-0), '0\u00a0M VND')
  assert.equal(chartValuesShown(slide)(12), '12\u00a0M VND')
  assert.equal(chartValues(slide)(-4), '-4\u00a0M VND')
})

test('only a digit with an E after it marks an estimate', () => {
  assert.deepEqual(['2027E', '2027 E', 'FY27E', 'Q5 E', '2027  E', 'Plan E', 'COFFEE', 'CAKE', 'E', '2027', ''].filter(isEstimate), ['2027E', '2027 E', 'FY27E', 'Q5 E'])
})
