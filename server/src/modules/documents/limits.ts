export const LIMITS = {
  text: 100_000,
  blocks: 20_000,
  tableRows: 5_000,
  tableColumns: 50,
  slides: 500,
  chartPoints: 200,
  id: 200,
  markdownBytes: 500_000,
  deckJsonBytes: 1_000_000,
  markdownIndent: 48,
  markdownQuoteDepth: 16,
  markdownBracketDepth: 32,
  markdownBracketsPerParagraph: 500,
  markdownDelimitersPerParagraph: 500,
  markdownOpenHtmlPerParagraph: 100,
} as const

export const CONVERT_LIMITS = { ms: 20_000, heapMb: 512, concurrent: 2 } as const
