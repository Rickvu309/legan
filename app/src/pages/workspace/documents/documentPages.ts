import type { CSSProperties } from 'react'
import type { Doc } from '../../../../../shared/index.ts'
import { blockRuns, hasMarks, sliceRuns, toHtml } from './richText.ts'
import type { Run } from './richText.ts'

export type TextStyle = { size: number; line: number; before: number; after: number; bold?: boolean; indent?: number; right?: number; font?: string; color?: string }
type TextType = 'title' | 'h1' | 'h' | 'h3' | 'p' | 'li' | 'check' | 'quote' | 'callout' | 'code' | 'cell'
export type TextContent = { id: string; type: TextType; text?: string; html?: string; mark?: string; runs?: Run[]; by?: string }
export type TableContent = { id: string; type: 'table'; rows: string[][]; text?: string; html?: string; runs?: Run[]; by?: string }
export type ContentBlock = TextContent | TableContent
type TablePart = TableContent & { before: number; hasHeader: boolean }
export type PageBlock = (TextContent & { before: number }) | TablePart
type Named = { id: string; title: string }

export const paper = { width: 595.28, height: 841.89, margin: 72, font: 'Arial' }
export const column = paper.width - 2 * paper.margin
export const px = (pt: number) => pt * 4 / 3
const height = paper.height - 2 * paper.margin - 1
const body: TextStyle = { size: 11, line: 16.5, before: 0, after: 8 }
export const types: Record<TextType, TextStyle> & { table: { before: number; after: number } } = {
  title: { size: 21, line: 27, bold: true, before: 0, after: 16 },
  h1: { size: 16, line: 22, bold: true, before: 16, after: 6 },
  h: { size: 14, line: 19.5, bold: true, before: 14, after: 5 },
  h3: { size: 12, line: 17, bold: true, before: 12, after: 4 },
  p: body,
  li: { ...body, indent: 18, after: 4 },
  check: { ...body, indent: 18, after: 4 },
  quote: { ...body, indent: 12 },
  callout: { ...body, indent: 12, right: 12, before: 4, after: 12 },
  code: { size: 9, line: 13.5, before: 4, after: 12, indent: 8, right: 8, font: 'Courier New' },
  cell: { size: 10, line: 15, before: 0, after: 0 },
  table: { before: 6, after: 10 },
}
export function documentContent(doc: Pick<Doc, 'title' | 'body'>, { workspace, issues, documents }: { workspace: { name: string }; issues: Named[]; documents: Named[] }) {
  let n = 0
  const known: Partial<Record<string, object>> = types
  const blocks = [{ id: 'title', type: 'title' as const, text: doc.title }, ...(doc.body || [])].map((b): ContentBlock => {
    n = b.type === 'ol' ? n + 1 : 0
    if (b.type === 'ol') return { ...b, type: 'li', mark: n + '.' }
    if (b.type === 'doc') return { ...b, type: 'p', text: documents.find(d => d.id === b.ref)?.title || 'Linked document' }
    if (b.type === 'issue') return { ...b, type: 'p', text: [b.ref, issues.find(i => i.id === b.ref)?.title].filter(Boolean).join(' ') }
    if (b.type === 'li' || b.type === 'check') return { ...b, mark: b.type === 'li' ? '•' : b.done ? '☑' : '☐' }
    if (b.type === 'h') return { ...b, type: b.level === 1 ? 'h1' : b.level === 3 ? 'h3' : 'h' }
    return known[b.type] ? b : { ...b, type: 'p' }
  }).map((b): ContentBlock => {
    const runs = b.html && b.type !== 'code' ? blockRuns(b) : []
    return hasMarks(runs) ? { ...b, runs } : b
  })
  const short = (s: string, n: number) => Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join('') + '…' : s
  return { title: doc.title, runningTitle: short(doc.title, 42), workspace: short(workspace.name, 20), blocks }
}

export const typeStyle = (t: TextStyle): CSSProperties => ({
  font: (t.bold ? 'bold ' : '') + t.size + 'pt/' + t.line + 'pt ' + (t.font ? t.font + ', monospace' : paper.font + ', sans-serif'),
  whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', letterSpacing: 'normal',
})

function takeLines(probe: HTMLElement, text: string, style: TextStyle, width: number, lines: number) {
  Object.assign(probe.style, typeStyle(style), { width: width + 'pt' })
  const fits = (n: number) => {
    probe.textContent = text.slice(0, n) || ' '
    return probe.offsetHeight <= Math.round(px(lines * style.line))
  }
  let lo = 0, hi = Math.min(text.length, 1024)
  while (fits(hi)) {
    lo = hi
    if (hi === text.length) break
    hi = Math.min(hi * 2, text.length)
  }
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid
  }
  if (lo < text.length) {
    const cut = text.slice(0, lo).search(/\S+$/)
    if (cut > 0 && fits(cut) && probe.offsetHeight >= px((lines - 1) * style.line)) lo = cut
    else {
      const part = new Intl.Segmenter().segment(text).containing(lo)!
      lo = part.index || part.segment.length
    }
  }
  fits(lo)
  return { head: text.slice(0, lo), tail: text.slice(lo), height: Math.round(probe.offsetHeight / px(style.line)) * style.line }
}

export function paginate(blocks: ContentBlock[], probe: HTMLElement) {
  const pages: PageBlock[][] = [[]]
  let page = pages[0]!, left = height, gap = 0
  function advance() {
    if (!page.length) return
    page = []
    pages.push(page)
    left = height
    gap = 0
  }
  function put(b: TextContent | Omit<TablePart, 'before'>, before: number, size: number) {
    page.push({ ...b, before })
    left -= before + size
    gap = types[b.type].after
  }

  function table(b: TableContent) {
    const width = column / b.rows[0]!.length - 13
    let repeat: { size: number; cells: string[] } | null = null, group: TablePart | null = null
    b.rows.forEach((cells, index) => {
      let row = cells
      const header = index === 0
      do {
        let before = group ? 0 : Math.max(gap, types.table.before)
        const room = () => left - before - (!group && repeat ? repeat.size : 0) - 10
        const fit = (lines: number) => row.map(c => takeLines(probe, c, { ...types.cell, bold: header }, Math.max(1, width), lines))
        let parts = room() >= types.cell.line ? fit(Math.floor(room() / types.cell.line)) : null
        const orphan = header && b.rows.length > 1 && parts && room() - Math.max(...parts.map(p => p.height)) < 25
        const firstDataRow = group?.hasHeader && group.rows.length === 1
        if (!parts || (page.length && (orphan || (!firstDataRow && parts.some(p => p.tail))))) {
          advance()
          group = null
          before = 0
          parts = fit(Math.floor(room() / types.cell.line))
        }
        if (!group) {
          put({ ...b, rows: repeat ? [repeat.cells] : [], hasHeader: header || !!repeat }, before, 1 + (repeat?.size || 0))
          group = page.at(-1) as TablePart
        }
        const size = Math.max(...parts.map(p => p.height)) + 9
        group.rows.push(parts.map(p => p.head))
        left -= size
        row = parts.map(p => p.tail)
        if (row.some(Boolean)) {
          advance()
          group = null
        }
        if (header && size < height / 3 && parts.every((p, i) => p.head === cells[i])) repeat = { size, cells }
      } while (row.some(Boolean))
    })
  }

  for (const b of blocks) {
    if (b.type === 'table') { table(b); continue }
    const style = types[b.type]
    let text = b.text || '', mark = b.mark, runs = b.runs
    do {
      let before = page.length ? Math.max(gap, style.before) : 0
      const minimum = style.line + (style.bold ? style.after + 2 * body.line : 0)
      if (left - before < minimum) { advance(); before = 0 }
      const width = column - (style.indent || 0) - (style.right || 0)
      let part = takeLines(probe, text, style, width, Math.floor((left - before) / style.line))
      if (part.tail && page.length && (style.bold || part.height === style.line)) {
        advance()
        before = 0
        part = takeLines(probe, text, style, width, Math.floor(left / style.line))
      }
      put({ ...b, text: part.head, mark, runs: runs && sliceRuns(runs, 0, part.head.length) }, before, part.height)
      mark = undefined
      text = part.tail
      runs = runs && sliceRuns(runs, part.head.length)
      if (text) advance()
    } while (text)
  }
  return pages
}
