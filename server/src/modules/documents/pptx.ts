import JSZip from 'jszip'
import PptxModule from 'pptxgenjs'
import { nfc, withoutControls } from './inline.ts'
import type { Slide } from './model.ts'
import { fileNameFor, setCoreDates, type ExportedFile, type ExportOptions } from './files.ts'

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

const C = { paper: 'FFFFFF', ink: '202124', caption: '62666D', rule: 'CDCFD2', header: 'F3F4F5', accent: '288164', estimate: 'A3C9BC' }
const FONT = 'Arial'
const LANG = 'vi-VN'
const MASTER_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml'
const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

const PAD = { t: cq(4.6), x: cq(5.2), b: cq(2.6) }
const INNER_W = W - 2 * PAD.x
const base = { fontFace: FONT, lang: LANG, color: C.ink, margin: 0, valign: 'top' as const }
const clean = (s: string | undefined) => withoutControls(nfc(s ?? '').replace(/\r\n?/g, '\n'))
const lines = (s: string | undefined) => clean(s).split('\n').filter(l => l.trim())

type Ctx = { top: number; bottom: number; section: number }

function bullets(list: string[], size: number): TextProps[] {
  return list.map(line => ({
    text: line,
    options: { fontSize: size, bullet: { characterCode: '25A0', indent: cq(2.4) * 72 }, paraSpaceAfter: pt(1.5), breakLine: true },
  }))
}

function header(s: PSlide, slide: Slide): number {
  s.addShape('rect', { x: PAD.x, y: PAD.t, w: cq(3.4), h: cq(0.45), fill: { color: C.accent }, line: { type: 'none' } })
  const y = PAD.t + cq(0.45) + cq(1.5)
  const h = cq(2.55) * 1.25 * 2
  s.addText(clean(slide.title), { ...base, x: PAD.x, y, w: INNER_W, h, fontSize: pt(2.55), bold: true, valign: 'bottom', lineSpacingMultiple: 1.1, fit: 'shrink' })
  const ruleY = y + h + cq(1.8)
  s.addShape('line', { x: PAD.x, y: ruleY, w: INNER_W, h: 0, line: { color: C.rule, width: 0.75 } })
  return ruleY + cq(2.4)
}

function footer(s: PSlide, slide: Slide, number: number): number {
  const h = cq(1.05) * 1.35 * 2
  const y = H - PAD.b - h
  s.addText(clean(slide.source), { ...base, x: PAD.x, y, w: INNER_W - 1, h, fontSize: pt(1.05), color: C.caption, valign: 'bottom' })
  s.addText(String(number), { ...base, x: W - PAD.x - 0.8, y, w: 0.8, h, fontSize: pt(1.05), color: C.caption, align: 'right', valign: 'bottom' })
  return y - cq(1.6)
}

const rule = (color: string, width: number) => ({ type: 'solid' as const, pt: width, color })

const numeric = (columns: string[], rows: string[][]) =>
  columns.map((_, c) => rows.some(r => r[c]) && rows.every(r => !r[c] || /^[\d.,%\s-]+$/.test(r[c] ?? '')))

const LAYOUTS: Record<Slide['layout'], (s: PSlide, slide: Slide, ctx: Ctx, pptx: Pptx) => void> = {
  title(s, slide) {
    s.addShape('rect', { x: 0, y: 0, w: cq(1.6), h: H, fill: { color: C.accent }, line: { type: 'none' } })
    const x = PAD.x + cq(4)
    s.addText(clean(slide.title) || ' ', { ...base, x, y: 1.6, w: (W - x - PAD.x) * 0.78, h: 2.4, fontSize: pt(4.2), bold: true, valign: 'bottom', fit: 'shrink' })
    const [first, ...rest] = lines(slide.body)
    if (first) {
      s.addText([
        { text: first, options: { bold: true, color: C.ink, breakLine: true } },
        ...rest.map(line => ({ text: line, options: { color: C.caption, breakLine: true } })),
      ], { ...base, x, y: 4.0 + cq(2.6), w: W - x - PAD.x, h: 2, fontSize: pt(1.75), lineSpacingMultiple: 1.3 })
    }
  },
  section(s, slide, ctx) {
    s.background = { color: C.header }
    s.addText(String(ctx.section).padStart(2, '0'), { ...base, x: PAD.x, y: 1.5, w: 3, h: cq(7), fontSize: pt(7), bold: true, color: C.accent, valign: 'bottom' })
    s.addText(clean(slide.title) || ' ', { ...base, x: PAD.x, y: 1.5 + cq(7) + cq(2), w: INNER_W, h: 1.4, fontSize: pt(3.6), bold: true, fit: 'shrink' })
    s.addText(lines(slide.body).join('\n') || ' ', { ...base, x: PAD.x, y: 1.5 + cq(7) + cq(2) + 1.4 + cq(1.6), w: INNER_W, h: 1, fontSize: pt(1.75), color: C.caption })
  },
  action(s, slide, ctx) {
    const points = lines(slide.body)
    if (points.length) s.addText(bullets(points, pt(1.75)), { ...base, x: PAD.x, y: ctx.top, w: INNER_W, h: ctx.bottom - ctx.top, lineSpacingMultiple: 1.2 })
  },
  chart(s, slide, ctx, pptx) {
    const chart = slide.chart
    if (!chart?.series.length) return
    const plotW = (INNER_W - cq(4)) * 0.72
    const label = clean(chart.label)
    s.addText(label || ' ', { ...base, x: PAD.x, y: ctx.top, w: plotW, h: 0.3, fontSize: pt(1.2), color: C.caption })
    const unit = clean(chart.unit).replace(/["\\]/g, '')
    s.addChart(pptx.ChartType.bar, [{
      name: label || 'Series 1',
      labels: chart.series.map(p => clean(p.label)),
      values: chart.series.map(p => p.value),
    }], {
      x: PAD.x, y: ctx.top + 0.3, w: plotW, h: ctx.bottom - ctx.top - 0.3,
      barDir: 'col', barGapWidthPct: 60,
      chartColors: chart.series.map(p => (p.label.endsWith('E') ? C.estimate : C.accent)),
      showValue: true, dataLabelPosition: 'outEnd', dataLabelFontFace: FONT, dataLabelFontSize: pt(1.45), dataLabelFontBold: true, dataLabelColor: C.ink,
      dataLabelFormatCode: `#,##0${unit ? `"${/^[%‰°]/.test(unit) ? '' : ' '}${unit}"` : ''}`,
      catAxisLabelFontFace: FONT, catAxisLabelFontSize: pt(1.25), catAxisLabelColor: C.caption, catAxisLineShow: true, catAxisLineColor: C.ink,
      valAxisHidden: true, valGridLine: { style: 'none' }, ...(chart.series.every(p => p.value >= 0) ? { valAxisMinVal: 0 } : {}),
      showLegend: false, lang: LANG,
    })
    const takeaway = lines(slide.body).join('\n')
    if (!takeaway) return
    const x = PAD.x + plotW + cq(4)
    const w = W - PAD.x - x
    const midY = (ctx.top + ctx.bottom) / 2
    s.addShape('line', { x, y: midY - 0.75, w: 0, h: 1.5, line: { color: C.accent, width: 3 } })
    s.addText([
      { text: 'KEY TAKEAWAY', options: { fontSize: pt(1.1), bold: true, color: C.accent, charSpacing: 1, breakLine: true } },
      { text: takeaway, options: { fontSize: pt(1.75), color: C.ink } },
    ], { ...base, x: x + cq(2), y: midY - 0.75, w: w - cq(2), h: 1.5, valign: 'middle' })
  },
  twoColumn(s, slide, ctx) {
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
      if (points.length) s.addText(bullets(points, pt(1.75)), { ...base, x, y, w: colW, h: ctx.bottom - y, lineSpacingMultiple: 1.2 })
    })
  },
  table(s, slide, ctx) {
    if (!slide.table?.columns.length) return
    const { columns, rows } = slide.table
    const right = numeric(columns, rows)
    const none = { type: 'none' as const }
    const head: TableCell[] = columns.map((h, c) => ({
      text: clean(h),
      options: { lang: LANG, bold: true, fontSize: pt(1.3), color: C.caption, align: right[c] ? 'right' : 'left', border: [none, none, rule(C.ink, 1.1), none] },
    }))
    const body: TableCell[][] = rows.map((row, r) => row.map((v, c) => ({
      text: clean(v),
      options: { lang: LANG, bold: c === 0, align: right[c] ? 'right' : 'left', border: [none, none, r === rows.length - 1 ? none : rule(C.rule, 0.75), none] },
    })))
    s.addTable([head, ...body], {
      x: PAD.x, y: ctx.top, w: INNER_W, fontFace: FONT, fontSize: pt(1.6), color: C.ink,
      margin: [cq(1.25) * 72, cq(1.2) * 72, cq(1.25) * 72, cq(1.2) * 72], autoPage: false,
    })
  },
}

function build(deck: ExportableDeck): Pptx {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.title = clean(deck.title)
  pptx.company = 'Legan'
  pptx.author = 'Legan'
  pptx.theme = { headFontFace: FONT, bodyFontFace: FONT }
  let section = 0
  deck.slides.forEach((slide, i) => {
    const s = pptx.addSlide()
    s.background = { color: C.paper }
    if (slide.layout === 'section') section += 1
    const ctx: Ctx = { top: 0, bottom: H, section }
    if (slide.layout !== 'title' && slide.layout !== 'section') ctx.top = header(s, slide)
    if (slide.layout !== 'title') ctx.bottom = footer(s, slide, i + 1)
    LAYOUTS[slide.layout](s, slide, ctx, pptx)
    if (slide.notes.trim()) s.addNotes(clean(slide.notes))
  })
  return pptx
}

async function repair(zip: JSZip) {
  const edit = async (path: string, fix: (xml: string) => string) => {
    const f = zip.file(path)
    if (f) zip.file(path, fix(await f.async('string')))
  }
  await edit('ppt/presentation.xml', xml => {
    const notes = /<p:notesMasterIdLst>.*?<\/p:notesMasterIdLst>/.exec(xml)?.[0]
    return notes ? xml.replace(notes, '').replace('<p:sldIdLst>', notes + '<p:sldIdLst>') : xml
  })
  for (const path of Object.keys(zip.files).filter(p => /^ppt\/charts\/chart\d+\.xml$/.test(p))) {
    await edit(path, xml => xml
      .replace(/(<c:barChart>[\s\S]*?<c:axId val="\d+"\/>\s*<c:axId val="\d+"\/>)\s*<c:axId val="\d+"\/>/g, '$1')
      .replace(/(<c:dLbls>[\s\S]*?<\/c:dLbls>)((?:\s*<c:dPt>[\s\S]*?<\/c:dPt>)+)/g, '$2$1'))
  }
  await edit('[Content_Types].xml', xml => {
    const kept = xml.replace(/<Override PartName="\/([^"]+)"[^>]*\/>/g, (whole, name: string) => (zip.file(name) ? whole : ''))
    const masters = Object.keys(zip.files)
      .filter(p => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(p) && !kept.includes(`PartName="/${p}"`))
      .map(p => `<Override PartName="/${p}" ContentType="${MASTER_TYPE}"/>`)
    return kept.replace('</Types>', masters.join('') + '</Types>')
  })
  for (const path of Object.keys(zip.files).filter(p => /^ppt\/.*\.xml$/.test(p))) {
    await edit(path, xml => xml.replace(/lang="en-US"/g, `lang="${LANG}"`).replace(/<c:lang val="en-US"\/>/g, `<c:lang val="${LANG}"/>`))
  }
}

export async function exportPptx(deck: ExportableDeck, options: ExportOptions = {}): Promise<ExportedFile> {
  const written = await build(deck).write({ outputType: 'uint8array' }) as Uint8Array
  const zip = await JSZip.loadAsync(written)
  await repair(zip)
  if (options.at) await setCoreDates(zip, options.at)
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: PPTX_TYPE })
  return { fileName: fileNameFor(deck.title, 'Untitled deck', 'pptx'), contentType: PPTX_TYPE, bytes }
}
