// Decks: documents of kind 'deck', drawn slide by slide with SlideView. Slide layouts, edits and versions.
import { getState, uid, update } from '../../../lib/store.js'

export const LAYOUTS = [
  { id: 'title', label: 'Title', icon: 'dkLayoutTitle', hint: 'Deck title and subtitle' },
  { id: 'action', label: 'Action title', icon: 'dkLayoutAction', hint: 'One message and its support' },
  { id: 'chart', label: 'Chart', icon: 'dkLayoutChart', hint: 'Bar chart with a takeaway' },
  { id: 'twoColumn', label: 'Two columns', icon: 'dkLayoutColumns', hint: 'Compare two options' },
  { id: 'table', label: 'Table', icon: 'dkLayoutTable', hint: 'Rows and columns of facts' },
  { id: 'section', label: 'Section', icon: 'dkLayoutSection', hint: 'Divider between chapters' },
]
export const layoutLabel = id => LAYOUTS.find(l => l.id === id)?.label || 'Slide'

export const BUILD_STEPS = ['Reading the brief', 'Reading project files', 'Writing the storyline', 'Drafting slides', 'Checking sources']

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
export function makeSlide(fields = {}) {
  const layout = fields.layout || 'action'
  const base = DEFAULTS[layout]
  return {
    id: uid('slide'), layout, title: '', body: '', notes: '', source: '',
    ...structuredClone(base), ...structuredClone(fields), layout, id: uid('slide'),
  }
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

export const cloneSlides = slides => slides.map(s => ({ ...structuredClone(s), id: uid('slide') }))
export const slidesKey = slides => JSON.stringify(slides)
export const isDirty = deck => !!deck.versions.length && slidesKey(deck.slides) !== slidesKey(deck.versions[0].slides)

export function nowIso() {
  const d = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `2026-12-16T${pad(d.getHours())}:${pad(d.getMinutes())}:00`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function formatTime(iso) {
  const [h, m] = iso.slice(11, 16).split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
// The demo's today is Dec 16, 2026.
export function formatWhen(iso) {
  if (!iso) return ''
  if (iso.startsWith('2026-12-16')) return 'Today, ' + formatTime(iso)
  if (iso.startsWith('2026-12-15')) return 'Yesterday, ' + formatTime(iso)
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`
}
export const formatDay = iso => iso.startsWith('2026-12-16') ? 'Today' : iso.startsWith('2026-12-15') ? 'Yesterday' : `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`

// A deck's project is a projects id and its issue an issues id.
export const deckProject = (deck, state) => state.projects.find(p => p.id === deck.project) ?? null

/* ---------- store writes ---------- */

export const isDeck = doc => doc?.kind === 'deck'
export const getDeck = id => getState().documents.find(d => d.id === id && isDeck(d))

export function writeDeck(id, changes) {
  update(s => ({ documents: s.documents.map(d => d.id === id && isDeck(d) ? { ...d, ...(typeof changes === 'function' ? changes(d) : changes) } : d) }))
}

// A deck created without a name follows its cover slide until someone renames it.
export const coverTitle = slides => (slides[0]?.layout === 'title' && slides[0].title.trim()) || ''

export function setSlides(id, slides) {
  const deck = getDeck(id)
  const title = deck?.autoTitle ? { title: coverTitle(slides) || 'Untitled deck' } : {}
  writeDeck(id, { slides, ...title, updatedAt: nowIso(), updatedBy: getState().session.me })
}

export function saveVersion(id, note, by = getState().session.me) {
  writeDeck(id, d => {
    const n = (d.versions[0]?.n || 0) + 1
    return { versions: [{ n, at: nowIso(), by, note, slides: d.slides }, ...d.versions], updatedAt: nowIso(), updatedBy: by }
  })
  return getDeck(id).versions[0].n
}

export function restoreVersion(id, n) {
  const deck = getDeck(id)
  const version = deck.versions.find(v => v.n === n)
  if (!version) return null
  const previous = deck.slides
  writeDeck(id, { slides: version.slides })
  const next = saveVersion(id, `Restored version ${n}`)
  return { next, previous }
}

export function createDeck({ title, template, project, issue, prompt }) {
  const state = getState()
  const tpl = state.deckTemplates.find(t => t.id === template) || state.deckTemplates[0]
  const id = uid('deck')
  const me = state.session.me
  const building = !!prompt
  const slides = building ? [] : tpl.slides.map(s => makeSlide(s))
  if (!building && title && slides[0]?.layout === 'title') slides[0].title = title
  const autoTitle = !building && !title
  const deck = {
    id, kind: 'deck', title: title || (building ? titleFromPrompt(prompt) : coverTitle(slides) || 'Untitled deck'), autoTitle, template: tpl.id,
    project, issue, status: building ? 'building' : 'ready',
    build: building ? { step: 0, prompt } : undefined,
    updatedAt: nowIso(), updatedBy: building ? 'legan' : me, slides,
    versions: building ? [] : [{ n: 1, at: nowIso(), by: me, note: `Created from ${tpl.name}`, slides }],
  }
  update(s => ({ documents: [deck, ...s.documents] }))
  if (building) runBuild(id)
  return id
}

function titleFromPrompt(prompt) {
  const text = prompt.trim().replace(/\s+/g, ' ')
  return text.length > 60 ? text.slice(0, 57).trimEnd() + '...' : text
}

// Simulated Legan run: one step at a time, then a storyline drafted from the template.
const timers = new Map()
export function runBuild(id, { stepMs = 450 } = {}) {
  clearTimeout(timers.get(id))
  const tick = () => {
    const deck = getDeck(id)
    if (!deck || deck.status !== 'building') return
    const step = deck.build.step + 1
    if (step < BUILD_STEPS.length) {
      writeDeck(id, { build: { ...deck.build, step } })
      timers.set(id, setTimeout(tick, stepMs))
      return
    }
    const tpl = getState().deckTemplates.find(t => t.id === deck.template) || getState().deckTemplates[0]
    const slides = draftFromTemplate(tpl, deck)
    writeDeck(id, {
      status: 'ready', slides, build: undefined, updatedAt: nowIso(), updatedBy: 'legan',
      versions: [{ n: 1, at: nowIso(), by: 'legan', note: 'First draft from your prompt', slides }],
    })
  }
  timers.set(id, setTimeout(tick, stepMs))
}

export function stopBuild(id) {
  clearTimeout(timers.get(id))
  writeDeck(id, d => ({ status: 'failed', build: { ...d.build, error: 'You stopped this build. Nothing was written.' } }))
}

export function retryBuild(id) {
  writeDeck(id, d => ({ status: 'building', build: { prompt: d.build?.prompt || '', step: 0 } }))
  runBuild(id)
}

function draftFromTemplate(tpl, deck) {
  return tpl.slides.map((s, i) => makeSlide({
    ...s,
    title: i === 0 ? deck.title : s.title,
    body: i === 0 ? [deckProject(deck, getState())?.name, 'Draft by Legan', 'December 2026'].filter(Boolean).join('\n') : s.body,
    notes: i === 0 ? 'Drafted from: ' + (deck.build?.prompt || '') : '',
  }))
}

/* ---------- Ask Legan (simulated) ---------- */

export const SLIDE_SUGGESTIONS = ['Sharpen the action title', 'Add a source footnote', 'Make it shorter', 'Turn the points into a chart']
export const DECK_SUGGESTIONS = ['Make every title an action title', 'Add missing source footnotes', 'Tighten the deck to one message per slide']
export const DRAFT_SUGGESTION = 'Draft the rest of the deck'

// A deck that is only a cover gets the outline first; a title slide has no points, chart or footnote to edit.
export function suggestionsFor(scope, slide, count) {
  const draft = count <= 2 ? [DRAFT_SUGGESTION] : []
  if (scope === 'deck') return [...draft, ...DECK_SUGGESTIONS]
  if (slide?.layout === 'title') return [...draft, 'Make the title shorter']
  return [...draft, ...SLIDE_SUGGESTIONS]
}

const SHARPER = {
  'rt-3': 'Thị trường đủ lớn và đang dịch chuyển sang kênh hiện đại',
  'rt-8': 'Đề xuất HĐQT phê duyệt 180 tỷ đồng để thí điểm 40 cửa hàng trong quý 1/2027',
  'rt-2': 'Bán lẻ tiện lợi tại TP.HCM và Hà Nội là con đường nhanh nhất để Phúc An đạt 320 cửa hàng vào 2027',
  'rt-5': 'Cửa hàng tiện lợi cho biên EBITDA gấp đôi và mở nhanh gấp ba so với siêu thị mini',
  'rt-7': 'Ba giai đoạn có điểm dừng rõ ràng giúp giới hạn rủi ro ở mức 180 tỷ đồng',
  'dd-6': 'Ba điều kiện tiên quyết giúp giảm rủi ro tập trung khách hàng trước khi ký hợp đồng',
}
const GENERIC_SOURCE = 'Nguồn: Tài liệu dự án; phân tích của Legan'
const short = line => line.split(/[,;:]/)[0].trim()

function editSlide(slide, prompt, scope) {
  const p = prompt.toLowerCase()
  const next = structuredClone(slide)
  if (/source|footnote|nguồn/.test(p)) {
    if (slide.layout !== 'title' && slide.layout !== 'section' && !slide.source) next.source = GENERIC_SOURCE
    return next
  }
  if (/short|concise|tight|ngắn/.test(p)) {
    if (slide.layout === 'title' || slide.layout === 'section') {
      const words = slide.title.split(/\s+/).filter(Boolean)
      const cut = short(slide.title.split(/\s[–-]\s/)[0])
      next.title = cut.length < slide.title.trim().length ? cut : words.length > 6 ? words.slice(0, 6).join(' ') : slide.title
      return next
    }
    if (slide.body.includes('\n')) next.body = slide.body.split('\n').slice(0, 3).map(short).join('\n')
    if (slide.columns) next.columns = slide.columns.map(c => ({ ...c, text: c.text.split('\n').slice(0, 3).join('\n') }))
    if (scope === 'deck' && SHARPER[slide.id]) next.title = SHARPER[slide.id]
    return next
  }
  if (/chart|biểu đồ/.test(p) && slide.layout === 'action') {
    const lines = slide.body.split('\n').filter(Boolean)
    const series = lines.map((line, i) => ({ label: short(line).split(' ').slice(0, 3).join(' '), value: Number(line.match(/\d+(?:[.,]\d+)?/)?.[0].replace(',', '.')) || (i + 1) * 10 }))
    return { ...next, layout: 'chart', body: lines[0] || '', chart: { label: 'Giá trị theo từng ý chính', unit: '', series } }
  }
  if (SHARPER[slide.id]) next.title = SHARPER[slide.id]
  else if (slide.layout === 'action' && slide.body) next.title = slide.body.split('\n')[0]
  return next
}

// Returns the slides Legan proposes and the pairs that changed, so the editor can show a before and after.
// A new slide has no before.
export function proposeEdit(slides, { scope, slideId, prompt }) {
  if (/draft|outline|the rest|storyline|dàn ý|phác thảo/.test(prompt.toLowerCase())) return proposeOutline(slides, { slideId, prompt })
  const next = slides.map(s => (scope === 'deck' || s.id === slideId) ? editSlide(s, prompt, scope) : s)
  const changes = next.flatMap((after, i) => slidesKey([after]) !== slidesKey([slides[i]]) ? [{ before: slides[i], after, index: i }] : [])
  return { scope, slideId, prompt, slides: next, changes }
}

// The consulting storyline after the cover: answer, section, evidence and the ask, for you to fill in.
function proposeOutline(slides, { slideId, prompt }) {
  const tpl = getState().deckTemplates.find(t => t.id === 'storyline') || getState().deckTemplates[0]
  const rest = tpl.slides.filter(s => s.layout !== 'title')
  const added = rest.map(s => makeSlide({ ...s, notes: 'Legan drafted this slide from the storyline. Replace the placeholder text with your content.' }))
  const next = [...slides, ...added]
  return { scope: 'deck', slideId, prompt, slides: next, changes: added.map((after, i) => ({ before: null, after, index: slides.length + i })) }
}
