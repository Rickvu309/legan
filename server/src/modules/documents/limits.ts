export const LIMITS = {
  text: 100_000,
  blocks: 20_000,
  tableRows: 5_000,
  tableColumns: 50,
  slides: 500,
  chartPoints: 200,
  id: 200,
  pictureAlt: 2_000,
  pictureSide: 100_000,
  markdownBytes: 500_000,
  deckJsonBytes: 1_000_000,
  markdownIndent: 48,
  markdownQuoteDepth: 16,
  markdownBracketDepth: 32,
  markdownBracketsPerParagraph: 500,
  markdownDelimitersPerParagraph: 500,
  markdownOpenHtmlPerParagraph: 100,
} as const

export const PICTURE_LIMITS = { count: 50, bytes: 25_000_000 } as const

export const DECODED_PIXELS = { each: 40_000_000, all: 260_000_000, checked: 1_000_000_000 } as const

export const PDF_PICTURE_BYTES = 38_000_000

export const CONVERT_HEAP_MB = 512
export const CONVERT_LIMITS = { ms: 15_000, memoryMb: 1_024, dataMb: 2_370, replyBytes: 40 * 1024 * 1024, concurrent: 2, spareMs: 30_000 }
export const CONVERT_TURNS = { waitMs: 60_000, messageMs: 15_000, atStartMs: 10_000, waiting: 50, waitingEach: 5 }
