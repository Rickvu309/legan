import * as doom from '@airdesign/doom'
import { block, BlockPropertyError, problemRules } from '@airdesign/taste'
import type { SourceSlide } from './engine.js'
import { afterNumber, asWritten, everyText } from './marks.js'
import { isWhole } from './whole.js'

type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
type Style = doom.Text['style']
type Look = { readonly role?: 'title' | 'subtitle' | 'body' | 'footer'; readonly color?: string; readonly list?: boolean; readonly low?: boolean }
type Part = { readonly left: () => boolean; readonly take: (box: Box) => readonly doom.TreeNode[] }
type Stage = readonly { readonly part: Part; readonly share: number }[]
type Setting = { readonly theme: doom.Theme; readonly measure: doom.Measure }

const PAGE = { w: 1920, h: 1080 }
const SIDE = 120
const WIDTH = PAGE.w - 2 * SIDE
const TITLE_Y = 80
const BODY_Y = 280
const FOOT = 1022
const NUMBER_ROOM = 140
const GAP = 40
const COLUMN_GAP = 80
const TITLE_MOST = 440
const SOURCE_MOST = 200
const NARROW = 0.3
const FIRST_ROWS = 8
const PAGES_MOST = 50
const VALUE_BYTES = 8_000
const NAME_BYTES = 200
const LINES_MOST = 200
const ROWS_MOST = 63
const POINTS_MOST = 28
const PLAIN: ReadonlySet<string> = new Set(['title', 'section', 'chart'])
const BLANK = '\u200b'
const ATTACHED = /^(?:[%‰°]|[kKMB]$)/

const cannot = (what: string) => new Error(`${what} does not fit on a slide.`)
const blank = (text: string) => !text.trim()

function words(name: string, chars: string, style: Style, box: Box, { role, color, list = false, low = false }: Look = {}): doom.TreeNode {
  const paras = chars.split('\n').map(line => (list && !blank(line) ? { list: 'bullet' as const } : {}))
  const spans = color === undefined || !chars ? [] : [{ end: chars.length, color: { var: color } }]
  const text = { chars, spans, paras, style, resize: 'fixed', alignV: low ? 'bottom' : 'top' } as doom.Text
  return { type: 'shape', name, props: { box: { ...box, rotation: 0, flipH: false, flipV: false }, ...(role && { role }), text } }
}

function mostOf(most: number, fits: (count: number) => boolean, guess: number): number {
  let [low, high, step] = [0, most + 1, 1]
  let at = Math.max(1, Math.min(guess, most))
  while (high - low > 1) {
    if (fits(at)) low = at
    else high = at
    at = low === 0 ? Math.max(1, high - step) : high > most ? Math.min(most, low + step) : (low + high) >> 1
    step *= 2
  }
  return low
}

const small = (chars: string) => Buffer.byteLength(chars) <= VALUE_BYTES && chars.split('\n').length <= LINES_MOST

function cut(chars: string, fits: (chars: string) => boolean, most = VALUE_BYTES): readonly [string, string] {
  const good = (part: string) => small(part) && fits(part.replace(/\n$/, ''))
  if (chars.length <= most && good(chars)) return [chars, '']
  const near = chars.slice(0, most)
  const letters = () => [...new Intl.Segmenter().segment(near)].map(({ index, segment }) => index + segment.length)
  for (const ends of [() => [...near.matchAll(/\n/g)].map(({ index }) => index + 1), () => [...near.matchAll(/\s+/g)].map(({ index, 0: space }) => index + space.length), letters]) {
    const places = ends()
    const count = mostOf(places.length, each => good(near.slice(0, places[each - 1])), places.length >> 1)
    const at = places[count - 1]
    if (at !== undefined && !blank(near.slice(0, at))) return [near.slice(0, at).replace(/\n$/, ''), chars.slice(at)]
  }
  throw cannot('This text')
}

const textOf = (chars: string, style: Style = 'body', look?: Look) => (words('', chars, style, { x: 0, y: 0, w: 0, h: 0 }, look).props as { text: doom.Text }).text

const heightOf = ({ theme, measure }: Setting, chars: string, style: Style, width: number, look?: Look) => (small(chars) ? Math.ceil(measure(textOf(chars, style, look), theme, width).h) : Infinity)

function roomFor({ theme }: Setting, style: Style, { w, h }: Box): number {
  const { size } = theme.textStyles[style]
  return Math.min(VALUE_BYTES, Math.ceil((w / (size * NARROW)) * (h / size)))
}

function textPart(setting: Setting, name: string, chars: string, style: Style, look: Look): Part {
  let rest = chars
  return {
    left: () => !blank(rest),
    take(box) {
      const [part, after] = cut(rest, each => heightOf(setting, each, style, box.w, look) <= box.h, roomFor(setting, style, box))
      rest = after
      return [words(name, part, style, box, look)]
    },
  }
}

function columnPart(setting: Setting, column: { readonly heading: string; readonly text: string }, both: (width: number) => number): Part {
  const text = textPart(setting, 'Column text', column.text, 'body', { list: true })
  let begun = false
  return {
    left: () => text.left() || (!begun && !blank(column.heading)),
    take(box) {
      begun = true
      const top = both(box.w)
      if (top > box.h / 2) throw cannot('This column heading')
      const heading = blank(column.heading) ? [] : [words('Column heading', column.heading, 'heading', { ...box, h: top }, { color: 'accent1', low: true })]
      const from = top ? top + GAP / 2 : 0
      return [...heading, ...(text.left() ? text.take({ ...box, y: box.y + from, h: box.h - from }) : [])]
    },
  }
}

function built(setting: Setting, name: string, props: object, box: Box): doom.TreeNode | null {
  try {
    const tree = block(name, props, { theme: setting.theme, size: PAGE, room: { w: box.w, ...(name === 'column' && { h: box.h }) } })
    const given = tree.props as { readonly box: object }
    const node = { ...tree, props: { ...given, box: { ...given.box, ...box } } } as doom.TreeNode
    const { doom: fold, slides } = doom.doomFromTree({ theme: setting.theme, size: PAGE, slides: [{ children: [node] }] })
    const drawn = doom.resolveSlide(fold, slides[0]!, setting.measure)[0]!
    const broken = doom.layoutProblems(fold, slides, setting.measure, problemRules).some(({ code }) => code === 'overflow' || code === 'overlap' || code === 'broken-word')
    return drawn.box.h > box.h + 1 || broken ? null : node
  } catch (error) {
    if (error instanceof BlockPropertyError) return null
    throw error
  }
}

function runPart<T>(items: readonly T[], most: number, guess: number, what: string, draw: (items: readonly T[], box: Box) => doom.TreeNode | null): Part {
  let [from, last, begun] = [0, guess, false]
  return {
    left: () => !begun || from < items.length,
    take(box) {
      begun = true
      const drawn = new Map<number, doom.TreeNode | null>()
      const at = (count: number) => drawn.get(count) ?? drawn.set(count, draw(items.slice(from, from + count), box)).get(count)!
      const count = items.length ? mostOf(Math.min(most, items.length - from), each => at(each) !== null, last) : 0
      const node = at(count)
      if (node === null || (items.length && !count)) throw cannot(what)
      from += count
      last = count
      return [node]
    },
  }
}

function tablePart(setting: Setting, { columns, rows }: NonNullable<SourceSlide['table']>): Part {
  return runPart(rows, ROWS_MOST, FIRST_ROWS, 'This table', (part, box) => built(setting, 'table', { title: '', rows: everyText([columns, ...(part.length ? part : [columns.map(() => '')])], asWritten), focus: '', source: '' }, box))
}

const keyPoint = (points: readonly { readonly label: string; readonly value: number }[]) =>
  points.reduce<{ label: string; value: number } | null>((best, point) => (blank(point.label) || point.label.endsWith('E') || (best && best.value >= point.value) ? best : point), null)?.label ?? ''

function chartPart(setting: Setting, { label, unit, series }: NonNullable<SourceSlide['chart']>): Part {
  if (!series.length) {
    const caption = [label, unit].filter(each => !blank(each))
    let begun = false
    return {
      left: () => !begun && caption.length > 0,
      take(box) {
        begun = true
        const heights = caption.map(each => heightOf(setting, each, 'caption', box.w))
        if (heights.reduce((sum, each) => sum + each, 0) > box.h) throw cannot('This chart label')
        return caption.map((each, at) => words(each === label && !at ? 'Chart label' : 'Chart unit', each, 'caption', { ...box, y: box.y + (at ? heights[0]! : 0), h: heights[at]! }, { color: 'text2' }))
      },
    }
  }
  const said = unit.trim()
  const suffix = afterNumber(!said || ATTACHED.test(said) ? said : `\u00a0${said}`)
  const focus = keyPoint(series)
  return runPart(series, POINTS_MOST, POINTS_MOST, 'This chart', (part, box) => {
    let blanks = 0
    const rows = part.map(point => [blank(point.label) ? BLANK.repeat(++blanks) : point.label, point.value])
    return built(setting, 'column', { title: '', subtitle: asWritten(label), rows: everyText(rows, asWritten), focus: part.some(point => point.label === focus) ? asWritten(focus) : '', suffix, source: '' }, box)
  })
}

export function deckName(name: string): string {
  const letters = [...new Intl.Segmenter().segment(name.replace(/\s+/g, ' ').trim())].map(({ segment }) => segment)
  let bytes = 0
  return letters.filter(letter => (bytes += Buffer.byteLength(letter)) <= NAME_BYTES).join('')
}

const alone = (part: Part): Stage => [{ part, share: 1 }]

function stagesOf(setting: Setting, slide: SourceSlide): readonly Stage[] {
  const { layout, columns = [], chart, table } = slide
  const body = textPart(setting, 'Body', slide.body, 'body', { role: 'body', list: !PLAIN.has(layout) })
  const headings = (width: number) => Math.max(...columns.map(({ heading }) => (blank(heading) ? 0 : heightOf(setting, heading, 'heading', width))))
  const held = {
    chart: chart ? [layout === 'chart' && !blank(slide.body) ? [{ part: chartPart(setting, chart), share: 0.7 }, { part: body, share: 0.3 }] : alone(chartPart(setting, chart))] : [],
    twoColumn: columns.length ? [columns.map(column => ({ part: columnPart(setting, column, headings), share: 1 / columns.length }))] : [],
    table: table && (layout === 'table' || [table.columns, ...table.rows].flat().some(cell => !blank(cell))) ? [alone(tablePart(setting, table))] : [],
  }
  const own = layout === 'chart' || layout === 'twoColumn' || layout === 'table' ? held[layout] : [alone(body)]
  return [...own, alone(body), ...Object.entries(held).flatMap(([name, stages]) => (name === layout ? [] : stages))]
}

function sideBySide(stage: Stage, box: Box): readonly doom.TreeNode[] {
  const room = box.w - COLUMN_GAP * (stage.length - 1)
  let x = box.x
  return stage.flatMap(({ part, share }) => {
    const own = { ...box, x, w: Math.floor(room * share) }
    x += own.w + COLUMN_GAP
    return part.left() ? part.take(own) : []
  })
}

function sized(setting: Setting, chars: string, styles: readonly Style[], most: number, width = WIDTH): { readonly style: Style; readonly h: number } | null {
  for (const style of styles) {
    const h = heightOf(setting, chars, style, width)
    if (h <= most) return { style, h }
  }
  return null
}

function coverHead(setting: Setting, slide: SourceSlide) {
  const found = sized(setting, slide.title, ['display', 'title', 'heading', 'body'], TITLE_MOST)
  if (found === null) throw cannot('This title')
  const middle = PAGE.h / 2
  return { node: words('Title', slide.title, found.style, { x: SIDE, y: middle - found.h, w: WIDTH, h: found.h }, { role: 'title', low: true }), y: middle + GAP }
}

function pageHead(setting: Setting, slide: SourceSlide) {
  const found = sized(setting, slide.title, ['title', 'heading', 'body', 'body2'], TITLE_MOST)
  if (found === null) throw cannot('This title')
  return { node: words('Title', slide.title, found.style, { x: SIDE, y: TITLE_Y, w: WIDTH, h: found.h }, { role: 'title' }), y: Math.max(BODY_Y, TITLE_Y + found.h + GAP) }
}

function pagesOf(setting: Setting, slide: SourceSlide): doom.TreeSlide[] {
  const cover = slide.layout === 'title' || slide.layout === 'section'
  const source = blank(slide.source) ? null : sized(setting, slide.source, ['caption'], SOURCE_MOST, WIDTH - NUMBER_ROOM)
  const stages = [...stagesOf(setting, slide), ...(source || blank(slide.source) ? [] : [alone(textPart(setting, 'Source', slide.source, 'caption', { color: 'text2' }))])]
  const pages: doom.TreeSlide[] = []
  let notes = slide.notes
  for (;;) {
    const stage = stages.find(parts => parts.some(({ part }) => part.left()))
    if (pages.length && !stage && !notes) return pages
    if (pages.length >= PAGES_MOST) throw cannot('This deck')
    const { node, y } = cover && !pages.length ? coverHead(setting, slide) : pageHead(setting, slide)
    const foot = source ? FOOT - source.h : FOOT
    const box = { x: SIDE, y, w: WIDTH, h: foot - GAP - y }
    const [said, after] = notes ? cut(notes, () => true) : ['', '']
    notes = after
    pages.push({
      name: 'Slide',
      props: { ...(said && { notes: textOf(said) }), ...(slide.layout === 'section' && { fills: [{ kind: 'solid', color: { var: 'background2' }, opacity: 1 }] }) } as NonNullable<doom.TreeSlide['props']>,
      children: [node, ...(stage ? sideBySide(stage, box) : []), ...(source ? [words('Source', slide.source, 'caption', { x: SIDE, y: foot, w: WIDTH - NUMBER_ROOM, h: source.h }, { role: 'footer', color: 'text2' })] : [])],
    })
  }
}

export async function treeOf(theme: doom.Theme, name: string, slides: readonly SourceSlide[], measured: (work: (measure: doom.Measure) => void) => Promise<void>): Promise<doom.Doom | null> {
  const pages: doom.TreeSlide[] = []
  for (const slide of slides) {
    let own: doom.TreeSlide[] = []
    let failed: unknown
    await measured(measure => {
      try {
        failed = undefined
        own = pagesOf({ theme, measure }, slide)
        if (!isWhole(slide, doom.doomFromTree({ theme, size: PAGE, slides: own }).doom, measure)) throw cannot('Every word of this slide')
      } catch (error) {
        failed = error
      }
    })
    if (failed !== undefined) return null
    pages.push(...own)
    if (pages.length > PAGES_MOST) return null
  }
  if (!pages.length) return null
  try {
    return doom.doomFromTree({ theme, name, size: PAGE, slides: pages }).doom
  } catch (error) {
    if (error instanceof doom.TreeRefused) return null
    throw error
  }
}
