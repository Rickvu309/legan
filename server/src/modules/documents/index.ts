import type { Module } from '../../platform/index.ts'

export {
  LAYOUTS, LIMITS, parseDeck, parseDocumentBody,
  type Block, type BlockType, type Chart, type Column, type Deck, type DeckFile, type DocumentBody, type Layout, type Problem,
  type Result, type Slide, type SlideTable, type TextBlock,
} from './model.ts'
export { blocksToMarkdown, markdownToBlocks, type MarkdownToBlocksOptions } from './markdown.ts'
export { deckFromJson, deckFromValue, deckToJson, type DeckFromJsonOptions } from './deckJson.ts'
export { exportDocx, type ExportableDocument } from './docx.ts'
export { exportPptx, type ExportableDeck } from './pptx.ts'
export type { ExportedFile, ExportOptions } from './files.ts'

export const documents: Module = {
  name: 'documents',
  migrations: new URL('./migrations/', import.meta.url),
  start: () => ({}),
}
