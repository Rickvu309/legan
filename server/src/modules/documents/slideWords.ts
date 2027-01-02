import type { Slide } from '../../../../shared/index.ts'

const rowsOf = (rows: readonly (readonly (string | number)[])[]): string => rows.map(row => row.join(' | ')).join('\n')

export const slideWords = ({ layout, body, chart, columns, table, notes, source }: Slide): string => [
  body,
  layout === 'chart' && chart?.series.length && rowsOf([[chart.label, chart.unit], ...chart.series.map(({ label, value }) => [label, value])]),
  ...(columns ?? []).map(({ heading, text }) => `${heading}\n${text}`),
  table && rowsOf([table.columns, ...table.rows]),
  source && `Source: ${source}`,
  notes && `Notes: ${notes}`,
].filter(Boolean).join('\n\n')
