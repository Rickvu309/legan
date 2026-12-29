import { z } from 'zod'
import { LIMITS } from './limits.ts'
import { chartKind, reportChartIssues } from './reportChart.ts'
import type { Block, Chart, Column, Deck, DeckFile, DocumentBody, Layout, Slide, SlideTable } from './model.ts'

const id = z.string().min(1).max(LIMITS.id)
const text = z.string().max(LIMITS.text)
const by = z.string().max(LIMITS.id).optional()

const inline = { id, text, html: text.optional(), by }

const Paragraph = z.strictObject({ type: z.literal('p'), ...inline })
const Heading = z.strictObject({ type: z.literal('h'), level: z.literal([1, 2, 3]).optional(), ...inline })
const Bullet = z.strictObject({ type: z.literal('li'), ...inline })
const Numbered = z.strictObject({ type: z.literal('ol'), start: z.int().min(2).max(LIMITS.listStart).optional(), ...inline })
const Check = z.strictObject({ type: z.literal('check'), done: z.boolean(), ...inline })
const Quote = z.strictObject({ type: z.literal('quote'), ...inline })
const Callout = z.strictObject({ type: z.literal('callout'), ...inline })
const Code = z.strictObject({ type: z.literal('code'), id, text, by })
const Table = z.strictObject({
  type: z.literal('table'),
  id,
  chartKind: chartKind.optional(),
  rows: z.array(z.array(text).min(1).max(LIMITS.tableColumns)).min(1).max(LIMITS.tableRows),
  cellHtml: z.array(z.array(text.nullable()).max(LIMITS.tableColumns)).max(LIMITS.tableRows).optional(),
  text: z.literal('').optional(),
  by,
})
export const pixels = z.unknown().transform(size => (typeof size === 'number' && size >= 1 ? Math.min(Math.round(size), LIMITS.pictureSide) : 1))
const Picture = z.strictObject({ type: z.literal('picture'), id, file: id, alt: z.string().max(LIMITS.pictureAlt), width: pixels, height: pixels, by })
const IssueLink = z.strictObject({ type: z.literal('issue'), id, ref: id, by })
const DocLink = z.strictObject({ type: z.literal('doc'), id, ref: id, by })

const BlockSchema = z.discriminatedUnion('type', [Paragraph, Heading, Bullet, Numbered, Check, Quote, Callout, Code, Table, Picture, IssueLink, DocLink])

function startOnlyOnSteps(block: unknown): unknown {
  if (typeof block !== 'object' || block === null || !('start' in block) || ('type' in block && block.type === 'ol')) return block
  const { start: _start, ...rest } = block
  return rest
}

const documentBody = z.array(z.preprocess(startOnlyOnSteps, BlockSchema)).max(LIMITS.blocks).superRefine((blocks, ctx) => {
  const seen = new Map<string, number>()
  blocks.forEach((b, i) => {
    const first = seen.get(b.id)
    if (first !== undefined) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `"${b.id}" is already used by block ${first + 1}` })
    else seen.set(b.id, i)
    if (b.type === 'table' && b.chartKind) reportChartIssues(b).forEach(issue => ctx.addIssue({ ...issue, path: [i, ...issue.path] }))
    else if (b.type === 'table') {
      const width = b.rows[0]?.length ?? 0
      b.rows.forEach((row, r) => {
        if (row.length !== width) ctx.addIssue({ code: 'custom', path: [i, 'rows', r], message: `has ${row.length} cells, but the first row has ${width}` })
      })
    }
  })
})


export const LAYOUTS = ['title', 'action', 'chart', 'twoColumn', 'table', 'section'] as const

const ChartSchema = z.strictObject({
  label: text,
  unit: text,
  series: z.array(z.strictObject({ label: text, value: z.number().finite() })).max(LIMITS.chartPoints),
})
const ColumnSchema = z.strictObject({ heading: text, text })
const SlideTableSchema = z.strictObject({
  columns: z.array(text).max(LIMITS.tableColumns),
  rows: z.array(z.array(text).max(LIMITS.tableColumns)).max(LIMITS.tableRows),
})

const slideFields = {
  layout: z.enum(LAYOUTS),
  chart: ChartSchema.optional(),
  columns: z.array(ColumnSchema).max(LIMITS.tableColumns).optional(),
  table: SlideTableSchema.optional(),
}

type SlideShape = Pick<Slide, 'layout' | 'chart' | 'columns' | 'table'>

type DeckSlideShape = SlideShape & { id?: string | undefined }
export type EmptyChartAllowed = (slide: DeckSlideShape) => boolean

function layoutRules(slide: DeckSlideShape, ctx: z.RefinementCtx, at: (string | number)[], emptyChart: EmptyChartAllowed) {
  if (slide.layout === 'chart') {
    if (!slide.chart) ctx.addIssue({ code: 'custom', path: [...at, 'chart'], message: 'is missing: a chart slide needs a chart' })
    else if (!slide.chart.series.length && !emptyChart(slide)) ctx.addIssue({ code: 'custom', path: [...at, 'chart', 'series'], message: 'needs at least one point' })
  }
  if (slide.layout === 'twoColumn' && slide.columns?.length !== 2) {
    ctx.addIssue({ code: 'custom', path: [...at, 'columns'], message: `must hold exactly two columns, not ${slide.columns?.length ?? 0}` })
  }
  if (slide.layout === 'table') {
    if (!slide.table) ctx.addIssue({ code: 'custom', path: [...at, 'table'], message: 'is missing: a table slide needs a table' })
    else if (!slide.table.columns.length) ctx.addIssue({ code: 'custom', path: [...at, 'table', 'columns'], message: 'needs at least one column heading' })
  }
  if (slide.table) {
    const width = slide.table.columns.length
    slide.table.rows.forEach((row, r) => {
      if (row.length !== width) ctx.addIssue({ code: 'custom', path: [...at, 'table', 'rows', r], message: `has ${row.length} cells, but the table has ${width} column headings` })
    })
  }
}

const SlideSchema = z.strictObject({ id, title: text, body: text, notes: text, source: text, ...slideFields })

function deckRules(slides: DeckSlideShape[], ctx: z.RefinementCtx, emptyChart: EmptyChartAllowed) {
  const seen = new Map<string, number>()
  slides.forEach((s, i) => {
    layoutRules(s, ctx, ['slides', i], emptyChart)
    if (s.id === undefined) return
    const first = seen.get(s.id)
    if (first !== undefined) ctx.addIssue({ code: 'custom', path: ['slides', i, 'id'], message: `"${s.id}" is already used by slide ${first + 1}` })
    else seen.set(s.id, i)
  })
}

const deckShape = z.strictObject({ slides: z.array(SlideSchema).max(LIMITS.slides) }).superRefine((deck, ctx) => deckRules(deck.slides, ctx, () => true))

const deckFileSchema = (emptyChart: EmptyChartAllowed) => z.strictObject({
  slides: z.array(z.strictObject({
    id: id.optional(),
    title: text.optional(),
    body: text.optional(),
    notes: text.optional(),
    source: text.optional(),
    ...slideFields,
  })).max(LIMITS.slides),
}).superRefine((deck, ctx) => deckRules(deck.slides, ctx, emptyChart))

const deckFileShape = deckFileSchema(() => false)

export const DocumentBodySchema: z.ZodType<DocumentBody> = documentBody
export const DeckSchema: z.ZodType<Deck> = deckShape
export const DeckFileSchema = (emptyChart: EmptyChartAllowed = () => false): z.ZodType<DeckFile> => deckFileSchema(emptyChart)

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Expect<T extends true> = T

export type SchemasMatchWrittenTypes = [
  Expect<Same<z.infer<typeof BlockSchema>, Block>>,
  Expect<Same<z.infer<typeof documentBody>, DocumentBody>>,
  Expect<Same<(typeof LAYOUTS)[number], Layout>>,
  Expect<Same<z.infer<typeof ChartSchema>, Chart>>,
  Expect<Same<z.infer<typeof ColumnSchema>, Column>>,
  Expect<Same<z.infer<typeof SlideTableSchema>, SlideTable>>,
  Expect<Same<z.infer<typeof SlideSchema>, Slide>>,
  Expect<Same<z.infer<typeof deckShape>, Deck>>,
  Expect<Same<z.infer<typeof deckFileShape>, DeckFile>>,
]
