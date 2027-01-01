import type { DocumentBody } from './model.ts'

export const LIMITS = {
  text: 100_000,
  blocks: 20_000,
  tableRows: 5_000,
  tableColumns: 50,
  slides: 500,
  chartPoints: 200,
  id: 200,
  pictureAlt: 2_000,
  listStart: 32_767,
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

export function tooManyPdfCells(body: DocumentBody): boolean {
  let cells = 0
  for (const block of body) {
    if (block.type !== 'table') continue
    for (const row of block.rows) {
      cells += row.length
      if (cells > 20_000) return true
    }
  }
  return false
}

export const PICTURE_LIMITS = { count: 50, bytes: 25_000_000 } as const

export const KEPT_PICTURES_MS = 2_000

export const CONVERT_HEAP_MB = 512
export const CONVERT_LIMITS = { ms: 15_000, memoryMb: 1_024, dataMb: 2_370, replyBytes: 40 * 1024 * 1024, concurrent: 2, spareMs: 30_000 }
export const COUNT_MS = 10_000
export const CONVERT_TURNS = { waitMs: 60_000, messageMs: 15_000, atStartMs: 10_000, waiting: 50, waitingEach: 5 }

const TEXT_AND_FONTS_BYTES = 8_000_000

export const DECODE_LIMITS = { each: 21_000_000, all: 130_000_000, bytes: CONVERT_LIMITS.replyBytes - TEXT_AND_FONTS_BYTES, ms: 10_000, pixelsPerMs: 3_000 } as const
export type DecodeLimits = Readonly<Record<keyof typeof DECODE_LIMITS, number>>
