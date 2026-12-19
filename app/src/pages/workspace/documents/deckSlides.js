export const LAYOUTS = [
  { id: 'title', label: 'Title', icon: 'dkLayoutTitle', hint: 'Deck title and subtitle' },
  { id: 'action', label: 'Action title', icon: 'dkLayoutAction', hint: 'One message and its support' },
  { id: 'chart', label: 'Chart', icon: 'dkLayoutChart', hint: 'Bar chart with a takeaway' },
  { id: 'twoColumn', label: 'Two columns', icon: 'dkLayoutColumns', hint: 'Compare two options' },
  { id: 'table', label: 'Table', icon: 'dkLayoutTable', hint: 'Rows and columns of facts' },
  { id: 'section', label: 'Section', icon: 'dkLayoutSection', hint: 'Divider between chapters' },
]
export const layoutLabel = id => LAYOUTS.find(l => l.id === id)?.label || 'Slide'

const DEFAULTS = {
  title: { title: 'Title', body: 'Subtitle' },
  action: { title: 'State the message of this slide in one sentence', body: 'Supporting point' },
  chart: {
    title: 'Say what the chart shows', body: 'Takeaway',
    chart: { label: '', unit: '', series: [] },
  },
  twoColumn: { title: 'Compare two options in one sentence', columns: [{ heading: 'Option A', text: 'Point' }, { heading: 'Option B', text: 'Point' }] },
  table: { title: 'What the table proves', table: { columns: ['Item', 'Value', 'Note'], rows: [['', '', ''], ['', '', '']] } },
  section: { title: 'Section name', body: 'What this section proves' },
}

export function slideFrom(fields, id) {
  const { layout: given, ...rest } = fields
  const layout = given || 'action'
  const base = DEFAULTS[layout]
  return { layout, title: '', body: '', notes: '', source: '', ...structuredClone(base), ...structuredClone(rest), id }
}

const SHOWS = { title: ['body'], section: ['body', 'source'], action: ['body', 'source'], chart: ['body', 'chart', 'source'], twoColumn: ['columns', 'source'], table: ['table', 'source'] }
const linesOf = text => (text || '').split('\n').map(l => l.trim()).filter(Boolean)
const AS_LINES = {
  body: s => linesOf(s.body),
  source: s => linesOf(s.source),
  chart: s => s.chart ? [s.chart.label, ...s.chart.series.map(p => `${p.label}: ${chartValues(s)(p.value)}`)].filter(Boolean) : [],
  columns: s => (s.columns ?? []).flatMap(c => [c.heading, ...linesOf(c.text)]).filter(Boolean),
  table: s => s.table ? [s.table.columns, ...s.table.rows].filter(r => r.some(Boolean)).map(r => r.join(' | ')) : [],
}
const CLEARED = { body: '', source: '', chart: undefined, columns: undefined, table: undefined }
const placeholder = (slide, field) => JSON.stringify(slide[field]) === JSON.stringify(DEFAULTS[slide.layout]?.[field])

export const CHART_POINTS = 200
export const chartPoints = chart => chart?.series ?? []

function columnsFrom(lines) {
  const half = Math.ceil(lines.length / 2)
  return [{ heading: '', text: lines.slice(0, half).join('\n') }, { heading: '', text: lines.slice(half).join('\n') }]
}

function tableFrom(lines) {
  const rows = lines.map(l => l.split(' | '))
  const width = Math.max(...rows.map(r => r.length))
  return { columns: Array(width).fill(''), rows: rows.map(r => [...r, ...Array(width - r.length).fill('')]) }
}

export function changeLayout(slide, layout) {
  if (slide.layout === layout) return slide
  const from = SHOWS[slide.layout] ?? SHOWS.action
  const to = SHOWS[layout]
  const leaving = from.filter(f => !to.includes(f))
  const moved = leaving.filter(f => !placeholder(slide, f)).flatMap(f => AS_LINES[f](slide))
  const next = { ...slide, layout }
  for (const f of leaving) next[f] = CLEARED[f]
  if (to.includes('body')) next.body = [...linesOf(slide.body), ...moved].join('\n')
  if (layout === 'twoColumn') next.columns = columnsFrom(moved)
  if (layout === 'table') next.table = moved.length ? tableFrom(moved) : structuredClone(DEFAULTS.table.table)
  if (layout === 'chart' && !next.chart) next.chart = structuredClone(DEFAULTS.chart.chart)
  for (const f of Object.keys(CLEARED)) if (next[f] === undefined) delete next[f]
  return next
}

export const slidesKey = slides => JSON.stringify(slides)
export const versionsOf = deck => deck.versions ?? []
export const isDirty = deck => !!versionsOf(deck).length && slidesKey(deck.slides) !== slidesKey(versionsOf(deck)[0].slides)

export const coverTitle = slides => (slides[0]?.layout === 'title' && slides[0].title.trim()) || ''

export function newDeckDoc({ id, template, title, me, at, place = {}, newId, history = true }) {
  const slides = template.slides.map(s => slideFrom(s, newId()))
  if (title && slides[0]?.layout === 'title') slides[0].title = title
  return {
    id, kind: 'deck', title: title || coverTitle(slides) || 'Untitled deck', autoTitle: !title, template: template.id,
    owner: me, pinned: false, body: [], ...place, updatedAt: at, updatedBy: me, slides,
    ...(history ? { versions: [{ n: 1, at, by: me, note: `Created from ${template.name}`, slides }] } : {}),
  }
}

export function withVersion(deck, { note, by, at }) {
  const versions = versionsOf(deck)
  const n = (versions[0]?.n || 0) + 1
  return { versions: [{ n, at, by, note, slides: deck.slides }, ...versions], updatedAt: at, updatedBy: by }
}

export function restoredTo(deck, n, { by, at }) {
  const version = versionsOf(deck).find(v => v.n === n)
  if (!version) return null
  return { slides: version.slides, ...withVersion({ ...deck, slides: version.slides }, { note: `Restored version ${n}`, by, at }) }
}

export const withSlide = (slides, id, changes) => slides.map(s => s.id === id ? { ...s, ...changes } : s)
export const withColumn = (columns, index, changes) => columns.map((c, i) => i === index ? { ...c, ...changes } : c)
export const withCell = ({ columns, rows }, row, column, value) => ({ columns, rows: rows.map((r, i) => i === row ? r.map((v, j) => j === column ? value : v) : r) })
export const withHeading = ({ columns, rows }, column, value) => ({ columns: columns.map((v, j) => j === column ? value : v), rows })
export const numericColumns = ({ columns, rows }) => columns.map((_, c) => rows.some(r => r[c]) && rows.every(r => !r[c] || /^[\d.,%\s-]+$/.test(r[c])))

const slideText = s => [s.title, s.body, s.source, s.chart?.label, ...(s.columns ?? []).flatMap(c => [c.heading, c.text]), ...(s.table ? [...s.table.columns, ...s.table.rows.flat()] : [])]
const count = (text, pattern) => text.match(pattern)?.length ?? 0

export function numberLocale(slide) {
  let dot = 0, comma = 0
  for (const text of slideText(slide)) {
    if (!text) continue
    dot += count(text, /\d\.\d{1,2}(?!\d)/g) + count(text, /\d,\d{3}(?!\d)/g)
    comma += count(text, /\d,\d{1,2}(?!\d)/g) + count(text, /\d\.\d{3}(?!\d)/g)
  }
  return dot > comma ? 'en-US' : 'vi-VN'
}

const UNIT_BEFORE = /^[$£€¥]$/
const UNIT_HUGS = /^([%‰°]|[kKMB]$)/

function withUnit(number, unit) {
  const mark = (unit || '').trim()
  if (!mark) return number
  if (UNIT_BEFORE.test(mark)) return number.startsWith('-') ? '-' + mark + number.slice(1) : mark + number
  return UNIT_HUGS.test(mark) ? number + mark : number + '\u00a0' + mark
}

export const chartValueText = (value, unit, locale) => withUnit(value.toLocaleString(locale), unit)

export function chartValues(slide) {
  const locale = numberLocale(slide)
  return value => chartValueText(value, slide.chart?.unit, locale)
}

export function chartNumbers(slide) {
  const locale = numberLocale(slide)
  return value => value.toLocaleString(locale)
}
