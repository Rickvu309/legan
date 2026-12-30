import type { DeckVersion, Doc, Slide } from '../../../../../shared/index.ts'
import { available } from '../../../lib/available.ts'
import { getState, uid, update, type AppState } from '../../../lib/store.ts'
import { savedTitle, titleOnRestore } from './historyRows.ts'
import { whenText } from './calendar.ts'
import { coverTitle, newDeckDoc, restoredTo, slideFrom, slidesKey, versionsOf, withVersion } from './deckSlides.ts'

export { LAYOUTS, changeLayout, coverTitle, isDirty, layoutDrops, layoutLabel, slidesKey, versionsOf } from './deckSlides.ts'

export const makeSlide = (fields: Partial<Slide> = {}) => slideFrom(fields, uid('slide'))
export const cloneSlides = (slides: Slide[]) => slides.map(s => ({ ...structuredClone(s), id: uid('slide') }))

export function nowIso() {
  if (!available('demoCalendar')) return new Date().toISOString()
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `2026-12-16T${pad(d.getHours())}:${pad(d.getMinutes())}:00`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function formatTime(iso: string) {
  const [h, m] = iso.slice(11, 16).split(':').map(Number) as [number, number]
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export function formatWhen(iso: string | null | undefined) {
  if (!iso) return ''
  if (!available('demoCalendar')) return Date.parse(iso) ? whenText(Date.parse(iso), Date.now()) : ''
  if (iso.startsWith('2026-12-16')) return 'Today, ' + formatTime(iso)
  if (iso.startsWith('2026-12-15')) return 'Yesterday, ' + formatTime(iso)
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`
}

export const deckProject = (deck: Pick<Doc, 'project'>, state: AppState) => state.projects.find(p => p.id === deck.project) ?? null

export const isDeck = (doc: Pick<Doc, 'kind'> | null | undefined) => doc?.kind === 'deck'
export const getDeck = (id: string) => getState().documents.find(d => d.id === id && isDeck(d))

export function writeDeck(id: string, changes: Partial<Doc> | ((d: Doc) => Partial<Doc>)) {
  update(s => ({ documents: s.documents.map(d => d.id === id && isDeck(d) ? { ...d, ...(typeof changes === 'function' ? changes(d) : changes) } : d) }))
}

export function setSlides(id: string, slides: Slide[]) {
  const deck = getDeck(id)
  const title = deck?.autoTitle ? { title: coverTitle(slides) || 'Untitled deck' } : {}
  writeDeck(id, { slides, ...title, updatedAt: nowIso(), ...(available('localDocuments') ? { updatedBy: getState().session.me } : {}) })
}

const keepsAutosave = (deck: Doc) => {
  const top = versionsOf(deck)[0]
  return top?.kept === false && (top.title ?? deck.title) === deck.title && slidesKey(top.slides) === slidesKey(deck.slides)
}

export function saveVersion(id: string, note: string, by = getState().session.me) {
  writeDeck(id, d => keepsAutosave(d) ? { versions: [{ ...versionsOf(d)[0] as DeckVersion, title: d.title, kept: true, note }, ...versionsOf(d).slice(1)] } : withVersion(d, { note, by, at: nowIso() }))
  return versionsOf(getDeck(id)!)[0]!.n
}

export function restoreVersion(id: string, n: number, title?: string) {
  const deck = getDeck(id)
  const version = deck && versionsOf(deck).find(v => v.n === n)
  if (!deck || !version) return null
  const by = getState().session.me
  const at = nowIso()
  const restoredTitle = title ?? titleOnRestore(version, deck.title)
  const current = versionsOf(deck).find(v => v.applied !== false)
  const keep = restoredTitle !== deck.title && (savedTitle(current) !== deck.title || slidesKey(current?.slides) !== slidesKey(deck.slides))
  const previous = keep ? { ...deck, ...withVersion(deck, { note: '', by, at }) } : deck
  const next = restoredTo(previous, n, { by, at }, restoredTitle)!
  writeDeck(id, next)
  return { next: next.versions[0]!.n, previous: deck.slides }
}

export function createDeck({ title, template, place = {}, at = nowIso() }: { title?: string; template?: string; place?: Partial<Doc>; at?: string }) {
  const state = getState()
  const tpl = state.deckTemplates.find(t => t.id === template) || state.deckTemplates[0]
  const deck = newDeckDoc({ id: uid('deck'), template: tpl!, title, me: state.session.me, at, place, newId: () => uid('slide'), history: available('localDocuments') })
  update(s => ({ documents: [deck, ...s.documents] }))
  return deck.id
}

export function issuesBehind({ id, issue, project, copiedFor = [] }: Pick<Doc, 'id' | 'issue' | 'project' | 'copiedFor'>): Pick<Doc, 'copiedFor'> {
  const holders = issue || project ? [] : getState().issues.filter(one => one.document === id).map(one => one.id)
  const behind = [...new Set([...(issue ? [issue] : []), ...copiedFor, ...holders])]
  return behind.length ? { copiedFor: behind } : {}
}

export function duplicateDeck(deck: Doc, { id, title, place = {} }: { id: string; title: string; place?: Partial<Doc> }) {
  const me = getState().session.me
  const slides = deck.slides && cloneSlides(deck.slides)
  const copy = {
    ...deck, ...place, id, title, autoTitle: false, owner: me, pinned: false, sample: undefined, issue: undefined, web: undefined, agentWords: undefined, ...issuesBehind(deck), slides, updatedAt: nowIso(), updatedBy: me,
    versions: available('localDocuments') && slides ? [{ n: 1, at: nowIso(), by: me, note: 'Duplicated from ' + deck.title, title, slides }] : undefined,
  }
  update(s => ({ documents: [copy, ...s.documents] }))
  return id
}

export const SLIDE_SUGGESTIONS = ['Sharpen the action title', 'Add a source footnote', 'Make it shorter', 'Turn the points into a chart']
export const DECK_SUGGESTIONS = ['Make every title an action title', 'Add missing source footnotes', 'Tighten the deck to one message per slide']
export const DRAFT_SUGGESTION = 'Draft the rest of the deck'

export function suggestionsFor(scope: string, slide: Slide | null | undefined, count: number) {
  const draft = count <= 2 ? [DRAFT_SUGGESTION] : []
  if (scope === 'deck') return [...draft, ...DECK_SUGGESTIONS]
  if (slide?.layout === 'title') return [...draft, 'Make the title shorter']
  return [...draft, ...SLIDE_SUGGESTIONS]
}

const SHARPER: Record<string, string> = {
  'rt-3': 'Thị trường đủ lớn và đang dịch chuyển sang kênh hiện đại',
  'rt-8': 'Đề xuất HĐQT phê duyệt 180 tỷ đồng để thí điểm 40 cửa hàng trong quý 1/2027',
  'rt-2': 'Bán lẻ tiện lợi tại TP.HCM và Hà Nội là con đường nhanh nhất để Phúc An đạt 320 cửa hàng vào 2027',
  'rt-5': 'Cửa hàng tiện lợi cho biên EBITDA gấp đôi và mở nhanh gấp ba so với siêu thị mini',
  'rt-7': 'Ba giai đoạn có điểm dừng rõ ràng giúp giới hạn rủi ro ở mức 180 tỷ đồng',
  'dd-6': 'Ba điều kiện tiên quyết giúp giảm rủi ro tập trung khách hàng trước khi ký hợp đồng',
}
const GENERIC_SOURCE = 'Nguồn: Tài liệu dự án; phân tích của Legan'
const short = (line: string) => line.split(/[,;:]/)[0]!.trim()

function editSlide(slide: Slide, prompt: string, scope: string): Slide {
  const p = prompt.toLowerCase()
  const next = structuredClone(slide)
  if (/source|footnote|nguồn/.test(p)) {
    if (slide.layout !== 'title' && slide.layout !== 'section' && !slide.source) next.source = GENERIC_SOURCE
    return next
  }
  if (/short|concise|tight|ngắn/.test(p)) {
    if (slide.layout === 'title' || slide.layout === 'section') {
      const words = slide.title.split(/\s+/).filter(Boolean)
      const cut = short(slide.title.split(/\s[–-]\s/)[0]!)
      next.title = cut.length < slide.title.trim().length ? cut : words.length > 6 ? words.slice(0, 6).join(' ') : slide.title
      return next
    }
    if (slide.body.includes('\n')) next.body = slide.body.split('\n').slice(0, 3).map(short).join('\n')
    if (slide.columns) next.columns = slide.columns.map(c => ({ ...c, text: c.text.split('\n').slice(0, 3).join('\n') }))
    if (scope === 'deck' && SHARPER[slide.id]) next.title = SHARPER[slide.id] as string
    return next
  }
  if (/chart|biểu đồ/.test(p) && slide.layout === 'action') {
    const lines = slide.body.split('\n').filter(Boolean)
    const series = lines.flatMap(line => {
      const number = line.match(/\d+(?:[.,]\d+)?/)?.[0]
      return number ? [{ label: short(line).split(' ').slice(0, 3).join(' '), value: Number(number.replace(',', '.')) }] : []
    })
    return { ...next, layout: 'chart', body: lines[0] || '', chart: { label: 'Giá trị theo từng ý chính', unit: '', series } }
  }
  if (SHARPER[slide.id]) next.title = SHARPER[slide.id] as string
  else if (slide.layout === 'action' && slide.body) next.title = slide.body.split('\n')[0] ?? ''
  return next
}

type Ask = { scope: string; slideId?: string | null | undefined; prompt: string }

export function proposeEdit(slides: Slide[], { scope, slideId, prompt }: Ask) {
  if (/draft|outline|the rest|storyline|dàn ý|phác thảo/.test(prompt.toLowerCase())) return proposeOutline(slides, { slideId, prompt })
  const next = slides.map(s => (scope === 'deck' || s.id === slideId) ? editSlide(s, prompt, scope) : s)
  const changes = next.flatMap((after, i) => slidesKey([after]) !== slidesKey([slides[i]]) ? [{ before: slides[i], after, index: i }] : [])
  return { scope, slideId, prompt, slides: next, changes }
}

function proposeOutline(slides: Slide[], { slideId, prompt }: Omit<Ask, 'scope'>) {
  const tpl = getState().deckTemplates.find(t => t.id === 'storyline') || getState().deckTemplates[0]
  const rest = tpl!.slides.filter(s => s.layout !== 'title')
  const added = rest.map(s => makeSlide({ ...s, notes: 'Legan drafted this slide from the storyline. Write your content into it.' }))
  const next = [...slides, ...added]
  return { scope: 'deck', slideId, prompt, slides: next, changes: added.map((after, i) => ({ before: null, after, index: slides.length + i })) }
}
