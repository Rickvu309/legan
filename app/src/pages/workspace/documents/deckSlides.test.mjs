import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deckTemplates } from './deckTemplates.js'
import { changeLayout, chartNumbers, isDirty, newDeckDoc, numericColumns, restoredTo, slidesKey, withCell, withColumn, withHeading, withSlide, withVersion } from './deckSlides.js'

let n = 0
const newId = () => 'slide-' + ++n
const at = minute => `2026-12-16T09:${String(minute).padStart(2, '0')}:00`
const apply = (deck, changes) => ({ ...deck, ...changes })
const storyline = () => deckTemplates().find(t => t.id === 'storyline')

test('a new deck is a document of kind deck with its template slides saved as version 1', () => {
  const deck = newDeckDoc({ id: 'deck-1', template: storyline(), me: 'mv', at: at(0), place: { project: 'q1-launch', team: 'mkt' }, newId })
  assert.equal(deck.kind, 'deck')
  assert.equal(deck.project, 'q1-launch')
  assert.equal(deck.slides.length, storyline().slides.length)
  assert.deepEqual(deck.versions.map(v => v.n), [1])
  assert.equal(isDirty(deck), false)
  assert.ok(deck.slides.every(s => s.id && 'notes' in s && 'source' in s), 'every slide has the base fields')
})

test('a deck document round-trips through versions', () => {
  let deck = newDeckDoc({ id: 'deck-2', template: storyline(), title: 'Thâm nhập thị trường', me: 'mv', at: at(0), newId })
  const v1 = deck.slides
  assert.equal(v1[0].title, 'Thâm nhập thị trường')

  deck = apply(deck, { slides: [...deck.slides.map((s, i) => i === 1 ? { ...s, title: 'Mua lại nhanh hơn tự xây' } : s), { ...v1[1], id: newId(), title: 'Slide mới' }] })
  assert.equal(isDirty(deck), true)
  deck = apply(deck, withVersion(deck, { note: 'Sharpened the answer', by: 'mv', at: at(5) }))
  assert.equal(isDirty(deck), false)
  const v2 = deck.slides

  const before = deck.slides[1]
  deck = apply(deck, { slides: deck.slides.map((s, i) => i === 1 ? changeLayout(s, 'twoColumn') : s) })
  assert.equal(deck.slides[1].layout, 'twoColumn')
  assert.equal(deck.slides[1].title, before.title)
  assert.equal(deck.slides[1].source, before.source)
  assert.equal(deck.slides[1].columns.length, 2)
  deck = apply(deck, withVersion(deck, { note: 'Two columns', by: 'mv', at: at(9) }))

  deck = apply(deck, restoredTo(deck, 1, { by: 'mv', at: at(12) }))
  assert.equal(slidesKey(deck.slides), slidesKey(v1))
  assert.deepEqual(deck.versions.map(v => v.n), [4, 3, 2, 1])
  assert.equal(deck.versions[0].note, 'Restored version 1')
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
  const slides = [{ id: 'a', title: 'One', notes: '' }, { id: 'b', title: 'Two', notes: '' }]
  const next = withSlide(slides, 'b', { notes: 'Say the number first' })
  assert.deepEqual(next.map(s => s.id), ['a', 'b'])
  assert.equal(next[0], slides[0])
  assert.deepEqual(next[1], { id: 'b', title: 'Two', notes: 'Say the number first' })
  assert.equal(slides[1].notes, '')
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
  assert.equal(chartNumbers({ title: 'Revenue reached 431.1M VND', chart })(131.2), '131.2')
  assert.equal(chartNumbers({ title: 'Cups a day', body: 'March passed 1,100 cups a day', chart })(1240), '1,240')
  assert.equal(chartNumbers({ title: 'Doanh thu đạt 431,1 triệu', chart })(131.2), '131,2')
  assert.equal(chartNumbers({ title: 'Đạt 1.240 điểm bán', chart })(1240), '1.240')
  assert.equal(chartNumbers({ title: 'Plan', table: { columns: ['Metric', 'Actual'], rows: [['Price', '131.20']] } })(131.2), '131.2')
})

test('a chart whose slide writes no separated numbers keeps the Vietnamese format', () => {
  assert.equal(chartNumbers({ title: 'Daily cups grew every month', body: 'Opened in 2026, 38% of sales', chart: { label: 'Cups', unit: '', series: [] } })(1240.5), '1.240,5')
  assert.equal(chartNumbers({ title: 'Pi is 3.14159' })(1.5), '1,5')
})
