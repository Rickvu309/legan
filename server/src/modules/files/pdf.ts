import { getDocumentProxy } from 'unpdf'
import { LAST_PAGE, LATE, linesOf, type ReadLine } from './text.ts'

export const PDF_LIMITS = { pages: 500, ms: 11_000 }

type Item = { str?: string; hasEOL?: boolean; transform?: number[] }

function* onPage(text: string, page: number): Generator<ReadLine> {
  for (const line of linesOf(text, false)) yield { text: line, page }
}

export async function* pdfLines(bytes: Uint8Array, ms: number = PDF_LIMITS.ms): AsyncGenerator<Iterable<ReadLine>> {
  const deadline = Date.now() + ms
  const doc = await getDocumentProxy(bytes, { verbosity: 0, disableFontFace: true, useSystemFonts: false, stopAtErrors: false })
  const pages = Math.min(doc.numPages, PDF_LIMITS.pages)
  for (let page = 1; page <= pages; page++) {
    if (Date.now() >= deadline) {
      yield [LATE]
      return
    }
    const content = await (await doc.getPage(page)).getTextContent()
    let text = ''
    let lastY: number | null = null
    for (const item of content.items as Item[]) {
      if (typeof item.str !== 'string') continue
      const y = item.transform?.[5] ?? null
      if (lastY !== null && y !== null && item.str && Math.abs(y - lastY) > 2 && !text.endsWith('\n')) text += '\n'
      text += item.str
      if (item.hasEOL) text += '\n'
      if (item.str) lastY = y
    }
    yield onPage(text, page)
  }
  if (doc.numPages > pages) yield [LAST_PAGE]
}
