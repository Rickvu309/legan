import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deckTemplates } from './deckTemplates.ts'
import * as deck from './deckSlides.ts'

const OLD_SAMPLE = { label: 'Metric', unit: '', series: [{ label: '2024', value: 40 }, { label: '2025', value: 55 }, { label: '2026', value: 70 }] }

test('a new chart slide gives the export no series', () => {
  assert.deepEqual(deck.slideFrom({ layout: 'chart' }, 'c-1').chart, { label: '', unit: '', series: [] })
  const switched = deck.changeLayout(deck.slideFrom({ layout: 'action', body: '' }, 'c-2'), 'chart')
  assert.deepEqual(switched.chart!.series, [])
  for (const t of deckTemplates()) for (const s of t.slides.filter(s => s.layout === 'chart')) assert.deepEqual(s.chart!.series, [], `${t.id} has no sample points`)
})

test('a stored chart that holds 2024 40, 2025 55 and 2026 70 keeps those numbers', () => {
  const stored = deck.slideFrom({ layout: 'chart', chart: structuredClone(OLD_SAMPLE) }, 'c-3')
  assert.deepEqual(stored.chart, OLD_SAMPLE)
  assert.deepEqual(deck.chartPoints(stored.chart), OLD_SAMPLE.series)
  assert.deepEqual(deck.withSlide([stored], 'c-3', { title: 'Sales grew' })[0]!.chart, OLD_SAMPLE)
  assert.deepEqual(deck.changeLayout(stored, 'action').body.split('\n').slice(-3), ['2024: 40', '2025: 55', '2026: 70'])
})
