import type { DeckTemplate, DeckTemplateSlide, Doc, Slide, SlideChart, SlideColumn, SlideLayout, SlideTable } from '../../../../../shared/index.ts'
import { deckLanguage } from './documentLanguage.ts'
import { OLD_DEFAULTS } from './starterText.ts'
export const LAYOUTS: { id: SlideLayout; label: string; icon: string; hint: string }[] = [
  { id: 'title', label: 'Title', icon: 'dkLayoutTitle', hint: 'Deck title and subtitle' },
  { id: 'action', label: 'Action title', icon: 'dkLayoutAction', hint: 'One message and its support' },
  { id: 'chart', label: 'Chart', icon: 'dkLayoutChart', hint: 'Bar chart with a takeaway' },
  { id: 'twoColumn', label: 'Two columns', icon: 'dkLayoutColumns', hint: 'Compare two options' },
  { id: 'table', label: 'Table', icon: 'dkLayoutTable', hint: 'Rows and columns of facts' },
  { id: 'section', label: 'Section', icon: 'dkLayoutSection', hint: 'Divider between chapters' },
]
export const layoutLabel = (id: string) => LAYOUTS.find(l => l.id === id)?.label || 'Slide'

type Field = 'body' | 'source' | 'chart' | 'columns' | 'table'

const DEFAULTS = {
  title: { title: '', body: '' },
  action: { title: '', body: '' },
  chart: { title: '', body: '', chart: { label: '', unit: '', series: [] } },
  twoColumn: { title: '', columns: [{ heading: '', text: '' }, { heading: '', text: '' }] },
  table: { title: '', table: { columns: ['', '', ''], rows: [['', '', ''], ['', '', '']] } },
  section: { title: '', body: '' },
} satisfies Record<SlideLayout, Omit<DeckTemplateSlide, 'layout'>>

const DEFAULT_FIELDS: Record<SlideLayout, Partial<Omit<DeckTemplateSlide, 'layout'>>> = DEFAULTS

export function slideFrom(fields: Partial<Slide>, id: string): Slide {
  const { layout: given, ...rest } = fields
  const layout = given || 'action'
  const base = DEFAULT_FIELDS[layout]
  return { layout, title: '', body: '', notes: '', source: '', ...structuredClone(base), ...structuredClone(rest), id }
}

export const SHOWS: Record<SlideLayout, Field[]> = { title: ['body'], section: ['body', 'source'], action: ['body', 'source'], chart: ['body', 'chart', 'source'], twoColumn: ['columns', 'source'], table: ['table', 'source'] }
const linesOf = (text: string | undefined) => (text || '').split('\n').map(l => l.trim()).filter(Boolean)
export const AS_LINES: Record<Field, (s: Slide) => string[]> = {
  body: s => linesOf(s.body),
  source: s => linesOf(s.source),
  chart: s => s.chart ? [s.chart.label, ...s.chart.series.map(p => `${p.label}: ${chartValues(s)(p.value)}`)].filter(Boolean) : [],
  columns: s => (s.columns ?? []).flatMap(c => [c.heading, ...linesOf(c.text)]).filter(Boolean),
  table: s => s.table ? [s.table.columns, ...s.table.rows].filter(r => r.some(Boolean)).map(r => r.join(' | ')) : [],
}
const CLEARED: Record<Field, string | undefined> = { body: '', source: '', chart: undefined, columns: undefined, table: undefined }
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const placeholder = (slide: Slide, field: Field) => same(slide[field], DEFAULT_FIELDS[slide.layout]?.[field]) || same(slide[field], OLD_DEFAULTS[slide.layout]?.[field])

export const CHART_POINTS = 200
export const isEstimate = (label: string) => /\d\s?E$/.test(label)
export const chartPoints = (chart: SlideChart | undefined) => chart?.series ?? []

function columnsFrom(lines: string[]): SlideColumn[] {
  const half = Math.ceil(lines.length / 2)
  return [{ heading: '', text: lines.slice(0, half).join('\n') }, { heading: '', text: lines.slice(half).join('\n') }]
}

function tableFrom(lines: string[]): SlideTable {
  const rows = lines.map(l => l.split(' | '))
  const width = Math.max(...rows.map(r => r.length))
  return { columns: Array<string>(width).fill(''), rows: rows.map(r => [...r, ...Array<string>(width - r.length).fill('')]) }
}

export function changeLayout(slide: Slide, layout: SlideLayout): Slide {
  if (slide.layout === layout) return slide
  const from = SHOWS[slide.layout] ?? SHOWS.action
  const to = SHOWS[layout]
  const leaving = from.filter(f => !to.includes(f))
  const moved = leaving.filter(f => !placeholder(slide, f)).flatMap(f => AS_LINES[f](slide))
  const next: Slide = { ...slide, layout }
  const fields = next as Record<string, unknown>
  for (const f of leaving) fields[f] = CLEARED[f]
  if (to.includes('body')) next.body = [...linesOf(slide.body), ...moved].join('\n')
  if (layout === 'twoColumn') next.columns = columnsFrom(moved)
  if (layout === 'table') next.table = moved.length ? tableFrom(moved) : structuredClone(DEFAULTS.table.table)
  if (layout === 'chart' && !next.chart) next.chart = structuredClone(DEFAULTS.chart.chart)
  for (const f of Object.keys(CLEARED)) if (fields[f] === undefined) delete fields[f]
  return next
}

const PARTS: readonly Field[] = ['chart', 'columns', 'table']
export const layoutDrops = (slide: Slide, layout: SlideLayout) => slide.layout !== layout
  && (SHOWS[slide.layout] ?? SHOWS.action).some(f => PARTS.includes(f) && !SHOWS[layout].includes(f) && !placeholder(slide, f) && AS_LINES[f](slide).length > 0)

export const slidesKey = (slides: readonly (Slide | undefined)[] | undefined) => JSON.stringify(slides)
type Versioned = Pick<Doc, 'versions' | 'slides'>

export const versionsOf = (deck: Pick<Doc, 'versions'>) => deck.versions ?? []
export const isDirty = (deck: Versioned) => !!versionsOf(deck).length && slidesKey(deck.slides) !== slidesKey(versionsOf(deck)[0]!.slides)

export const coverTitle = (slides: Slide[]) => (slides[0]?.layout === 'title' && slides[0].title.trim()) || ''

type NewDeck = { id: string; template: DeckTemplate; title?: string | undefined; me: string; at: string; place?: Partial<Doc>; newId: () => string; history?: boolean }

export function newDeckDoc({ id, template, title, me, at, place = {}, newId, history = true }: NewDeck): Doc & { slides: Slide[] } {
  const slides = template.slides.map(s => slideFrom(s, newId()))
  if (title && slides[0]?.layout === 'title') slides[0].title = title
  const name = title || coverTitle(slides) || 'Untitled deck'
  return {
    id, kind: 'deck', title: name, autoTitle: !title, template: template.id,
    owner: me, pinned: false, body: [], ...place, updatedAt: at, updatedBy: me, slides,
    ...(history ? { versions: [{ n: 1, at, by: me, note: `Created from ${template.name}`, title: name, slides }] } : {}),
  }
}

type Stamp = { by: string; at: string }

export function withVersion(deck: Versioned & Pick<Doc, 'title'>, { note, by, at }: Stamp & { note: string }) {
  const versions = versionsOf(deck)
  const n = (versions[0]?.n || 0) + 1
  return { versions: [{ n, at, by, note, title: deck.title, slides: deck.slides as Slide[] }, ...versions], updatedAt: at, updatedBy: by }
}

export function restoredTo(deck: Versioned & Pick<Doc, 'title'>, n: number, { by, at }: Stamp, title = deck.title) {
  const version = versionsOf(deck).find(v => v.n === n)
  if (!version) return null
  return { title, slides: version.slides, ...withVersion({ ...deck, title, slides: version.slides }, { note: `Restored version ${n}`, by, at }) }
}

export const withSlide = (slides: Slide[], id: string, changes: Partial<Slide>) => slides.map(s => s.id === id ? { ...s, ...changes } : s)
export const withColumn = (columns: SlideColumn[], index: number, changes: Partial<SlideColumn>) => columns.map((c, i) => i === index ? { ...c, ...changes } : c)
export const withCell = ({ columns, rows }: SlideTable, row: number, column: number, value: string): SlideTable => ({ columns, rows: rows.map((r, i) => i === row ? r.map((v, j) => j === column ? value : v) : r) })
export const withHeading = ({ columns, rows }: SlideTable, column: number, value: string): SlideTable => ({ columns: columns.map((v, j) => j === column ? value : v), rows })
export const numericColumns = ({ columns, rows }: SlideTable) => columns.map((_, c) => rows.some(r => r[c]) && rows.every(r => !r[c] || /^[\d.,%\s-]+$/.test(r[c])))

type Worded = Pick<Slide, 'title'> & Partial<Pick<Slide, 'body' | 'source' | 'chart' | 'columns' | 'table'>>

const slideText = (s: Worded) => [s.title, s.body, s.source, s.chart?.label, ...(s.columns ?? []).flatMap(c => [c.heading, c.text]), ...(s.table ? [...s.table.columns, ...s.table.rows.flat()] : [])]
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0

export const numberLocale = (slide: Worded) => localeOf(slideText(slide))

const BARE_SYLLABLE = /^(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])?[aeiouy]{1,3}(?:ch|ng|nh|[cmnpt])?$/

const bare = (word: string) => word.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '')

function inEnglish(texts: readonly (string | undefined)[]) {
  if (deckLanguage(texts.map(body => ({ body }))) === 'vi') return false
  const words = texts.join(' ').normalize('NFC').match(/\p{L}{2,}/gu)?.filter(word => word !== word.toUpperCase()) ?? []
  const either = words.filter(word => BARE_SYLLABLE.test(bare(word)))
  const foreign = words.some(word => /\P{ASCII}/u.test(word) && !either.includes(word))
  return words.length > 0 && !foreign && either.length * 2 <= words.length
}

export function localeOf(texts: readonly (string | undefined)[]) {
  let dot = 0, comma = 0
  for (const text of texts) {
    if (!text) continue
    dot += count(text, /\d\.\d{1,2}(?!\d)/g) + count(text, /\d,\d{3}(?!\d)/g)
    comma += count(text, /\d,\d{1,2}(?!\d)/g) + count(text, /\d\.\d{3}(?!\d)/g)
  }
  if (dot !== comma) return dot > comma ? 'en-US' : 'vi-VN'
  return inEnglish(texts) ? 'en-US' : 'vi-VN'
}

const UNIT_BEFORE = /^[$£€¥]$/
const UNIT_HUGS = /^([%‰°]|[kKMB]$)/

function withUnit(number: string, unit: string | undefined) {
  const mark = (unit || '').trim()
  if (!mark) return number
  if (UNIT_BEFORE.test(mark)) return number.startsWith('-') ? '-' + mark + number.slice(1) : mark + number
  return UNIT_HUGS.test(mark) ? number + mark : number + '\u00a0' + mark
}

export const chartValueText = (value: number, unit: string | undefined, locale: string) => withUnit(value.toLocaleString(locale), unit)

export function chartValues(slide: Worded) {
  const locale = numberLocale(slide)
  return (value: number) => chartValueText(value, slide.chart?.unit, locale)
}

export function chartValuesShown(slide: Worded) {
  const plain = chartValues(slide)
  return (value: number) => value < 0 ? '\u2212' + plain(-value) : plain(Math.abs(value))
}
