import type { Doc, DocumentVersion, PaintedDeck, PaintedSlide, SlideEdit, SlideEditResult } from '../../../../../shared/index.ts'
import { update } from '../../store.ts'
import sample from './paintedSample.json' with { type: 'json' }

export const paintedSample = sample as PaintedDeck

type Answer = { status?: number; body?: unknown; file?: string; wait?: Promise<unknown> }

export function serve(answers: Record<string, (sent?: unknown) => Answer>) {
  const real = globalThis.fetch
  const asked: string[] = []
  globalThis.fetch = async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const { pathname, search } = new URL(String(url), location.origin)
    if (!pathname.startsWith('/api/')) return real(url, init)
    const path = pathname.slice('/api'.length) + search
    asked.push(`${init.method ?? 'GET'} ${path}`)
    const { status = 200, body = { error: { code: 'not_found', message: 'Not in this stand-in' } }, file, wait } = answers[path]?.(typeof init.body === 'string' ? JSON.parse(init.body) : undefined) ?? { status: 404 }
    await wait
    if (file) return new Response(new Blob(['deck']), { status, headers: { 'content-disposition': `attachment; filename="${file}"` } })
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  return { asked, restore: () => { globalThis.fetch = real } }
}

export function paintedDoc(id: string): Doc {
  return {
    id, kind: 'deck', title: paintedSample.slides[0]!.title, autoTitle: false, owner: null, pinned: false, draft: false, team: 'mkt', project: 'q1-launch', issue: null,
    createdBy: 'legan', updatedBy: 'legan', updatedAt: '2026-12-16T09:40:00.000Z', design: { format: 'airdesign-1', fold: {} },
  }
}

export const paintedVersion = (id: string, n: number, more: Partial<DocumentVersion> = {}) => ({
  id: `ver_${id}_${n}`, document: id, n, kind: 'deck', reason: 'agent', by: 'legan', run: `run-${n}`, restoredFrom: null, applied: true, rev: n, at: `2026-12-16T09:${10 + n * 10}:00.000Z`, ...more,
}) as DocumentVersion

export function addPaintedDeck(id: string, versions = [paintedVersion(id, 1)]) {
  update(s => ({ documents: [paintedDoc(id), ...s.documents], documentVersions: [...versions, ...(s.documentVersions ?? [])] }))
}

export const loadDemoDeck = async () => (await import('./mekongDeck.json', { with: { type: 'json' } })).default as PaintedDeck

export function serveDemoDeck() {
  const real = globalThis.fetch
  globalThis.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
    if (!String(url instanceof Request ? url.url : url).endsWith('/api/documents/mekong-dd-view/slides')) return real(url, init)
    return Response.json(await loadDemoDeck())
  }
  return () => { globalThis.fetch = real }
}

const layersOf = (page: Document) => [...page.querySelectorAll<HTMLElement>('[data-node]')]
const linesOf = (layer: HTMLElement) => [...layer.querySelectorAll<HTMLElement>(':scope > [data-line]')]

function withTexts(slide: PaintedSlide): PaintedSlide {
  const page = new DOMParser().parseFromString(slide.html, 'text/html')
  const texts = layersOf(page).flatMap(layer => {
    const text = linesOf(layer).map(line => line.textContent.trim()).join(' ')
    return text && !/^\d+$/.test(text) ? [{ node: layer.dataset['node']!, text, ...(text === slide.title && { title: true }) }] : []
  })
  return { ...slide, texts }
}

let ruler: CanvasRenderingContext2D | null = null

function wrapped(text: string, run: HTMLElement, width: number) {
  ruler ??= document.createElement('canvas').getContext('2d')!
  const { fontWeight, fontSize, fontFamily, letterSpacing } = run.style
  ruler.font = `${fontWeight} ${fontSize} ${fontFamily}`
  ruler.letterSpacing = letterSpacing || '0px'
  return text.split('\n').flatMap(paragraph => {
    const lines = ['']
    for (const word of paragraph.split(' ')) {
      const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word
      if (lines.at(-1) && ruler!.measureText(next).width > width) lines.push(word)
      else lines[lines.length - 1] = next
    }
    return lines
  })
}

function painted(slide: PaintedSlide, node: string, text: string): PaintedSlide {
  const page = new DOMParser().parseFromString(slide.html, 'text/html')
  const layer = layersOf(page).find(l => l.dataset['node'] === node)!
  const [line, ...rest] = linesOf(layer) as [HTMLElement, ...HTMLElement[]]
  const run = [...line.querySelectorAll('span')].at(-1)!
  const pitch = parseFloat(line.style.height)
  const top = parseFloat(line.style.top)
  const rows = wrapped(text, run, parseFloat(line.style.width))
  for (const old of rest) old.remove()
  rows.forEach((words, i) => {
    const row = line.cloneNode() as HTMLElement
    const span = run.cloneNode() as HTMLElement
    span.textContent = words
    row.append(span)
    row.style.top = top + i * pitch + 'px'
    layer.append(row)
  })
  line.remove()
  const over = top + rows.length * pitch > parseFloat(layer.style.height) + 1
  return {
    ...slide, html: page.body.innerHTML, ...(slide.texts!.find(t => t.node === node)!.title && { title: text }),
    texts: slide.texts!.map(({ over: _, ...t }) => (t.node === node ? { ...t, text, ...(over && { over }) } : t)),
  }
}

export function editableDeck(more: (slide: PaintedSlide, index: number) => Partial<PaintedSlide> = () => ({})) {
  let deck: PaintedDeck = { ...paintedSample, slides: paintedSample.slides.map((slide, i) => ({ ...withTexts(slide), ...more(slide, i) })) }
  const change = (edit: SlideEdit) => {
    deck = { ...deck, rev: deck.rev + 1, slides: deck.slides.map(slide => {
      if (edit.kind === 'text') return slide.texts?.some(t => t.node === edit.node) ? painted(slide, edit.node, edit.text) : slide
      return { ...slide, ...(slide.charts && { charts: slide.charts.map(c => (c.node === edit.node ? { ...c, series: edit.series } : c)) }) }
    }) }
  }
  const valueOf = ({ kind, node }: SlideEdit) => (kind === 'text' ? deck.slides.flatMap(s => s.texts ?? []).find(t => t.node === node)?.text : deck.slides.flatMap(s => s.charts ?? []).find(c => c.node === node)?.series)
  return {
    deck: () => deck,
    change,
    save(edit: SlideEdit): SlideEditResult {
      if (JSON.stringify(valueOf(edit)) !== JSON.stringify(edit.was)) return { status: 'changed', deck }
      change(edit)
      return { status: 'saved', deck }
    },
  }
}
