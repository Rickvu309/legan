// Deck slides and versions as plain data, with no app imports, so Node tests can use them.
// A deck is a document of kind 'deck' with `slides` and `versions` (newest first, each a full copy of the slides).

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
    chart: { label: 'Metric', unit: '', series: [{ label: '2024', value: 40 }, { label: '2025', value: 55 }, { label: '2026', value: 70 }] },
  },
  twoColumn: { title: 'Compare two options in one sentence', columns: [{ heading: 'Option A', text: 'Point' }, { heading: 'Option B', text: 'Point' }] },
  table: { title: 'What the table proves', table: { columns: ['Item', 'Value', 'Note'], rows: [['', '', ''], ['', '', '']] } },
  section: { title: 'Section name', body: 'What this section proves' },
}

// Every slide carries the same base fields so the renderer and the editor never check for missing keys.
export function slideFrom(fields, id) {
  const { layout: given, ...rest } = fields
  const layout = given || 'action'
  const base = DEFAULTS[layout]
  return { layout, title: '', body: '', notes: '', source: '', ...structuredClone(base), ...structuredClone(rest), id }
}

// Switching layout keeps the title, the notes, the source and any text that still fits.
export function changeLayout(slide, layout) {
  const base = structuredClone(DEFAULTS[layout])
  const next = { ...slide, layout }
  if (layout === 'chart' && !slide.chart) next.chart = base.chart
  if (layout === 'twoColumn' && !slide.columns) {
    const lines = slide.body.split('\n').filter(Boolean)
    const half = Math.ceil(lines.length / 2)
    next.columns = lines.length > 1
      ? [{ heading: 'Option A', text: lines.slice(0, half).join('\n') }, { heading: 'Option B', text: lines.slice(half).join('\n') }]
      : base.columns
  }
  if (layout === 'table' && !slide.table) next.table = base.table
  if (['action', 'title', 'section', 'chart'].includes(layout) && !slide.body && slide.columns) {
    next.body = slide.columns.map(c => c.text).join('\n')
  }
  return next
}

export const slidesKey = slides => JSON.stringify(slides)
export const isDirty = deck => !!deck.versions.length && slidesKey(deck.slides) !== slidesKey(deck.versions[0].slides)

// A deck created without a name follows its cover slide until someone renames it.
export const coverTitle = slides => (slides[0]?.layout === 'title' && slides[0].title.trim()) || ''

export function newDeckDoc({ id, template, title, me, at, place = {}, newId }) {
  const slides = template.slides.map(s => slideFrom(s, newId()))
  if (title && slides[0]?.layout === 'title') slides[0].title = title
  return {
    id, kind: 'deck', title: title || coverTitle(slides) || 'Untitled deck', autoTitle: !title, template: template.id,
    owner: me, pinned: false, body: [], ...place, updatedAt: at, updatedBy: me, slides,
    versions: [{ n: 1, at, by: me, note: `Created from ${template.name}`, slides }],
  }
}

// Saving a version records the slides as they are now.
export function withVersion(deck, { note, by, at }) {
  const n = (deck.versions[0]?.n || 0) + 1
  return { versions: [{ n, at, by, note, slides: deck.slides }, ...deck.versions], updatedAt: at, updatedBy: by }
}

// Restoring puts a version's slides back and saves that as a new version, so the restore can be undone from history.
export function restoredTo(deck, n, { by, at }) {
  const version = deck.versions.find(v => v.n === n)
  if (!version) return null
  return { slides: version.slides, ...withVersion({ ...deck, slides: version.slides }, { note: `Restored version ${n}`, by, at }) }
}
