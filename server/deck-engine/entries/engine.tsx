import { createServerHandler } from '@airdesign/mcp'
import * as doom from '@airdesign/doom'
import { newDeckTheme } from '@airdesign/taste'
import { loadSubsetter, writePdf } from '@airdesign/pdf'
import { SlidePaint } from '@airdesign/render'
import { loadIcon, paintedIcon } from '@airdesign/render/icon-nodes'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { renderToStaticMarkup } from 'react-dom/server'
import { kindIcons } from '../../../packages/render/dist/kind-paint.js'
import { handWrites } from '../../../packages/doom/dist/model/index.js'
import { memoryDecks } from '../../../packages/agent/dist/testing/memory-decks.js'
import { writePptx } from '../../web/src/export/pptx-package.js'
import { kindXml } from '../../web/src/export/pptx-kinds.js'
import { assetKey, iconKey, type Picture } from '../../web/src/export/pptx-slide.js'
import { startEdit } from '../src/doom/doom-start.js'
import { decodePicture } from '../src/picture/picture-decode.js'
import { pictureLimits, ServerPictures } from '../src/picture/server-pictures.js'
import { loadMeasure } from '../src/platform/bake-measure.js'
import { servedFontMetrics } from '../src/platform/font-metrics.js'
import { FontSource } from '../src/platform/font-source.js'
import { canEdit, chartOf, chartProps, chartsOn, handLabels, staysWhenEmpty, inOldStyle, needsEveryNumber, numbersIn, rewritten, textsOn, wordsInChart } from './edits.js'
import { withShownBlocks } from './marks.js'
import { deckName, treeOf } from './slides.js'
import type { ChartSeries, DeckEngine, DeckEngineOptions, DeckFile, DeckLook, DeckSession, EditOutcome, SlideText } from './engine.js'

const PAGE_NUMBER = 'Page number'
const AUTHOR = { kind: 'person', id: 'legan' } as const
const FONT_WAIT_MS = 5_000
const PAINTER_IDLE_MS = 4_000
const PICTURE_MS = 15_000
const PICTURE_WAIT_MS = 30_000
const PAINTER_MEMORY_MB = 512
const ORIGINS = { app: 'https://legan.app', site: 'https://legan.app' }
const MAX_REQUEST_BYTES = 4_000_000
const MAX_TEXT = 5_000

type Slide = { id: doom.NodeId; name: string; nodes: readonly doom.Resolved[]; background: readonly doom.ResolvedPaint[] }

const landed = (fold: doom.Doom, edit: doom.Edit): doom.Doom => {
  const next = doom.applyEdit(fold, { ...edit, rev: doom.rev(fold.rev + 1) })
  if (doom.isRefusal(next)) throw new Error(`The deck engine refused its own edit: ${JSON.stringify(next)}`)
  return next
}

const madeByHand = (fold: doom.Doom, writes: readonly object[]): readonly doom.Write[] => [...writes as readonly doom.Write[], ...handWrites(fold, writes as readonly doom.Write[])]

const textOf = (fold: doom.Doom, id: doom.NodeId): string => doom.propOf(fold.nodes.get(id), 'text')?.chars.trim() ?? ''

const notesOf = (fold: doom.Doom, slide: doom.NodeId): string => {
  const notes = doom.propOf(fold.nodes.get(slide), 'notes') as string | { chars: string } | undefined
  return typeof notes === 'string' ? notes : (notes?.chars ?? '')
}

function layersOf(fold: doom.Doom, parent: doom.NodeId): doom.NodeId[] {
  return (fold.children.get(parent) ?? []).flatMap(id => [id, ...layersOf(fold, id)])
}

function titleNode(fold: doom.Doom, slide: doom.NodeId): doom.NodeId | undefined {
  const texts = layersOf(fold, slide).filter(id => textOf(fold, id))
  const styled = (style: string) => texts.find(id => doom.propOf(fold.nodes.get(id), 'text')?.style === style)
  return texts.find(id => doom.propOf(fold.nodes.get(id), 'role') === 'title') ?? styled('title') ?? styled('display') ?? texts[0]
}

function titleOf(fold: doom.Doom, slide: doom.NodeId): string {
  const found = titleNode(fold, slide)
  return found === undefined ? '' : textOf(fold, found).replace(/\s+/g, ' ')
}

const rgbOf = (hex: string): doom.Rgb => [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16)) as never

function colorUnder(slide: Slide, x: number, y: number): string {
  let color = '#ffffff'
  const cover = (fills: readonly doom.ResolvedPaint[]) => {
    for (const fill of fills) if (fill.kind === 'solid' && fill.opacity > 0.5) color = fill.color
  }
  const walk = (nodes: readonly doom.Resolved[], left: number, top: number) => {
    for (const node of nodes) {
      const [nx, ny] = [left + node.box.x, top + node.box.y]
      if (node.opacity > 0.5 && x >= nx && x <= nx + node.box.w && y >= ny && y <= ny + node.box.h) cover(node.fills)
      walk(node.children, nx, ny)
    }
  }
  cover(slide.background)
  walk(slide.nodes, 0, 0)
  return color
}

type Bar = { x: number; y: number; w: number; h: number }

const near = (a: number, b: number) => Math.abs(a - b) <= 3
const many = <T,>(items: readonly T[], same: (a: T, b: T) => boolean): T[] => items.map(item => items.filter(other => same(item, other))).reduce((most, next) => (next.length > most.length ? next : most), [])
const differ = (values: readonly number[]) => new Set(values.map(value => Math.round(value / 4))).size > 1

function drawnKind(slide: Slide, fold: doom.Doom): 'column' | 'bar' | 'line' | null {
  const bars: Bar[] = []
  const dots: Bar[] = []
  const walk = (nodes: readonly doom.Resolved[], left: number, top: number) => {
    for (const node of nodes) {
      if (doom.propOf(fold.nodes.get(node.id as doom.NodeId), 'origin') !== undefined) continue
      const box = { x: left + node.box.x, y: top + node.box.y, w: node.box.w, h: node.box.h }
      const filled = node.fills.some(fill => fill.kind === 'solid' && fill.opacity > 0)
      const kind = node.geometry?.kind
      if (filled && node.children.length === 0 && !node.text?.lines.some(line => line.runs.length > 6)) {
        if (kind === 'rect' && box.w >= 12 && box.h >= 12 && box.w < 1500 && box.h < 900) bars.push(box)
        if (kind === 'ellipse' && near(box.w, box.h) && box.w <= 40) dots.push(box)
      }
      walk(node.children, box.x, box.y)
    }
  }
  walk(slide.nodes, 0, 0)
  const columns = many(bars, (a, b) => near(a.y + a.h, b.y + b.h) && near(a.w, b.w))
  if (columns.length >= 3 && differ(columns.map(bar => bar.h)) && new Set(columns.map(bar => Math.round(bar.x))).size >= 3) return 'column'
  const rows = many(bars, (a, b) => near(a.x, b.x) && near(a.h, b.h))
  if (rows.length >= 3 && rows.every(bar => bar.h <= 90) && differ(rows.map(bar => bar.w)) && new Set(rows.map(bar => Math.round(bar.y))).size >= 3) return 'bar'
  const points = many(dots, (a, b) => near(a.w, b.w))
  if (points.length >= 4 && differ(points.map(dot => dot.y)) && new Set(points.map(dot => Math.round(dot.x))).size === points.length) return 'line'
  return null
}

function numbered(fold: doom.Doom, slides: readonly Slide[]): doom.Doom {
  const { size } = doom.deckOf(fold)
  const box = { x: size.w - 220, y: size.h - 92, w: 100, h: 36, rotation: 0, flipH: false, flipV: false }
  const writes = slides.slice(1).flatMap((slide, at): doom.Write[] => {
    if (layersOf(fold, slide.id).some(id => doom.propOf(fold.nodes.get(id), 'name') === PAGE_NUMBER)) return []
    const node = doom.nodeId(`page:${at + 2}`)
    const chars = String(at + 2)
    const last = (fold.children.get(slide.id) ?? []).at(-1)
    const after = last === undefined ? null : (doom.propOf(fold.nodes.get(last), 'parent')?.at ?? null)
    const dark = doom.contrastRatio(rgbOf(colorUnder(slide, box.x + 90, box.y + 18)), rgbOf('#ffffff')) > 4.5
    return [
      { node, prop: 'type', value: 'shape' },
      { node, prop: 'parent', value: { id: slide.id, at: doom.orderKeyBetween(after, null) } },
      { node, prop: 'name', value: PAGE_NUMBER },
      { node, prop: 'box', value: box },
      { node, prop: 'text', value: { chars, spans: [{ end: chars.length, color: dark ? '#ffffff' : { var: 'text2' } }], paras: [{ align: 'right' }], style: 'caption', resize: 'fixed', alignV: 'center' } },
    ] as never
  })
  return writes.length === 0 ? fold : landed(fold, { once: 'page-numbers', author: AUTHOR, writes })
}

const ICON_SCALE = 4
const ICON_LIMIT = 1024

function svgOf(node: doom.Resolved): string | null {
  const alone = { ...node, box: { ...node.box, x: 0, y: 0, rotation: 0, flipH: false, flipV: false } }
  const markup = renderToStaticMarkup(<SlidePaint nodes={[alone]} background={[]} size={node.box} width={node.box.w} iconsReady />)
  const svg = /<svg[\s\S]*<\/svg>/.exec(markup)?.[0]
  return svg === undefined ? null : svg.includes('xmlns=') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
}

function iconRenderer() {
  const rendered = new Map<string, Promise<Picture>>()
  const canvas = createCanvas(1, 1)
  const draw = async (svg: string, w: number, h: number): Promise<Picture> => {
    const image = await loadImage(Buffer.from(svg))
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
    const context = canvas.getContext('2d')
    context.clearRect(0, 0, w, h)
    context.drawImage(image, 0, 0, w, h)
    const bytes = new Uint8Array(canvas.toBuffer('image/png'))
    image.src = new Uint8Array()
    return { bytes, type: 'png', w, h, svg: new TextEncoder().encode(svg) }
  }
  return (svg: string, box: { w: number; h: number }): Promise<Picture> => {
    const scale = Math.min(ICON_SCALE, ICON_LIMIT / Math.max(box.w, box.h, 1))
    const [w, h] = [Math.max(1, Math.round(box.w * scale)), Math.max(1, Math.round(box.h * scale))]
    const key = `${w}x${h}:${svg}`
    const held = rendered.get(key)
    if (held) return held
    const picture = draw(svg, w, h)
    rendered.set(key, picture)
    return picture
  }
}

async function picturesOf(slides: readonly Slide[]): Promise<Map<string, Picture>> {
  const pictures = new Map<string, Picture>()
  const iconPicture = iconRenderer()
  const fills = (paints: readonly doom.ResolvedPaint[]) => {
    for (const paint of paints) {
      const bytes = paint.kind === 'image' ? doom.embeddedPng(paint.asset) : null
      const size = bytes === null ? null : doom.mediaSize(bytes)
      if (paint.kind === 'image' && bytes !== null && size !== null) pictures.set(assetKey(paint.asset), { bytes, type: 'png', w: size.width, h: size.height })
    }
  }
  const walk = async (node: doom.Resolved): Promise<void> => {
    fills(node.fills)
    if (kindXml(node) !== undefined) {
      const svg = svgOf(node)
      if (svg !== null) pictures.set(iconKey(node.id), await iconPicture(svg, node.box))
    }
    for (const child of node.children) await walk(child)
  }
  for (const slide of slides) {
    fills(slide.background)
    for (const node of slide.nodes) await walk(node)
  }
  return pictures
}

function inHouseFont<T>(value: T, font: string): T {
  if (Array.isArray(value)) return value.map(each => inHouseFont(each, font)) as T
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, held]) => {
    if (key === 'font' && typeof held === 'string') return [key, held === 'heading' || held === 'body' ? held : font]
    if (key === 'fonts' && typeof held === 'object' && held !== null && 'heading' in held && 'body' in held) return [key, { ...held, heading: font, body: font }]
    return [key, inHouseFont(held, font)]
  })) as T
}

export function deckTheme(look: DeckLook): doom.Theme {
  const styles = Object.fromEntries(Object.entries(newDeckTheme.textStyles).map(([name, style]) => [name, look.boldStyles.includes(name) ? { ...style, weight: 700 } : style]))
  return { ...newDeckTheme, colors: { ...newDeckTheme.colors, ...look.colors }, fonts: { heading: look.font, body: look.font }, textStyles: styles } as doom.Theme
}

const sameSeries = (a: ChartSeries, b: ChartSeries) => JSON.stringify(a.map(({ name, values }) => [name, values])) === JSON.stringify(b.map(({ name, values }) => [name, values]))

export function createDeckEngine({ look }: DeckEngineOptions): DeckEngine {
  const source = new FontSource({ read: async () => undefined, write: async () => undefined } as never, null)
  const served = { family: (name: string) => source.family(name, 'server'), file: (name: string, file: string) => source.file(name, file, 'server') }
  const metrics = servedFontMetrics(source)
  const pictures = new ServerPictures({ ...pictureLimits, ms: PICTURE_MS, waitMs: PICTURE_WAIT_MS, idleMs: PAINTER_IDLE_MS, memoryMb: PAINTER_MEMORY_MB })
  const theme = deckTheme(look)
  const read = (deck: DeckFile): doom.Doom => {
    const fold = doom.readFold(inHouseFont(structuredClone(deck.fold), look.font))
    if (fold === undefined) throw new Error('This is not a deck the engine can read.')
    return fold
  }
  const written = (fold: doom.Doom): DeckFile => ({ format: 'airdesign-1', fold: inHouseFont(doom.foldToJson(fold), look.font) })
  let subsetter: Promise<Awaited<ReturnType<typeof loadSubsetter>>> | undefined

  const resolve = async (fold: doom.Doom, seen: (slide: doom.NodeId, measure: doom.Measure) => void = () => {}): Promise<Slide[]> => {
    const slides: Slide[] = []
    for (const { id, name } of doom.slidesOf(fold)) {
      let nodes: readonly doom.Resolved[] = []
      const measured = await loadMeasure(served as never, fold, measure => {
        nodes = doom.resolveSlide(fold, id, measure) ?? []
        seen(id, measure)
      }, () => false)
      if (measured === 'fonts') throw new Error('The fonts of this deck could not be loaded.')
      slides.push({ id, name: name ?? '', nodes, background: doom.slideBackground(fold, id) })
    }
    return slides
  }

  const drawnIn = async (fold: doom.Doom) => (await resolve(fold)).flatMap((slide, at) => {
    const kind = drawnKind(slide, fold)
    return kind === null ? [] : [{ slide: at + 1, kind }]
  })

  const iconsOf = (nodes: readonly doom.Resolved[]): string[] =>
    nodes.flatMap(({ geometry, children }) => [...(geometry !== null && doom.inKindTable(geometry) ? kindIcons(geometry) : []), ...iconsOf(children)])

  const drawn = async (deck: DeckFile) => {
    const plain = read(deck)
    const texts = new Map<doom.NodeId, readonly SlideText[]>()
    const fold = numbered(plain, await resolve(plain, (id, measure) => texts.set(id, textsOn(plain, id, titleNode(plain, id), measure))))
    const slides = await resolve(fold)
    await Promise.all([...new Set(slides.flatMap(slide => iconsOf(slide.nodes)))].map(loadIcon))
    return { fold, slides, texts }
  }

  const fontBytes = async (face: doom.ResolvedFace): Promise<Uint8Array> => {
    const { searchParams } = new URL(decodeURIComponent(face.family.slice('airdesign-face-'.length)), 'http://served.invalid')
    const bytes = await served.file(searchParams.get('family') ?? '', searchParams.get('file') ?? '')
    if (bytes === undefined) throw new Error('A font of this deck could not be loaded.')
    return new Uint8Array(bytes)
  }

  const redraw = async (deck: DeckFile, target: string, props: object): Promise<EditOutcome> => {
    let next: DeckFile | null = null
    const session = engine.session({ id: 'edit', deck, onChange: async changed => { next = changed } })
    const call = async (name: string, args: object) => {
      const response = await session.fetch(new Request('https://legan.app/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      }))
      const answer = /^data: (.*)$/m.exec(await response.text())?.[1] ?? '{}'
      return (JSON.parse(answer) as { result?: { content?: { text?: string }[] } }).result?.content?.[0]?.text ?? ''
    }
    const open = /"deck":\s*"([\w-]+)"/.exec(await call('airdesign_get_app_state', {}))?.[1]
    const run = async (script: string) => {
      const { ok, note } = JSON.parse(await call('airdesign_execute', { deck: open, script })) as { ok?: boolean; note?: string }
      return ok === false ? (note ?? 'The chart can’t be drawn with these values.') : null
    }
    const { labels, comma } = handLabels(read(deck), target)
    const values = numbersIn(Object.values(props))
    const why = await run(`update({ target: ${JSON.stringify(target)}, props: ${JSON.stringify(props)} })`)
    if (why !== null || next === null) return { status: 'refused', why: why ?? 'The chart can’t be drawn with these values.' }
    let fold = read(next)
    const kept = labels.filter(({ node, was }) => doom.propOf(fold.nodes.get(node), 'parent') && doom.propOf(fold.nodes.get(node), 'text')?.chars === was)
    if (!kept.length) return { status: 'saved', deck: next }
    const loose = await run(kept.map(({ node }) => `update({ target: ${JSON.stringify(node)}, release: ["text"] })`).join('\n'))
    if (loose !== null) return { status: 'refused', why: loose }
    fold = read(next)
    const writes = kept.flatMap(({ node, was }) => {
      const text = doom.propOf(fold.nodes.get(node), 'text')
      return text ? [{ node, prop: 'text', base: fold.rev, value: rewritten(text, inOldStyle(was, text.chars, comma, values)) }] : []
    })
    return { status: 'saved', deck: written(landed(fold, { once: randomUUID(), author: AUTHOR, writes: madeByHand(fold, writes) })) }
  }

  const engine: DeckEngine = {
    async edit(deck, edit) {
      const fold = read(deck)
      const node = edit.node as doom.NodeId
      if (edit.kind === 'chart') {
        const chart = chartOf(fold, node)
        if (chart === null || !sameSeries(chart.series, edit.was) || JSON.stringify(chart.categories) !== JSON.stringify(edit.categories)) return { status: 'changed' }
        const fits = edit.series.length === chart.series.length && edit.series.every(({ name, values }, at) => name === chart.series[at]!.name && values.length === chart.categories.length && values.every(value => value === null || Number.isFinite(value)))
        if (fits && needsEveryNumber(fold, node) && edit.series.some(({ values }) => values.includes(null))) return { status: 'refused', why: 'Every step in this chart needs a number.' }
        return fits ? redraw(deck, node, chartProps(fold, node, edit.series)) : { status: 'refused', why: 'A chart keeps its series and categories. Only its numbers can change.' }
      }
      const text = doom.propOf(fold.nodes.get(node), 'text')
      if (text === undefined || (text.chars !== edit.was && (text.chars.trim() || edit.was.trim()))) return { status: 'changed' }
      if (edit.text.length > MAX_TEXT) return { status: 'refused', why: 'This text is too long for a slide.' }
      const inChart = wordsInChart(fold, node, edit.was, edit.text)
      if (inChart && inChart.places > 1) return { status: 'refused', why: 'These words stand in more than one place in this chart, so they can’t be changed here. Ask Legan to change them.' }
      if (inChart && (!canEdit(fold, node) || !edit.text.trim())) return { status: 'refused', why: 'This label comes from the chart’s numbers. Edit the chart’s data instead.' }
      if (inChart) return redraw(deck, inChart.block, inChart.props)
      const next = landed(fold, { once: randomUUID(), author: AUTHOR, writes: madeByHand(fold, [{ node, prop: 'text', base: fold.rev, value: rewritten(text, edit.text) }]) })
      if (!edit.text.trim() && staysWhenEmpty(fold, node)) {
        const left: string[] = []
        await resolve(next, (slide, measure) => left.push(...textsOn(next, slide, titleNode(next, slide), measure).map(each => each.node)))
        if (!left.includes(node)) return { status: 'refused', why: 'This text can’t be empty, because there would be nothing left to click. Type at least one word.' }
      }
      return { status: 'saved', deck: written(next) }
    },

    start(name) {
      const fold = doom.applyEdit(doom.emptyDoom, { ...startEdit({ ...(name !== undefined && { name }), theme }), rev: doom.rev(1) })
      if (doom.isRefusal(fold)) throw new Error('The deck engine could not start a deck.')
      return written(fold)
    },

    async fromSlides({ name: title, slides }) {
      const name = deckName(title)
      const [started, ready, painted] = [read(engine.start(name)), new Map(), new Map()]
      const fold = await treeOf(theme, name, slides, async work => {
        const measured = await loadMeasure(served as never, started, work, () => false, { ready, painted })
        if (measured === 'fonts') throw new Error('The fonts of this deck could not be loaded.')
      })
      return fold && engine.check(written(fold))
    },

    check(value) {
      if (typeof value !== 'object' || value === null || (value as DeckFile).format !== 'airdesign-1') return null
      const fold = doom.readFold(inHouseFont(structuredClone((value as DeckFile).fold), look.font))
      return fold === undefined || doom.slidesOf(fold).length === 0 ? null : written(fold)
    },

    outline(deck) {
      const fold = read(deck)
      return doom.slidesOf(fold).map(({ id }) => ({
        id,
        title: titleOf(fold, id),
        texts: layersOf(fold, id).map(layer => textOf(fold, layer)).filter(Boolean),
        notes: notesOf(fold, id),
      }))
    },

    drawnCharts: deck => drawnIn(read(deck)),

    session({ id, deck, onChange }): DeckSession {
      const deckId = `d${createHash('sha256').update(id).digest('hex').slice(0, 12)}`
      const memory = memoryDecks(() => read(deck), new Map([[deckId, read(deck)]]))
      let rev = [...memory.decks.values()][0]!.rev
      const only = { ok: false, refusal: 'deck' } as const
      const host = {
        ...memory,
        account: id,
        create: async () => memory.open(deckId as never),
        createFromTemplate: async () => only,
        templates: async () => ({ ok: true, templates: [] }),
        models: undefined,
        measure: (folds: never, layers: never, extra: never, scope: never) => metrics.measure(folds, FONT_WAIT_MS, layers, extra, scope),
        screenshots: async (_deck: string, fold: doom.Doom, asked: readonly doom.NodeId[]) => {
          const seen = numbered(fold, doom.slidesOf(fold).map(slide => ({ id: slide.id, name: '', nodes: [], background: doom.slideBackground(fold, slide.id) })))
          const shots = new Map<doom.NodeId, Awaited<ReturnType<typeof pictures.paint>>>()
          for (const slide of asked) {
            shots.set(slide, await pictures.paint({
              account: id,
              key: `${deckId}:${createHash('sha256').update(doom.slideKeyText(seen, slide)).digest('hex')}`,
              fold: seen,
              slide,
              sources: { fonts: source, asset: async () => undefined },
            }))
          }
          return shots
        },
      }
      const session = { agent: 'legan', mint: () => `m${randomUUID().replaceAll('-', '').slice(0, 12)}` }
      let warned = false
      const drawnBeforeClosing = async (body: Uint8Array): Promise<Response | null> => {
        if (warned) return null
        const asked = JSON.parse(new TextDecoder().decode(body)) as { id?: unknown; params?: { name?: string } }
        if (asked.params?.name !== 'airdesign_stop_run') return null
        const byHand = await drawnIn(memory.decks.get(deckId as never)!)
        if (!byHand.length) return null
        warned = true
        const list = byHand.map(({ slide, kind }) => `slide ${slide} (a ${kind} chart: use kit/${kind})`).join(', ')
        const text = `The deck is not closed yet. These charts are drawn by hand, so the person cannot edit their numbers in PowerPoint: ${list}. Replace each with its chart block, with the same values, labels and highlight, and check the slide. Then close the deck again. If a block truly cannot show it, close the deck again as it is.`
        return Response.json({ jsonrpc: '2.0', id: asked.id, result: { resultType: 'complete', content: [{ type: 'text', text }], isError: true } })
      }
      const changed = async () => {
        const fold = memory.decks.get(deckId as never)!
        if (fold.rev === rev) return
        rev = fold.rev
        await onChange(written(fold))
      }
      return {
        async fetch(request) {
          const body = new Uint8Array(await request.arrayBuffer())
          if (body.byteLength > MAX_REQUEST_BYTES) return new Response(null, { status: 413 })
          const early = body.byteLength ? await drawnBeforeClosing(body) : null
          if (early) return early
          const handler = createServerHandler(session as never, host as never, body.byteLength ? body : new TextEncoder().encode('{}'), { maxRequestBodySize: MAX_REQUEST_BYTES } as never, ORIGINS as never)
          try {
            const response = await handler.fetch(new Request(request.url, { method: request.method, headers: request.headers, ...(body.byteLength ? { body } : {}) }))
            const answer = response.body === null ? null : await response.arrayBuffer()
            await changed()
            return new Response(answer, { status: response.status, headers: response.headers })
          } finally {
            await handler.close()
          }
        },
      }
    },

    async paint(deck) {
      const { fold, slides, texts } = await drawn(deck)
      const { size } = doom.deckOf(fold)
      return {
        width: size.w,
        height: size.h,
        slides: slides.map(({ id, nodes, background }) => ({
          id,
          title: titleOf(fold, id),
          notes: notesOf(fold, id),
          texts: texts.get(id) ?? [],
          charts: chartsOn(fold, id),
          html: renderToStaticMarkup(<SlidePaint nodes={nodes} background={background} size={size} width={size.w} iconsReady />)
            .replace(/font-family:&quot;airdesign-face-[^;]*?&quot;/g, `font-family:${look.screenFont}`),
        })),
      }
    },

    async pptx(deck) {
      const { fold, slides } = await drawn(deck)
      return writePptx({ view: withShownBlocks(fold), slides, pictures: await picturesOf(slides) })
    },

    async pdf(deck) {
      const { fold, slides } = await drawn(deck)
      subsetter ??= readFile(new URL('../wasm/harfbuzz-subset.wasm', import.meta.url)).then(bytes => loadSubsetter(bytes))
      return writePdf({
        title: doom.deckName(fold),
        size: doom.deckOf(fold).size,
        slides,
        asset: async () => undefined,
        icon: paintedIcon,
        decode: decodePicture,
        font: fontBytes,
        subsetter: await subsetter,
        link: () => undefined,
      })
    },
  }

  return engine
}
