import { decodePlain, finish, linesOf, type Extracted, type TextLine } from './text.ts'

function* plainLines(bytes: Uint8Array, numbered: boolean): Generator<TextLine> {
  let row = 0
  for (const text of linesOf(decodePlain(bytes))) {
    row++
    if (text) yield numbered ? { text, row } : { text }
  }
}

async function linesIn(kind: string, bytes: Uint8Array): Promise<Extracted> {
  if (kind === 'docx') return finish((await import('./office.ts')).docxLines(bytes))
  if (kind === 'pptx') return finish((await import('./office.ts')).pptxLines(bytes))
  if (kind === 'xlsx') return finish((await import('./office.ts')).xlsxLines(bytes))
  if (kind === 'pdf') return finish((await import('./pdf.ts')).pdfLines(bytes))
  if (kind === 'txt' || kind === 'md') return finish([plainLines(bytes, false)])
  if (kind === 'csv') return finish([plainLines(bytes, true)])
  throw new Error(`no_reader_for_${kind}`)
}

const isBrokenPdf = (error: unknown) => error instanceof Error && error.name === 'InvalidPDFException'

export const readFileText = (kind: string, bytes: Uint8Array): Promise<Extracted> =>
  linesIn(kind, bytes).catch((error: unknown) => ({ status: 'failed', lines: [], truncated: false, reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown', ...(isBrokenPdf(error) && { damaged: true }) }))
