import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Slide } from '../../../../../shared/index.ts'
import { slideFrom } from './deckSlides.ts'
import { chainScale, fitOf, onFits, tellFit } from './tableFits.ts'

const table = (id: string, title: string, rows: number): Slide => slideFrom({ layout: 'table', title, table: { columns: ['Item'], rows: Array.from({ length: rows }, (_, i) => [String(i)]) } }, id)

test('the slides of a chain are set at the smallest size any of them needs', () => {
  const first = table('scale-a', 'Plan', 10), next = table('scale-b', 'Plan (continued)', 6)
  assert.equal(chainScale([first, next]), 1)
  tellFit(first, 0.7)
  tellFit(next, 1)
  assert.equal(chainScale([first, next]), 0.7)
  assert.equal(chainScale([next]), 1)
})

test('a size counts only for the slide as it was measured', () => {
  const before = table('changed', 'Plan', 10), after = table('changed', 'Plan', 4)
  tellFit(before, 0.7)
  assert.equal(fitOf(after), undefined)
  tellFit(after, 1)
  assert.equal(fitOf(before), undefined)
  tellFit(structuredClone(before), 0.7)
  assert.equal(fitOf(before), 0.7)
  for (const change of [{ title: 'Another plan' }, { source: 'Field survey' }]) assert.equal(fitOf({ ...before, ...change }), undefined)
})

test('a listener hears a new size once and nothing after it leaves', () => {
  const slide = table('heard', 'Plan', 10)
  let heard = 0
  const leave = onFits(() => { heard++ })
  tellFit(slide, 0.8)
  tellFit(slide, 0.8)
  assert.equal(heard, 1)
  leave()
  tellFit(slide, 0.7)
  assert.equal(heard, 1)
})
