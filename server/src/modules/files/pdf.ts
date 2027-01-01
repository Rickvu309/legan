import { getDocumentProxy } from 'unpdf'
import type { PdfPagesRead } from '../../../../shared/index.ts'
import { tabled, type Columns, type Item, type Line } from './pdfTables.ts'
import { LAST_PAGE, LATE, cleanText, linesOf, type ReadLine } from './text.ts'

export const PDF_LIMITS: { pages: PdfPagesRead; ms: number } = { pages: 500, ms: 11_000 }

function* onPage(text: string, page: number): Generator<ReadLine> {
  for (const line of linesOf(text, false)) yield { text: line, page }
}

type Doc = Awaited<ReturnType<typeof getDocumentProxy>>

function linesOn(items: readonly Item[]): Line[] {
  let line: Line = { text: '', items: [], whole: true }
  const lines = [line]
  let endedNewline = false
  let lastY: number | null = null
  const next = () => {
    lines.push(line = { text: '', items: [], whole: true })
    endedNewline = true
  }
  for (const item of items) {
    if (typeof item.str !== 'string') continue
    const y = item.transform?.[5] ?? null
    if (lastY !== null && y !== null && item.str && Math.abs(y - lastY) > 2 && !endedNewline) next()
    if (item.str) {
      line.text += item.str
      line.items.push(item)
      if (item.str.includes('\n')) line.whole = false
      endedNewline = item.str.endsWith('\n')
      lastY = y
    }
    if (item.hasEOL) next()
  }
  return lines
}

export const joinPdfItems = (items: readonly Item[]): string => linesOn(items).map(line => line.text).join('\n')

async function itemsOn(doc: Doc, number: number): Promise<Item[]> {
  const page = await doc.getPage(number)
  const content = await page.getTextContent()
  page.cleanup()
  return content.items as Item[]
}

async function endsWithoutText(doc: Doc, from: number, deadline: number): Promise<boolean> {
  for (let page = from; page <= doc.numPages; page++) {
    if (performance.now() >= deadline || cleanText(await itemsOn(doc, page).then(joinPdfItems, () => 'unread'))) return false
  }
  return true
}

export async function* pdfLines(bytes: Uint8Array, ms: number = PDF_LIMITS.ms): AsyncGenerator<Iterable<ReadLine>> {
  const deadline = performance.now() + ms
  const doc = await getDocumentProxy(bytes, { verbosity: 0, disableFontFace: true, useSystemFonts: false, stopAtErrors: false })
  const pages = Math.min(doc.numPages, PDF_LIMITS.pages)
  let found = false
  let columns: Columns = null
  for (let page = 1; page <= pages; page++) {
    if (performance.now() >= deadline) {
      yield [LATE]
      return
    }
    const read = tabled(linesOn(await itemsOn(doc, page)), columns)
    columns = read.columns
    const text = read.texts.join('\n')
    found ||= !!cleanText(text)
    yield onPage(text, page)
  }
  if (doc.numPages > pages && (found || !(await endsWithoutText(doc, pages + 1, deadline)))) yield [LAST_PAGE]
}
