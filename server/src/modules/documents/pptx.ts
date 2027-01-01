import JSZip from 'jszip'
import PptxModule from 'pptxgenjs'
import { nfc } from '../../platform/whole.ts'
import { withoutControls } from './inline.ts'
import type { Slide } from './model.ts'
import { chartValueFormat } from './chartValues.ts'
import { CONTINUED, TAKEAWAY, deckLanguage, withoutContinued, type DocumentLanguage } from './documentLanguage.ts'
import { LANGUAGE_MARK, fileNameFor, numberCharts, setDates, type ExportedFile, type ExportOptions } from './files.ts'

export type ExportableDeck = { title: string; slides: Slide[] }

type Pptx = InstanceType<typeof PptxModule.default>
const PptxGenJS = PptxModule as unknown as typeof PptxModule.default
type PSlide = PptxModule.default.Slide
type TextProps = PptxModule.default.TextProps
type TableCell = PptxModule.default.TableCell

const W = 13.333
const H = 7.5
const cq = (v: number) => (v * W) / 100
const pt = (v: number) => Math.round(v * 9.6 * 10) / 10

const C = { paper: 'FFFFFF', ink: '202124', caption: '62666D', rule: 'CDCFD2', header: 'F3F4F5', accent: '288164', estimate: 'A3C9BC', muted: 'BFC3C8' }
const FONT = 'Arial'
const LANG = LANGUAGE_MARK.vi
const MASTER_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml'
const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

const PAD = { t: cq(4.6), x: cq(5.2), b: cq(2.6) }
const INNER_W = W - 2 * PAD.x
const base = { fontFace: FONT, lang: LANG, color: C.ink, margin: 0, valign: 'top' as const }
const clean = (s: string | undefined) => withoutControls(nfc(s ?? '').replace(/\r\n?/g, '\n'))
const lines = (s: string | undefined) => clean(s).split('\n').filter(l => l.trim())

type Ctx = { top: number; bottom: number; section: number; labels: string[][]; language: DocumentLanguage }
type Box = { x: number; y: number; w: number; h: number }
type Decor = PptxModule.default.SlideMasterProps['objects']

export const BODY_FLOOR_PT = 10
const CHAR_EM = 0.52
const LINE = 1.2
const BODY_PT = pt(1.75)
const TABLE_PT = pt(1.6)
const TABLE_HEAD_PT = pt(1.3)
const TABLE_FLOOR_PT = 9.3
const CELL_PAD = { y: cq(1.25), x: cq(1.2) }
const BULLET_INDENT = cq(2.4)

function lineCount(text: string, size: number, width: number): number {
  const perLine = Math.max(1, Math.floor((width * 72) / (CHAR_EM * size)))
  let count = 1
  let used = 0
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const length = [...word].length
    if (used && used + 1 + length > perLine) { count += 1; used = 0 }
    used = used ? used + 1 + length : length
    while (used > perLine) { count += 1; used -= perLine }
  }
  return count
}

function textHeight(paragraphs: string[], size: number, width: number, spacing: number, after = 0): number {
  return paragraphs.reduce((h, p) => h + (lineCount(p, size, width) * size * spacing + after) / 72, 0)
}

function fitSize(paragraphs: string[], width: number, height: number, start: number, spacing: number, after: (size: number) => number = () => 0): number {
  for (let size = start; size > BODY_FLOOR_PT; size = Math.round((size - 0.5) * 10) / 10) {
    if (textHeight(paragraphs, size, width, spacing, after(size)) <= height) return size
  }
  return BODY_FLOOR_PT
}

const bulletAfter = (size: number) => (pt(1.5) * size) / BODY_PT

function bullets(list: string[], size: number): TextProps[] {
  return list.map(line => ({
    text: line,
    options: { fontSize: size, bullet: { characterCode: '25A0', indent: BULLET_INDENT * 72 }, paraSpaceAfter: bulletAfter(size), breakLine: true },
  }))
}

function bulletBox(s: PSlide, points: string[], box: Box) {
  const size = fitSize(points, box.w - BULLET_INDENT, box.h, BODY_PT, LINE * 1.2, bulletAfter)
  s.addText(bullets(points, size), { ...base, ...box, lineSpacingMultiple: 1.2, fit: 'shrink' })
}

const HEADER_BAR: Box = { x: PAD.x, y: PAD.t, w: cq(3.4), h: cq(0.45) }
const HEADER_TITLE: Box = { x: PAD.x, y: PAD.t + cq(0.45) + cq(1.5), w: INNER_W, h: cq(2.55) * 1.25 * 2 }
const HEADER_RULE_Y = HEADER_TITLE.y + HEADER_TITLE.h + cq(1.8)
const BODY_TOP = HEADER_RULE_Y + cq(2.4)
const FOOTER_H = cq(1.05) * 1.35 * 2
const FOOTER_Y = H - PAD.b - FOOTER_H
const BODY_BOTTOM = FOOTER_Y - cq(1.6)

const headerDecor: Decor = [
  { rect: { ...HEADER_BAR, fill: { color: C.accent }, line: { type: 'none' } } },
  { line: { x: PAD.x, y: HEADER_RULE_Y, w: INNER_W, h: 0, line: { color: C.rule, width: 0.75 } } },
]

type TitleStyle = Box & { fontSize: number; valign: 'top' | 'bottom'; lineSpacingMultiple?: number }

type LayoutSpec = {
  name: string
  background: string
  decor: Decor
  title: TitleStyle
  footer: boolean
  pages?: (slide: Slide, slides: Slide[], language: DocumentLanguage) => Slide[]
  draw: (s: PSlide, slide: Slide, ctx: Ctx, pptx: Pptx) => void
}

const headerTitle: TitleStyle = { ...HEADER_TITLE, fontSize: pt(2.55), valign: 'bottom', lineSpacingMultiple: 1.1 }
const TITLE_X = PAD.x + cq(4)
const SECTION_Y = 1.5 + cq(7) + cq(2)

function footer(s: PSlide, slide: Slide, number: number) {
  s.addText(clean(slide.source), { ...base, x: PAD.x, y: FOOTER_Y, w: INNER_W - 1, h: FOOTER_H, fontSize: pt(1.05), color: C.caption, valign: 'bottom' })
  s.addText(String(number), { ...base, x: W - PAD.x - 0.8, y: FOOTER_Y, w: 0.8, h: FOOTER_H, fontSize: pt(1.05), color: C.caption, align: 'right', valign: 'bottom' })
}

const rule = (color: string, width: number) => ({ type: 'solid' as const, pt: width, color })

const numeric = (columns: string[], rows: string[][]) =>
  columns.map((_, c) => rows.some(r => r[c]) && rows.every(r => !r[c] || /^[\d.,%\s-]+$/.test(r[c] ?? '')))

function rowHeight(cells: string[], size: number, columns: number, scale = 1): number {
  const width = INNER_W / Math.max(columns, 1) - 2 * CELL_PAD.x * scale
  const tallest = Math.max(1, ...cells.map(c => clean(c).split('\n').reduce((n, l) => n + lineCount(l, size, width), 0)))
  return (tallest * size * LINE) / 72 + 2 * CELL_PAD.y * scale
}

const tableSize = (scale: number) => Math.round(TABLE_PT * scale * 10) / 10
const tableScales = new WeakMap<Slide, number>()

function tableRoom(columns: string[], scale: number): number {
  return BODY_BOTTOM - BODY_TOP - rowHeight(columns, TABLE_HEAD_PT * scale, columns.length, scale)
}

function ownScale(table: NonNullable<Slide['table']>): number {
  for (let size = TABLE_PT; size > TABLE_FLOOR_PT; size = Math.round((size - 0.1) * 10) / 10) {
    const scale = size / TABLE_PT
    const used = table.rows.reduce((h, row) => h + rowHeight(row, size, table.columns.length, scale), 0)
    if (used <= tableRoom(table.columns, scale)) return scale
  }
  return TABLE_FLOOR_PT / TABLE_PT
}

const sameColumns = (a: Slide | undefined, b: Slide | undefined) => a?.layout === 'table' && b?.layout === 'table' && !!a.table && !!b.table
  && JSON.stringify(a.table.columns) === JSON.stringify(b.table.columns)
const continues = (prev: Slide | undefined, next: Slide | undefined) => !!next && sameColumns(prev, next)
  && Object.values(CONTINUED).some(words => clean(next.title) === withoutContinued(clean(prev?.title)) + words)

function chainOf(slides: Slide[], slide: Slide): Slide[] {
  let start = slides.indexOf(slide)
  if (start < 0) return [slide]
  let end = start
  while (start > 0 && continues(slides[start - 1], slides[start])) start -= 1
  while (end + 1 < slides.length && continues(slides[end], slides[end + 1])) end += 1
  return slides.slice(start, end + 1)
}

function tablePages(slide: Slide, slides: Slide[], language: DocumentLanguage): Slide[] {
  const table = slide.table
  if (!table?.columns.length) return [slide]
  const scale = Math.min(...chainOf(slides, slide).map(s => (s.table ? ownScale(s.table) : 1)))
  const size = tableSize(scale)
  const room = tableRoom(table.columns, scale)
  const pages: string[][][] = [[]]
  let used = 0
  for (const row of table.rows) {
    const h = rowHeight(row, size, table.columns.length, scale)
    const page = pages[pages.length - 1] as string[][]
    if (page.length && used + h > room) { pages.push([row]); used = h }
    else { page.push(row); used += h }
  }
  return pages.map((rows, i) => {
    const page = { ...slide, title: i ? withoutContinued(clean(slide.title)) + CONTINUED[language] : slide.title, notes: i ? '' : slide.notes, table: { columns: table.columns, rows } }
    tableScales.set(page, scale)
    return page
  })
}

const isEstimate = (label: string) => /\d\s?E$/.test(label)

function barColors(series: { label: string; value: number }[]): string[] {
  const key = Math.max(...series.filter(p => !isEstimate(p.label)).map(p => p.value))
  return series.map(p => (isEstimate(p.label) ? C.estimate : p.value === key ? C.accent : C.muted))
}

const LAYOUTS: Record<Slide['layout'], LayoutSpec> = {
  title: {
    name: 'Title',
    background: C.paper,
    decor: [{ rect: { x: 0, y: 0, w: cq(1.6), h: H, fill: { color: C.accent }, line: { type: 'none' } } }],
    title: { x: TITLE_X, y: 1.6, w: (W - TITLE_X - PAD.x) * 0.78, h: 2.4, fontSize: pt(4.2), valign: 'bottom' },
    footer: false,
    draw(s, slide) {
      const [first, ...rest] = lines(slide.body)
      if (!first) return
      const box = { x: TITLE_X, y: 4.0 + cq(2.6), w: W - TITLE_X - PAD.x, h: 2 }
      const size = fitSize([first, ...rest], box.w, box.h, BODY_PT, LINE * 1.3)
      s.addText([
        { text: first, options: { bold: true, color: C.ink, breakLine: true } },
        ...rest.map(line => ({ text: line, options: { color: C.caption, breakLine: true } })),
      ], { ...base, ...box, fontSize: size, lineSpacingMultiple: 1.3, fit: 'shrink' })
    },
  },
  section: {
    name: 'Section',
    background: C.header,
    decor: [],
    title: { x: PAD.x, y: SECTION_Y, w: INNER_W, h: 1.4, fontSize: pt(3.6), valign: 'top' },
    footer: true,
    draw(s, slide, ctx) {
      s.addText(String(ctx.section).padStart(2, '0'), { ...base, x: PAD.x, y: 1.5, w: 3, h: cq(7), fontSize: pt(7), bold: true, color: C.accent, valign: 'bottom' })
      const body = lines(slide.body)
      const box = { x: PAD.x, y: SECTION_Y + 1.4 + cq(1.6), w: INNER_W, h: 1 }
      s.addText(body.join('\n') || ' ', { ...base, ...box, fontSize: fitSize(body, box.w, box.h, BODY_PT, LINE), color: C.caption, fit: 'shrink' })
    },
  },
  action: {
    name: 'Action title',
    background: C.paper,
    decor: headerDecor,
    title: headerTitle,
    footer: true,
    draw(s, slide, ctx) {
      const points = lines(slide.body)
      if (points.length) bulletBox(s, points, { x: PAD.x, y: ctx.top, w: INNER_W, h: ctx.bottom - ctx.top })
    },
  },
  chart: {
    name: 'Chart',
    background: C.paper,
    decor: headerDecor,
    title: headerTitle,
    footer: true,
    draw(s, slide, ctx, pptx) {
      const chart = slide.chart
      const plotW = (INNER_W - cq(4)) * 0.72
      const label = clean(chart?.label)
      s.addText(label || ' ', { ...base, x: PAD.x, y: ctx.top, w: plotW, h: 0.3, fontSize: pt(1.2), color: C.caption })
      if (!chart?.series.length) {
        s.addShape('line', { x: PAD.x, y: ctx.bottom - cq(2), w: plotW, h: 0, line: { color: C.ink, width: 0.75 } })
      } else {
        const formats = chart.series.map(p => chartValueFormat(p.value, clean(chart.unit)))
        ctx.labels.push(formats)
        s.addChart(pptx.ChartType.bar, [{
          name: label || 'Series 1',
          labels: chart.series.map(p => clean(p.label)),
          values: chart.series.map(p => p.value),
        }], {
          x: PAD.x, y: ctx.top + 0.3, w: plotW, h: ctx.bottom - ctx.top - 0.3,
          barDir: 'col', barGapWidthPct: 60,
          chartColors: barColors(chart.series),
          showValue: true, dataLabelPosition: 'outEnd', dataLabelFontFace: FONT, dataLabelFontSize: pt(1.45), dataLabelFontBold: true, dataLabelColor: C.ink,
          dataLabelFormatCode: chartValueFormat(0, clean(chart.unit)),
          catAxisLabelFontFace: FONT, catAxisLabelFontSize: pt(1.25), catAxisLabelColor: C.caption, catAxisLineShow: true, catAxisLineColor: C.ink,
          valAxisHidden: true, valGridLine: { style: 'none' }, ...(chart.series.every(p => p.value >= 0) ? { valAxisMinVal: 0 } : {}),
          showLegend: false, lang: LANG,
        })
      }
      const takeaway = lines(slide.body)
      if (!takeaway.length) return
      const x = PAD.x + plotW + cq(4)
      const w = W - PAD.x - x
      const midY = (ctx.top + ctx.bottom) / 2
      const kicker = (pt(1.1) * LINE) / 72
      s.addShape('line', { x, y: midY - 0.75, w: 0, h: 1.5, line: { color: C.accent, width: 3 } })
      s.addText([
        { text: TAKEAWAY[ctx.language], options: { fontSize: pt(1.1), bold: true, color: C.accent, charSpacing: 1, breakLine: true } },
        { text: takeaway.join('\n'), options: { fontSize: fitSize(takeaway, w - cq(2), 1.5 - kicker, BODY_PT, LINE), color: C.ink } },
      ], { ...base, x: x + cq(2), y: midY - 0.75, w: w - cq(2), h: 1.5, valign: 'middle', fit: 'shrink' })
    },
  },
  twoColumn: {
    name: 'Two columns',
    background: C.paper,
    decor: headerDecor,
    title: headerTitle,
    footer: true,
    draw(s, slide, ctx) {
      const cols = slide.columns ?? []
      const gap = cq(4.5)
      const colW = (INNER_W - gap * (cols.length - 1)) / Math.max(cols.length, 1)
      cols.forEach((c, i) => {
        const x = PAD.x + i * (colW + gap)
        const headH = cq(1.9) * 1.6
        s.addText(clean(c.heading) || ' ', { ...base, x, y: ctx.top, w: colW, h: headH, fontSize: pt(1.9), bold: true, color: C.accent, valign: 'bottom' })
        s.addShape('line', { x, y: ctx.top + headH + cq(1), w: colW, h: 0, line: { color: C.accent, width: 2.9 } })
        const y = ctx.top + headH + cq(1) + cq(1.8)
        const points = lines(c.text)
        if (points.length) bulletBox(s, points, { x, y, w: colW, h: ctx.bottom - y })
      })
    },
  },
  table: {
    name: 'Table',
    background: C.paper,
    decor: headerDecor,
    title: headerTitle,
    footer: true,
    pages: tablePages,
    draw(s, slide, ctx) {
      if (!slide.table?.columns.length) return
      const { columns, rows } = slide.table
      const scale = tableScales.get(slide) ?? 1
      const size = tableSize(scale)
      const right = numeric(columns, rows)
      const none = { type: 'none' as const }
      const head: TableCell[] = columns.map((h, c) => ({
        text: clean(h),
        options: { lang: LANG, bold: true, fontSize: Math.round(TABLE_HEAD_PT * scale * 10) / 10, color: C.caption, align: right[c] ? 'right' : 'left', border: [none, none, rule(C.ink, 1.1), none] },
      }))
      const body: TableCell[][] = rows.map((row, r) => row.map((v, c) => ({
        text: clean(v),
        options: { lang: LANG, bold: c === 0, align: right[c] ? 'right' : 'left', border: [none, none, r === rows.length - 1 ? none : rule(C.rule, 0.75), none] },
      })))
      s.addTable([head, ...body], {
        x: PAD.x, y: ctx.top, w: INNER_W, fontFace: FONT, fontSize: size, color: C.ink,
        rowH: [rowHeight(columns, TABLE_HEAD_PT * scale, columns.length, scale), ...rows.map(row => rowHeight(row, size, columns.length, scale))],
        margin: [CELL_PAD.y * 72 * scale, CELL_PAD.x * 72 * scale, CELL_PAD.y * 72 * scale, CELL_PAD.x * 72 * scale], autoPage: false,
      })
    },
  },
}

const titleText = (style: TitleStyle) => ({ ...base, x: style.x, y: style.y, w: style.w, h: style.h, fontSize: style.fontSize, bold: true, align: 'left' as const, valign: style.valign, ...(style.lineSpacingMultiple ? { lineSpacingMultiple: style.lineSpacingMultiple } : {}) })

function build(deck: ExportableDeck, language: DocumentLanguage): { pptx: Pptx; labels: string[][] } {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.title = clean(deck.title)
  pptx.company = 'Legan'
  pptx.author = 'Legan'
  pptx.theme = { headFontFace: FONT, bodyFontFace: FONT }
  for (const spec of Object.values(LAYOUTS)) {
    pptx.defineSlideMaster({
      title: spec.name,
      background: { color: spec.background },
      objects: [...(spec.decor ?? []), { placeholder: { options: { name: 'title', type: 'title', ...titleText(spec.title) }, text: '' } }],
    })
  }
  let section = 0
  let number = 0
  const labels: string[][] = []
  for (const slide of deck.slides) {
    const spec = LAYOUTS[slide.layout]
    if (slide.layout === 'section') section += 1
    for (const page of spec.pages?.(slide, deck.slides, language) ?? [slide]) {
      number += 1
      const s = pptx.addSlide({ masterName: spec.name })
      s.addText(clean(page.title) || ' ', { ...titleText(spec.title), placeholder: 'title', fit: 'shrink' })
      if (spec.footer) footer(s, page, number)
      spec.draw(s, page, { top: BODY_TOP, bottom: spec.footer ? BODY_BOTTOM : H, section, labels, language }, pptx)
      if (page.notes.trim()) s.addNotes(clean(page.notes))
    }
  }
  return { pptx, labels }
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function ownLabels(group: string, formats: string[]): string {
  const style = (/<c:txPr>[\s\S]*?<\/c:txPr>/.exec(group)?.[0] ?? '') + (/<c:dLblPos val="\w+"\/>/.exec(group)?.[0] ?? '')
  const shown = /<c:showLegendKey [\s\S]*?<c:showBubbleSize val="\d"\/>/.exec(group)?.[0] ?? ''
  const own = formats.map((code, i) => `<c:dLbl><c:idx val="${i}"/><c:numFmt formatCode="${attr(code)}" sourceLinked="0"/>${style}${shown}</c:dLbl>`)
  return group.replace('<c:dLbls>', () => '<c:dLbls>' + own.join(''))
}

async function repair(zip: JSZip, labels: string[][], lang: string) {
  const edit = async (path: string, fix: (xml: string) => string) => {
    const f = zip.file(path)
    if (f) zip.file(path, fix(await f.async('string')))
  }
  await edit('ppt/presentation.xml', xml => {
    const notes = /<p:notesMasterIdLst>.*?<\/p:notesMasterIdLst>/.exec(xml)?.[0]
    return notes ? xml.replace(notes, '').replace('<p:sldIdLst>', notes + '<p:sldIdLst>') : xml
  })
  const charts = Object.keys(zip.files).filter(p => /^ppt\/charts\/chart\d+\.xml$/.test(p)).toSorted((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]))
  if (charts.length !== labels.length) throw new Error(`the deck drew ${labels.length} charts and the file holds ${charts.length}`)
  for (const [i, path] of charts.entries()) {
    await edit(path, xml => xml
      .replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/, group => ownLabels(group, labels[i] ?? []))
      .replace(/(<c:barChart>[\s\S]*?<c:axId val="\d+"\/>\s*<c:axId val="\d+"\/>)\s*<c:axId val="\d+"\/>/g, '$1')
      .replace(/(<c:dLbls>[\s\S]*?<\/c:dLbls>)((?:\s*<c:dPt>[\s\S]*?<\/c:dPt>)+)/g, '$2$1'))
  }
  for (const path of Object.keys(zip.files).filter(p => /^ppt\/notesSlides\/[^/]+\.xml$/.test(p))) {
    await edit(path, xml => xml.replace(/<a:p>(<a:r>(?:(?!<\/a:r>)[\s\S])*?<a:t>)([^<]*\r\n[^<]*)(<\/a:t><\/a:r>)(<a:endParaRPr [^>]*\/>)<\/a:p>/g, (_, open: string, text: string, close: string, end: string) =>
      text.split('\r\n').map(line => `<a:p>${line ? open + line + close : ''}${end}</a:p>`).join('')))
  }
  const unused = Object.keys(zip.files).filter(p => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(p))
  for (const path of unused) {
    const layout = await zip.file(path)?.async('string')
    if (!layout || !layout.includes('<p:cSld name="DEFAULT">')) continue
    const name = path.slice(path.lastIndexOf('/') + 1)
    const masterRels = 'ppt/slideMasters/_rels/slideMaster1.xml.rels'
    const id = new RegExp(`<Relationship Id="(rId\\d+)"[^>]*Target="\\.\\./slideLayouts/${name}"/>`).exec(await zip.file(masterRels)?.async('string') ?? '')?.[1]
    if (!id) continue
    await edit(masterRels, xml => xml.replace(new RegExp(`<Relationship Id="${id}"[^>]*/>`), ''))
    await edit('ppt/slideMasters/slideMaster1.xml', xml => xml.replace(new RegExp(`<p:sldLayoutId id="\\d+" r:id="${id}"/>`), ''))
    zip.remove(path)
    zip.remove(`ppt/slideLayouts/_rels/${name}.rels`)
  }
  for (const path of Object.keys(zip.files).filter(p => /^ppt\/(slides|slideLayouts)\/[^/]+\.xml$/.test(p))) {
    const slide = path.startsWith('ppt/slides/')
    await edit(path, xml => xml.replace(/<p:ph\s([^>]*?)\s*\/>/g, (_, attrs: string) => {
      const kept = attrs.trim().split(/\s+/).filter(a => !(slide && a.startsWith('hasCustomPrompt=')))
      return `<p:ph ${kept.join(' ')}/>`
    }))
  }
  await edit('[Content_Types].xml', xml => {
    const kept = xml.replace(/<Override PartName="\/([^"]+)"[^>]*\/>/g, (whole, name: string) => (zip.file(name) ? whole : ''))
    const masters = Object.keys(zip.files)
      .filter(p => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(p) && !kept.includes(`PartName="/${p}"`))
      .map(p => `<Override PartName="/${p}" ContentType="${MASTER_TYPE}"/>`)
    return kept.replace('</Types>', masters.join('') + '</Types>')
  })
  for (const path of Object.keys(zip.files).filter(p => /^ppt\/.*\.xml$/.test(p))) {
    await edit(path, xml => xml.replace(/lang="(?:en-US|vi-VN)"/g, `lang="${lang}"`).replace(/<c:lang val="en-US"\/>/g, `<c:lang val="${lang}"/>`))
  }
}

export async function exportPptx(deck: ExportableDeck, options: ExportOptions = {}): Promise<ExportedFile> {
  const language = deckLanguage(deck.slides)
  const { pptx, labels } = build(deck, language)
  const written = await pptx.write({ outputType: 'uint8array' }) as Uint8Array
  const zip = await JSZip.loadAsync(written)
  await repair(zip, labels, LANGUAGE_MARK[language])
  if (options.at && labels.length) await numberCharts(zip, options.at)
  if (options.at) await setDates(zip, options.at)
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: PPTX_TYPE })
  return { fileName: fileNameFor(deck.title, 'Untitled deck', 'pptx'), contentType: PPTX_TYPE, bytes }
}
