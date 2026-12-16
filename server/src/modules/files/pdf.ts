import { getDocumentProxy } from 'unpdf'
import type { TextLine } from './text.ts'

export const PDF_LIMITS = { pages: 500 }

type Item = { str?: string; hasEOL?: boolean; transform?: number[] }

export async function pdfLines(bytes: Uint8Array): Promise<{ lines: TextLine[]; truncated: boolean }> {
  const doc = await getDocumentProxy(bytes, { verbosity: 0, disableFontFace: true, useSystemFonts: false, stopAtErrors: false })
  const pages = Math.min(doc.numPages, PDF_LIMITS.pages)
  const lines: TextLine[] = []
  for (let page = 1; page <= pages; page++) {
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
    for (const line of text.split('\n')) lines.push({ text: line, page })
  }
  return { lines, truncated: doc.numPages > pages }
}
