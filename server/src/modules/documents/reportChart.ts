import { z } from 'zod'
import type { PaintedChart } from '../../../../shared/index.ts'
import { nfc } from '../../platform/whole.ts'
import { LIMITS } from './limits.ts'

export type ReportChart = Omit<PaintedChart, 'node'>
export type ReportChartTable = { chartKind: ReportChart['kind']; rows: string[][] }
type HeldTable = { chartKind?: ReportChart['kind'] | undefined; rows: string[][]; cellHtml?: (string | null)[][] | undefined }

export const REPORT_CHART = 'legan-chart'

const MAX_LABEL = 5_000
const MAX_SERIES = 30
const BREAKS = /[\p{Cc}\p{Cs}\u2028\u2029]/u

export const chartKind = z.enum(['column', 'bar', 'line'])
const label = z.string().max(MAX_LABEL).refine(text => !BREAKS.test(text), 'must be one line of plain text')
const named = z.string().transform(nfc).pipe(label)

const chartOf = (name: typeof label | typeof named) => z.strictObject({
  kind: chartKind,
  categories: z.array(name).min(1).max(LIMITS.chartPoints),
  series: z.array(z.strictObject({ name, values: z.array(z.number().nullable()).max(LIMITS.chartPoints) })).min(1).max(MAX_SERIES),
}).superRefine((chart, ctx) => {
  chart.series.forEach(({ values }, at) => {
    if (values.length !== chart.categories.length) ctx.addIssue({ code: 'custom', path: ['series', at, 'values'], message: `has ${values.length} values, but the chart has ${chart.categories.length} categories` })
  })
})

const NamedChart: z.ZodType<ReportChart> = chartOf(named)
const HeldChart: z.ZodType<ReportChart> = chartOf(label)

const Payload = z.string().transform((text, ctx): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    ctx.addIssue({ code: 'custom', message: 'must hold one chart as JSON' })
    return z.NEVER
  }
}).pipe(NamedChart)

const cellOf = (value: number | null | undefined): string => (value === null || value === undefined ? '' : String(value))

const isCell = (cell: string): boolean => cell === '' || (Number.isFinite(Number(cell)) && String(Number(cell)) === cell)

const Table = z.strictObject({
  chartKind,
  rows: z.array(z.array(z.string()).min(2, { abort: true }).max(MAX_SERIES + 1, { abort: true })).min(2, { abort: true }).max(LIMITS.chartPoints + 1, { abort: true }),
}).superRefine(({ rows }, ctx) => {
  const width = rows[0]?.length ?? 0
  if (rows[0]?.[0] !== '') ctx.addIssue({ code: 'custom', path: ['rows', 0, 0], message: 'must be empty in a chart' })
  rows.forEach((row, r) => {
    if (row.length !== width) ctx.addIssue({ code: 'custom', path: ['rows', r], message: `has ${row.length} cells, but the first row has ${width}` })
    row.forEach((cell, c) => {
      const says = r === 0 || c === 0 ? label.safeParse(cell).error?.issues[0]?.message : isCell(cell) ? undefined : 'must be empty or a plain number'
      if (says !== undefined) ctx.addIssue({ code: 'custom', path: ['rows', r, c], message: says })
    })
  })
}).transform(({ chartKind: kind, rows: [head = [], ...body] }): ReportChart => ({
  kind,
  categories: body.map(row => row[0] ?? ''),
  series: head.slice(1).map((name, at) => ({ name, values: body.map(row => (row[at + 1] ? Number(row[at + 1]) : null)) })),
}))

export const readReportChart = (payload: string): z.ZodSafeParseResult<ReportChart> => Payload.safeParse(payload)

export function writeReportChart(chart: ReportChart): string {
  return `\`\`\`${REPORT_CHART}\n${JSON.stringify(HeldChart.parse(chart))}\n\`\`\``
}

export function reportChartTable(chart: ReportChart): ReportChartTable {
  const { kind, categories, series } = HeldChart.parse(chart)
  return { chartKind: kind, rows: [['', ...series.map(({ name }) => name)], ...categories.map((category, at) => [category, ...series.map(({ values }) => cellOf(values[at]))])] }
}

export const reportChartOf = (table: ReportChartTable): z.ZodSafeParseResult<ReportChart> => Table.safeParse(table)

export function reportChartIssues({ chartKind: kind, rows, cellHtml }: HeldTable): z.core.$ZodIssue[] {
  if (!kind) return []
  const issues = reportChartOf({ chartKind: kind, rows }).error?.issues ?? []
  const marked = cellHtml?.findIndex(row => row.some(html => html !== null)) ?? -1
  return marked < 0 ? issues : [...issues, { code: 'custom', path: ['rows', marked], message: 'must be plain text in a chart' }]
}

export function reportChartIn(table: HeldTable): ReportChart | null {
  const { chartKind: kind, rows } = table
  return kind && !reportChartIssues(table).length ? reportChartOf({ chartKind: kind, rows }).data ?? null : null
}
