import { getDocumentProxy } from 'unpdf'
import type { PdfPagesRead } from '../../../../shared/index.ts'
import { LAST_PAGE, LATE, cleanText, linesOf, type ReadLine } from './text.ts'

export const PDF_LIMITS: { pages: PdfPagesRead; ms: number } = { pages: 500, ms: 11_000 }

type Item = { str?: string; hasEOL?: boolean; transform?: number[] }

function* onPage(text: string, page: number): Generator<ReadLine> {
  for (const line of linesOf(text, false)) yield { text: line, page }
}

type Doc = Awaited<ReturnType<typeof getDocumentProxy>>

export function joinPdfItems(items: readonly Item[]): string {
  const parts: string[] = []
  let endedNewline = false
  let lastY: number | null = null
  for (const item of items) {
    if (typeof item.str !== 'string') continue
    const y = item.transform?.[5] ?? null
    if (lastY !== null && y !== null && item.str && Math.abs(y - lastY) > 2 && !endedNewline) {
      parts.push('\n')
      endedNewline = true
    }
    if (item.str) {
      parts.push(item.str)
      endedNewline = item.str.endsWith('\n')
      lastY = y
    }
    if (item.hasEOL) {
      parts.push('\n')
      endedNewline = true
    }
  }
  return parts.join('')
}

async function textOn(doc: Doc, number: number): Promise<string> {
  const page = await doc.getPage(number)
  const content = await page.getTextContent()
  const text = joinPdfItems(content.items as Item[])
  page.cleanup()
  return text
}

async function endsWithoutText(doc: Doc, from: number, deadline: number): Promise<boolean> {
  for (let page = from; page <= doc.numPages; page++) {
    if (performance.now() >= deadline || cleanText(await textOn(doc, page).catch(() => 'unread'))) return false
  }
  return true
}

export async function* pdfLines(bytes: Uint8Array, ms: number = PDF_LIMITS.ms): AsyncGenerator<Iterable<ReadLine>> {
  const deadline = performance.now() + ms
  const doc = await getDocumentProxy(bytes, { verbosity: 0, disableFontFace: true, useSystemFonts: false, stopAtErrors: false })
  const pages = Math.min(doc.numPages, PDF_LIMITS.pages)
  let found = false
  for (let page = 1; page <= pages; page++) {
    if (performance.now() >= deadline) {
      yield [LATE]
      return
    }
    const text = await textOn(doc, page)
    found ||= !!cleanText(text)
    yield onPage(text, page)
  }
  if (doc.numPages > pages && (found || !(await endsWithoutText(doc, pages + 1, deadline)))) yield [LAST_PAGE]
}
