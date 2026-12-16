// Decks: documents of kind 'deck', drawn slide by slide with SlideView. Slide layouts, edits and versions.
import { getState, uid, update } from '../../../lib/store.js'
import { coverTitle, newDeckDoc, restoredTo, slideFrom, slidesKey, withVersion } from './deckSlides.js'

export { LAYOUTS, changeLayout, coverTitle, isDirty, layoutLabel, slidesKey } from './deckSlides.js'

export const makeSlide = (fields = {}) => slideFrom(fields, uid('slide'))
export const cloneSlides = slides => slides.map(s => ({ ...structuredClone(s), id: uid('slide') }))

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

export function setSlides(id, slides) {
  const deck = getDeck(id)
  const title = deck?.autoTitle ? { title: coverTitle(slides) || 'Untitled deck' } : {}
  writeDeck(id, { slides, ...title, updatedAt: nowIso(), updatedBy: getState().session.me })
}

export function saveVersion(id, note, by = getState().session.me) {
  writeDeck(id, d => withVersion(d, { note, by, at: nowIso() }))
  return getDeck(id).versions[0].n
}

export function restoreVersion(id, n) {
  const deck = getDeck(id)
  const next = deck && restoredTo(deck, n, { by: getState().session.me, at: nowIso() })
  if (!next) return null
  writeDeck(id, next)
  return { next: next.versions[0].n, previous: deck.slides }
}

// A new deck starts from a template's slides. `place` gives the document's project, team and visibility.
// Asking Legan to build or revise it is an agent session on an issue (see documentWork.js), not a step here.
export function createDeck({ title, template, place = {}, at = nowIso() }) {
  const state = getState()
  const tpl = state.deckTemplates.find(t => t.id === template) || state.deckTemplates[0]
  const deck = newDeckDoc({ id: uid('deck'), template: tpl, title, me: state.session.me, at, place, newId: () => uid('slide') })
  update(s => ({ documents: [deck, ...s.documents] }))
  return deck.id
}

// A copy keeps the slides and starts its own history.
export function duplicateDeck(deck, { id, title, place = {} }) {
  const me = getState().session.me
  const slides = cloneSlides(deck.slides)
  const copy = {
    ...deck, ...place, id, title, autoTitle: false, owner: me, pinned: false, issue: undefined, slides, updatedAt: nowIso(), updatedBy: me,
    versions: [{ n: 1, at: nowIso(), by: me, note: 'Duplicated from ' + deck.title, slides }],
  }
  update(s => ({ documents: [copy, ...s.documents] }))
  return id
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
