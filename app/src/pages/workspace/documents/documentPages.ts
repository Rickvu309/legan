import type { CSSProperties } from 'react'
import type { Block, Doc, PictureBlock } from '../../../../../shared/index.ts'
import { documentLanguage } from './documentLanguage.ts'
import type { DocumentLanguage } from './documentLanguage.ts'
import { chartInLanguage, columnWidths, endsInTotal, keepsTogether, leadsInto, namesProject, nextNumber, numericColumns, openingOf, typeset, withoutTitle } from './docxText.ts'
import { GRID_INSET, letterhead } from './letterhead.ts'
import type { Grid } from './letterhead.ts'
import { layoutOf, pageLook, pageSetup, px } from './pageLook.ts'
import type { LookTemplate, PageSetup, TextStyle, TextType } from './pageLook.ts'
import { blockRuns, hasMarks, sliceRuns, textOf, toHtml } from './richText.ts'
import { cellsOf } from './tableCells.ts'
import type { Run } from './richText.ts'
import { boxOf } from './pictures.ts'

const TEXT_TYPES: ReadonlySet<string> = new Set(['title', 'p', 'quote', 'callout', 'code'])
export type TextContent = { id: string; type: TextType; text?: string; html?: string; mark?: string; runs?: Run[]; by?: string; after?: number; rule?: boolean; stays?: boolean }
export type TableContent = { id: string; type: 'table'; rows: string[][]; cellHtml?: (string | null)[][]; text?: string; html?: string; runs?: Run[]; by?: string }
export type PictureContent = PictureBlock & { text?: undefined; html?: undefined; runs?: undefined }
export type ContentBlock = TextContent | TableContent | PictureContent
type RuledTable = TableContent & { cells: Run[][][]; widths: number[]; right: boolean[]; total: boolean }
type TablePart = RuledTable & { before: number; hasHeader: boolean }
type GridBlock = Grid & { id: string; type: 'grid'; text?: undefined }
type PrintedPicture = PictureContent & { size: { width: number; height: number } }
type FileBlock = TextContent | RuledTable | GridBlock | PrintedPicture
const CELL_EDGES = 6.5
const TABLE_RULES = 2
const CARRIED = 3
const opens = (size: number, line: number) => (size < 3.5 * line ? size : 2 * line)
const HEADINGS: ReadonlySet<string> = new Set(['h1', 'h', 'h3'])
const LISTS: ReadonlySet<string> = new Set(['li', 'check'])
export type PageBlock = (TextContent & { before: number; rest?: boolean }) | TablePart | ((GridBlock | PrintedPicture) & { before: number })
type Named = { id: string; title: string }

function linkedTitles(body: Block[], type: 'doc' | 'issue', items: Named[]) {
  const pending = new Set<string>()
  for (const b of body) if (b.type === type) pending.add(b.ref)
  const titles = new Map<string, string>()
  if (pending.size === 1) {
    const [ref] = pending
    const match = items.find(item => item.id === ref)
    if (match) titles.set(match.id, match.title)
  } else {
    for (const item of items) {
      if (!pending.delete(item.id)) continue
      titles.set(item.id, item.title)
      if (!pending.size) break
    }
  }
  return titles
}

export function documentContent(doc: Pick<Doc, 'title' | 'body'>, { workspace, issues, documents }: { workspace: { name: string }; issues: Named[]; documents: Named[] }, language: DocumentLanguage = documentLanguage(doc)) {
  let n = 0
  let docTitles: Map<string, string> | undefined, issueTitles: Map<string, string> | undefined
  const body = doc.body || []
  const blocks = [{ id: 'title', type: 'title' as const, text: doc.title }, ...body].map((b): ContentBlock => {
    n = nextNumber(n, b)
    if (b.type === 'ol') return { ...b, type: 'li', mark: n + '.' }
    if (b.type === 'doc') {
      docTitles ??= linkedTitles(body, 'doc', documents)
      return { ...b, type: 'p', text: docTitles.get(b.ref) || 'Linked document' }
    }
    if (b.type === 'issue') {
      issueTitles ??= linkedTitles(body, 'issue', issues)
      return { ...b, type: 'p', text: [b.ref, issueTitles.get(b.ref)].filter(Boolean).join(' ') }
    }
    if (b.type === 'picture') return b
    if (b.type === 'table') return chartInLanguage(b, language)
    if (b.type === 'li' || b.type === 'check') return { ...b, mark: b.type === 'li' ? '•' : b.done ? '☑' : '☐' }
    if (b.type === 'h') return { ...b, type: b.level === 1 ? 'h1' : b.level === 3 ? 'h3' : 'h' }
    return TEXT_TYPES.has(b.type) ? b as ContentBlock : { ...b, type: 'p' }
  }).map((b): ContentBlock => {
    if (b.type === 'picture') return b
    const runs = b.html && b.type !== 'code' ? blockRuns(b) : []
    return hasMarks(runs) ? { ...b, runs } : b
  })
  return { title: doc.title, workspace: workspace.name, blocks }
}

const PIXEL = 0.75
const PICTURE_PAGE = 0.8

export function printedSize(width: unknown, height: unknown, column: number, page: number): { width: number; height: number } {
  const box = boxOf(width, height)
  const wide = Math.min(column, box.width * PIXEL, page * PICTURE_PAGE * box.ratio)
  return { width: wide, height: wide / box.ratio }
}

const cleaned = (b: ContentBlock, { look: { bullet }, column, height }: PageSetup): FileBlock => {
  if (b.type === 'picture') return { ...b, size: printedSize(b.width, b.height, column, height) }
  if (b.type === 'table') {
    const cells = cellsOf(b).map(row => row.map(runs => runs.map(run => (run.code ? run : { ...run, text: typeset(run.text) }))))
    const rows = cells.map(row => row.map(textOf))
    return { ...b, rows, cells, right: numericColumns(rows), total: endsInTotal(rows), widths: columnWidths(rows, column * 20).map(twips => twips / 20) }
  }
  if (b.type === 'code') return b
  const runs = b.runs?.map(run => (run.code ? run : { ...run, text: typeset(run.text) }))
  return { ...b, text: runs ? textOf(runs) : typeset(b.text || ''), ...(runs ? { runs } : {}), ...(b.mark === '•' ? { mark: bullet } : {}) }
}

const OPENING_RULE = 9
type Printed = Pick<Doc, 'title' | 'body' | 'fields' | 'guidelines' | 'project'>
export type Names = Parameters<typeof documentContent>[1] & { projects?: readonly { id: string; name: string }[] | undefined }

export function linkedIn(body: readonly Block[] | null | undefined) {
  const linked = { doc: new Set<string>(), issue: new Set<string>() }
  for (const b of body ?? []) if (b.type === 'doc' || b.type === 'issue') linked[b.type].add(b.ref)
  return linked
}

export function namesFor(linked: ReturnType<typeof linkedIn>, project: Doc['project'], { workspace, issues, documents, projects = [] }: Names) {
  const named = (rows: Named[], ids: ReadonlySet<string>) => (ids.size ? rows.filter(row => ids.has(row.id)).map(({ id, title }) => ({ id, title })) : [])
  return JSON.stringify({
    workspace: { name: workspace.name }, issues: named(issues, linked.issue), documents: named(documents, linked.doc),
    projects: project ? projects.filter(p => p.id === project).map(({ id, name }) => ({ id, name })) : [],
  })
}

export function filePages(doc: Printed, state: Names, template: LookTemplate | null | undefined) {
  const setup = pageSetup(pageLook(template))
  const untitled = withoutTitle(doc.body || [], doc.title)
  const { opening, rest } = !template && doc.title ? openingOf(untitled) : { opening: [], rest: untitled }
  const { look } = setup
  const language = documentLanguage({ ...doc, layout: template && layoutOf(template) })
  const printed = (body: Block[]) => documentContent({ title: doc.title, body }, state, language).blocks.slice(1).map(b => cleaned(b, setup))
  const blocks = printed(rest).map((block, i, all): FileBlock => {
    const after = all[i + 1]
    if (block.type === 'grid' || block.type === 'table' || block.type === 'picture') return block
    return {
      ...block,
      ...(LISTS.has(block.type) && !LISTS.has(after?.type ?? '') ? { after: look.after } : {}),
      ...(HEADINGS.has(block.type) || leadsInto(rest[i]!, rest[i + 1]) ? { stays: true } : {}),
    }
  })
  if (template) {
    const letter = letterhead(setup, { template, title: doc.title, language, fields: doc.fields, guidelines: doc.guidelines })
    const grid = (at: string) => (block: Grid, i: number): GridBlock => ({ ...block, id: block.cells.flat().find(line => line.id)?.id ?? at + i, type: 'grid' })
    return { setup, blocks: [...letter.before.map(grid('before')), ...blocks, ...letter.after.map(grid('after'))] }
  }
  const project = state.projects?.find(p => p.id === doc.project)?.name.trim() ?? ''
  const lines = [
    ...printed(opening) as TextContent[],
    ...(namesProject(doc.title, opening, project) ? [] : [{ id: 'project', text: typeset(project) }]),
  ].map((line, i, all): TextContent => ({ ...line, type: 'opening', ...(i === all.length - 1 ? { after: 12, rule: true } : {}) }))
  const title: TextContent = { id: 'title', type: 'title', text: typeset(doc.title), stays: true }
  return { setup, blocks: doc.title ? [title, ...lines, ...blocks] : blocks }
}

export const fontStack = (font: string) => (font === 'Calibri' ? "Calibri, 'Legan Page', sans-serif" : `'${font}', ${/times|serif|cambria|georgia/i.test(font) ? 'serif' : 'sans-serif'}`)

export const typeStyle = (t: TextStyle, font: string): CSSProperties => ({
  font: (t.italic ? 'italic ' : '') + (t.bold ? 'bold ' : '') + t.size + 'pt/' + t.line + 'pt ' + (t.font ? t.font + ', monospace' : fontStack(font)),
  textTransform: t.caps ? 'uppercase' : 'none',
  whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', letterSpacing: 'normal', textIndent: (t.first || 0) + 'pt', textAlign: t.align || 'left',
})

function draw(node: HTMLElement, text: string, runs: Run[] | undefined) {
  if (runs && text && hasMarks(runs)) node.innerHTML = toHtml(runs)
  else node.textContent = text || ' '
}

function takeLines(probe: HTMLElement, text: string, runs: Run[] | undefined, style: TextStyle, width: number, lines: number, font: string) {
  Object.assign(probe.style, typeStyle(style, font), { width: width + 'pt' })
  const fits = (n: number) => {
    draw(probe, text.slice(0, n), runs && sliceRuns(runs, 0, n))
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
    const cut = text.slice(0, lo).search(/(?<!\S)\S+$/)
    if (cut > 0 && fits(cut) && probe.offsetHeight >= px((lines - 1) * style.line)) lo = cut
    else {
      const part = new Intl.Segmenter().segment(text).containing(lo)!
      lo = part.index || part.segment.length
    }
  }
  fits(lo)
  return { head: text.slice(0, lo), tail: text.slice(lo), height: Math.round(probe.offsetHeight / px(style.line)) * style.line }
}

type Measured = { text: string; runs?: Run[] | undefined; style: TextStyle; width: number }

function heightsOf(probe: HTMLElement, items: Measured[], font: string) {
  const nodes = items.map(({ text, runs, style, width }) => {
    const node = document.createElement('div')
    Object.assign(node.style, typeStyle(style, font), { width: width + 'pt' })
    draw(node, text, runs)
    return node
  })
  probe.removeAttribute('style')
  probe.replaceChildren(...nodes)
  const heights = nodes.map((node, i) => Math.round(node.offsetHeight / px(items[i]!.style.line)) * items[i]!.style.line)
  probe.replaceChildren()
  return heights
}

export function paginate(blocks: FileBlock[], probe: HTMLElement, { look, types, column, height, paper }: PageSetup) {
  const pages: PageBlock[][] = [[]]
  let page = pages[0]!, left = height, gap = 0, blank = 0, sizes: number[] = []
  const above = (before = 0) => (page.length ? blank + Math.max(gap, before) : 0)
  function advance() {
    if (!page.length) return
    const lead = page.findLastIndex(b => !('stays' in b && b.stays)) + 1
    const carried = lead > 0 && page.length - lead <= CARRIED ? page.splice(lead) : [], heights = sizes.slice(lead)
    page = []
    pages.push(page)
    left = height
    gap = 0
    blank = 0
    sizes = []
    carried.forEach((b, i) => put(b as TextContent, above(types[(b as TextContent).type].before), heights[i]!))
  }
  function put(b: TextContent | GridBlock | PrintedPicture | Omit<TablePart, 'before'>, before: number, size: number) {
    page.push({ ...b, before })
    sizes.push(size)
    left -= before + size
    blank = b.type === 'table' ? types.p.line : 0
    gap = 'after' in b && b.after != null ? b.after : types[b.type === 'picture' ? 'p' : b.type].after
  }

  const widthOf = (style: TextStyle) => column - (style.indent || 0) - (style.right || 0)
  const cellStyle = (b: RuledTable, r: number) => ({ ...types.cell, bold: r === 0 || (b.total && r === b.rows.length - 1) })
  const cellWidth = (b: RuledTable, i: number) => Math.max(1, b.widths[i]! - 10)
  const measured = heightsOf(probe, blocks.flatMap((b): Measured[] => (
    b.type === 'table' ? b.rows.flatMap((row, r) => row.map((text, i) => ({ text, runs: b.cells[r]![i], style: cellStyle(b, r), width: cellWidth(b, i) })))
      : b.type === 'grid' ? b.cells.flatMap((lines, i) => lines.map(({ text, style }) => ({ text, style, width: b.widths[i]! - (b.widths.length > 1 ? 2 * GRID_INSET : 0) })))
        : b.type === 'picture' ? (b.alt.trim() ? [{ text: b.alt, style: types.p, width: column }] : [])
        : [{ text: b.text || '', runs: b.runs, style: types[b.type], width: widthOf(types[b.type]) }]
  )), paper.font).values()
  const next = () => measured.next().value!
  const whole = blocks.map(b => (b.type === 'table' ? b.rows.map(row => row.map(next)) : b.type === 'grid' ? b.cells.map(lines => lines.map(next)) : b.type === 'picture' ? [[b.size.height, b.alt.trim() ? next() : 0]] : [[next()]]))

  function grid(b: GridBlock, tall: number[][]) {
    const inside = (i: number) => b.widths[i]! - (b.widths.length > 1 ? 2 * GRID_INSET : 0)
    let cells = b.cells.map((lines, i) => lines.map((line, j) => ({ ...line, height: tall[i]![j]! })))
    let lead = b.above ?? 0
    do {
      if (page.length && left - above(lead) < Math.max(...cells.map(lines => (lines[0] ? lines[0].style.before + lines[0].style.line : 0)))) advance()
      const room = left - above(lead)
      const rest: typeof cells = [], heights: number[] = []
      const taken = cells.map((lines, i) => {
        const own: typeof lines = []
        let used = 0, at = 0
        for (; at < lines.length; at++) {
          const line = lines[at]!, { style } = line
          if (used + style.before + line.height <= room + .01) { own.push(line); used += style.before + line.height + style.after; continue }
          const fits = Math.floor((room - used - style.before) / style.line)
          if (fits < 1) break
          const { head, tail, height: size } = takeLines(probe, line.text, undefined, style, inside(i), fits, paper.font)
          own.push({ ...line, text: head, height: size })
          used += style.before + size
          if (tail) {
            const more = { ...style, before: 0 }
            rest[i] = [{ ...line, text: tail, style: more, height: takeLines(probe, tail, undefined, more, inside(i), 9999, paper.font).height }, ...lines.slice(at + 1)]
          }
          break
        }
        rest[i] ??= lines.slice(at + (at < lines.length && own.length > at ? 1 : 0))
        heights[i] = used
        return own
      })
      const more = rest.some(lines => lines.length)
      put({ ...b, cells: taken, ...(more ? { after: 0 } : {}) }, above(lead), Math.max(...heights))
      cells = rest
      lead = 0
      if (more) advance()
    } while (cells.some(lines => lines.length))
  }

  function table(b: RuledTable, tall: number[][]) {
    const sizes = tall.map(row => Math.max(...row) + CELL_EDGES), last = b.rows.length - 1, together = keepsTogether(b.rows)
    const needs = (r: number) => (r === 0 ? sizes.slice(0, together ? undefined : 3) : !together && r === last - 1 ? sizes.slice(r) : [sizes[r]!]).reduce((sum, size) => sum + size, 0)
    let repeat: { size: number; cells: string[]; runs: Run[][] } | null = null, group: TablePart | null = null
    const room = () => left - (group ? 0 : above() + TABLE_RULES + (repeat?.size ?? 0))
    b.rows.forEach((cells, index) => {
      let row = cells, runs = b.cells[index]!
      const need = needs(index) <= height ? needs(index) : sizes[index]!
      if (page.length && need > room()) { advance(); group = null }
      do {
        if (page.length && room() < types.cell.line + CELL_EDGES) { advance(); group = null }
        const lines = Math.max(1, Math.floor((room() - CELL_EDGES) / types.cell.line + .001))
        const whole = row === cells
        const parts = row.map((text, i) => (whole && tall[index]![i]! <= lines * types.cell.line + .01 ? { head: text, tail: '', height: tall[index]![i]! }
          : takeLines(probe, text, runs[i], cellStyle(b, index), cellWidth(b, i), lines, paper.font)))
        if (!group) {
          put({ ...b, rows: repeat ? [repeat.cells] : [], cells: repeat ? [repeat.runs] : [], total: false, hasHeader: index === 0 || !!repeat }, above(), TABLE_RULES + (repeat?.size ?? 0))
          group = page.at(-1) as TablePart
        }
        const size = Math.max(...parts.map(p => p.height)) + CELL_EDGES
        group.rows.push(parts.map(p => p.head))
        group.cells.push(parts.map((p, i) => sliceRuns(runs[i]!, 0, p.head.length)))
        if (b.total && index === last) group.total = true
        left -= size
        row = parts.map(p => p.tail)
        runs = parts.map((p, i) => sliceRuns(runs[i]!, p.head.length))
        if (row.some(Boolean)) { advance(); group = null }
        if (index === 0 && whole && size < height / 3 && parts.every(p => !p.tail)) repeat = { size, cells, runs: b.cells[0]! }
      } while (row.some(Boolean))
    })
  }

  blocks.forEach((b, at) => {
    if (b.type === 'table') return table(b, whole[at]!)
    if (b.type === 'grid') return grid(b, whole[at]!)
    if (b.type === 'picture') {
      const [tall, words] = whole[at]![0]! as [number, number]
      const shown = Math.max(1, Math.min(tall, height - words))
      if (page.length && left - above(types.p.before) < shown + words) advance()
      return put({ ...b, size: { width: b.size.width * shown / tall, height: shown } }, above(types.p.before), shown + words)
    }
    const style = types[b.type], width = widthOf(style), edge = b.rule ? OPENING_RULE : 0, hangs = style.bold ? 0 : style.line - style.size * types.cell.line / types.cell.size, size = whole[at]![0]![0]!
    const follower = blocks[at + 1]
    const hanging = types.p.line * (1 - 1 / look.line)
    const kept = !follower || follower.type === 'table' || follower.type === 'grid' ? 0 : follower.type === 'picture' ? whole[at + 1]![0]![0]! : opens(whole[at + 1]![0]![0]!, types[follower.type].line)
    let text = b.text || '', mark = b.mark, runs = b.runs, rest = false
    do {
      const shape = rest && style.first ? { ...style, first: 0 } : style
      const fit = (lines: number) => (!rest && size <= lines * style.line + .01 ? { head: text, tail: '', height: size } : takeLines(probe, text, runs, shape, width, lines, paper.font))
      let before = above(style.before)
      if (left - before + (b.stays ? hanging : hangs) < (b.stays ? size + (b.after ?? style.after) + kept : style.line + edge) && size < height) { advance(); before = above(style.before) }
      let part = fit(Math.floor((left - before + hangs) / style.line))
      if (part.tail && page.length && (style.bold || part.height === style.line)) {
        advance()
        before = above(style.before)
        part = fit(Math.floor((left - before + hangs) / style.line))
      }
      if (part.tail && !style.bold) {
        const lines = Math.round(part.height / style.line)
        if (takeLines(probe, part.tail, runs && sliceRuns(runs, part.head.length), { ...style, first: 0 }, width, 2, paper.font).height === style.line) {
          if (lines === 2 && page.length) { advance(); before = above(style.before) }
          part = fit(lines === 2 ? Math.floor((left - before + hangs) / style.line) : Math.max(1, lines - 1))
        }
      }
      put({ ...b, text: part.head, mark, runs: runs && sliceRuns(runs, 0, part.head.length), ...(rest ? { rest } : {}), ...(rest || part.tail ? { stays: false } : {}) }, before, part.height + edge)
      rest = true
      mark = undefined
      text = part.tail
      runs = runs && sliceRuns(runs, part.head.length)
      if (text) advance()
    } while (text)
  })
  return pages
}
