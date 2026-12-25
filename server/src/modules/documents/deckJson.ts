import { nfc } from '../../platform/whole.ts'
import { LIMITS, problem, problemsOf, type Deck, type Result, type Slide } from './model.ts'
import { DeckFileSchema, type EmptyChartAllowed } from './schemas.ts'

export type DeckFromJsonOptions = {
  newSlideId?: () => string
  given?: Deck | undefined
}

const chartKey = (chart: { label: string; unit: string }) => JSON.stringify([chart.label, chart.unit])

function keptEmptyCharts(given: Deck | undefined): EmptyChartAllowed {
  const kept = new Map(given?.slides.flatMap(s => (s.chart && !s.chart.series.length ? [[s.id, chartKey(s.chart)] as const] : [])))
  return slide => slide.id !== undefined && slide.chart !== undefined && kept.get(slide.id) === chartKey(slide.chart)
}

function normalized(value: unknown): unknown {
  if (typeof value === 'string') return nfc(value.replace(/\r\n?/g, '\n'))
  if (Array.isArray(value)) return value.map(normalized)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalized(v)]))
  return value
}

function depthOver(value: unknown, limit: number): boolean {
  const stack: [unknown, number][] = [[value, 0]]
  while (stack.length) {
    const [v, d] = stack.pop() as [unknown, number]
    if (d > limit) return true
    if (v && typeof v === 'object') for (const child of Object.values(v)) stack.push([child, d + 1])
  }
  return false
}

export function deckFromJson(json: string, options: DeckFromJsonOptions = {}): Result<Deck> {
  if (typeof json !== 'string') return { ok: false, problems: [problem('deck.json', 'must be text')] }
  if (Buffer.byteLength(json, 'utf8') > LIMITS.deckJsonBytes) return { ok: false, problems: [problem('deck.json', `is larger than ${LIMITS.deckJsonBytes / 1_000_000} MB`)] }
  let raw: unknown
  try {
    raw = JSON.parse(json.replace(/^﻿/, ''))
  } catch (error) {
    return { ok: false, problems: [problem('deck.json', `is not valid JSON (${(error as Error).message})`)] }
  }
  return deckFromValue(raw, options)
}

export function deckFromValue(raw: unknown, options: DeckFromJsonOptions = {}): Result<Deck> {
  if (depthOver(raw, 8)) return { ok: false, problems: [problem('deck.json', 'nests objects or lists deeper than a deck can')] }
  const parsed = DeckFileSchema(keptEmptyCharts(options.given)).safeParse(normalized(raw))
  if (!parsed.success) return { ok: false, problems: problemsOf(parsed.error, 'slide') }
  const taken = new Set(parsed.data.slides.flatMap(s => (s.id ? [s.id] : [])))
  let seq = 0
  const fresh = options.newSlideId ?? (() => {
    let candidate = `slide${++seq}`
    while (taken.has(candidate)) candidate = `slide${++seq}`
    return candidate
  })
  const slides = parsed.data.slides.map(s => {
    const id = s.id ?? fresh()
    taken.add(id)
    return canonicalSlide({ ...s, id, title: s.title ?? '', body: s.body ?? '', notes: s.notes ?? '', source: s.source ?? '' })
  })
  return { ok: true, value: { slides } }
}

function canonicalSlide(s: Slide): Slide {
  return {
    id: s.id,
    layout: s.layout,
    title: s.title,
    body: s.body,
    notes: s.notes,
    source: s.source,
    ...(s.chart ? { chart: { label: s.chart.label, unit: s.chart.unit, series: s.chart.series.map(p => ({ label: p.label, value: p.value })) } } : {}),
    ...(s.columns ? { columns: s.columns.map(c => ({ heading: c.heading, text: c.text })) } : {}),
    ...(s.table ? { table: { columns: [...s.table.columns], rows: s.table.rows.map(r => [...r]) } } : {}),
  }
}

export function deckToJson(deck: Deck): string {
  return JSON.stringify({ slides: deck.slides.map(canonicalSlide) }, null, 2) + '\n'
}
