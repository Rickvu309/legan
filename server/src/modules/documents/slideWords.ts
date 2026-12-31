import type { Slide } from '../../../../shared/index.ts'

const rowsOf = (rows: readonly (readonly (string | number)[])[]): string => rows.map(row => row.join(' | ')).join('\n')

export const slideWords = ({ body, chart, columns, notes, source }: Slide): string => [
  body,
  chart && rowsOf([[chart.label, chart.unit], ...chart.series.map(({ label, value }) => [label, value])]),
  ...(columns ?? []).map(({ heading, text }) => `${heading}\n${text}`),
  source && `Source: ${source}`,
  notes && `Notes: ${notes}`,
].filter(Boolean).join('\n\n')
