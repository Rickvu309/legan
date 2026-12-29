import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { gfmTaskListItemFromMarkdown } from 'mdast-util-gfm-task-list-item'
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough'
import { gfmTable } from 'micromark-extension-gfm-table'
import { gfmTaskListItem } from 'micromark-extension-gfm-task-list-item'
import { nfc } from '../../platform/whole.ts'
import { nestedContainers } from './containers.ts'
import { blockRuns, inlineFields, markOfTag, MARK_ORDER, openMarks, pushRun, safeHref, tableFields, tableRuns, textOf, withoutControls, type Mark, type Run } from './inline.ts'
import { nextNumber } from './docxText.ts'
import { itemLimit, LIMITS, problem, problemsOf, type Block, type DocumentBody, type Problem, type Result } from './model.ts'
import { readReportChart, REPORT_CHART, reportChartIn, reportChartTable, writeReportChart } from './reportChart.ts'
import { DocumentBodySchema } from './schemas.ts'
import { underlinedHeadings } from './underline.ts'

type Root = ReturnType<typeof fromMarkdown>
type RootContent = Root['children'][number]
type Nodes = Root | RootContent
type Paragraph = Extract<RootContent, { type: 'paragraph' }>
type PhrasingContent = Paragraph['children'][number]
type Table = Extract<RootContent, { type: 'table' }>
type Definition = Extract<RootContent, { type: 'definition' }>
type BlockContent = RootContent

type Draft = Block extends infer B ? (B extends Block ? Omit<B, 'id' | 'by'> : never) : never

export type MarkdownToBlocksOptions = {
  previous?: DocumentBody
  newBlockId?: () => string
  reportCharts?: boolean
  by?: string
}

function parseTree(markdown: string): Root {
  return fromMarkdown(markdown, {
    extensions: [gfmTable(), gfmStrikethrough(), gfmTaskListItem(), underlinedHeadings, nestedContainers],
    mdastExtensions: [gfmTableFromMarkdown(), gfmStrikethroughFromMarkdown(), gfmTaskListItemFromMarkdown()],
  })
}

const CONTAINER = /^[ \t]*(?:>|[-+*][ \t]|\d{1,9}[.)][ \t])/

const HTML_ENDS = /<!--|<\?|<!\[CDATA\[|<!(?=[a-zA-Z])|(?:--!?|\?|\]\])?>/g
const OPENED_BY: Record<string, string> = { '-->': '<!--', '?>': '<?', ']]>': '<![CDATA[' }
const emptyCount = () => ({ depth: 0, brackets: 0, delimiters: 0, html: new Map<string, number>() })

type Refusal = { line: number; says: string }

function nestedTooDeep(lines: readonly string[]): Refusal | null {
  for (const [line, text] of lines.entries()) {
    const indent = /^[ \t]*/.exec(text)?.[0].replace(/\t/g, '    ').length ?? 0
    if (indent > LIMITS.markdownIndent) return { line, says: `is indented more than ${LIMITS.markdownIndent} spaces` }
    let rest = text
    for (let depth = 0, m = CONTAINER.exec(rest); m; m = CONTAINER.exec(rest)) {
      if (++depth > LIMITS.markdownQuoteDepth) return { line, says: `nests quotes or lists more than ${LIMITS.markdownQuoteDepth} levels deep` }
      rest = rest.slice(m[0].length)
    }
  }
  return null
}

const INLINE = ['attention', 'autolink', 'characterEscape', 'characterReference', 'codeText', 'hardBreakEscape', 'htmlText', 'labelEnd', 'labelStartImage', 'labelStartLink']

type Kind = 'code' | 'row'

function linesApart(lines: readonly string[]): Map<number, Kind> {
  const source = lines.join('\n')
  const apart = new Map<number, Kind>()
  const visit = (node: Nodes) => {
    const { start, end } = node.position ?? {}
    const kind = node.type === 'table' ? 'row' : node.type === 'code' ? 'code' : null
    if (!kind) { if ('children' in node) node.children.forEach(visit); return }
    if (start && end) for (let line = start.line; line <= end.line; line++) apart.set(line - 1, kind)
  }
  visit(fromMarkdown(source, { extensions: [gfmTable(), underlinedHeadings, nestedContainers, { disable: { null: INLINE } }], mdastExtensions: [gfmTableFromMarkdown()] }))
  return apart
}

const ITEM = /^ {0,3}[-+*] {1,4}[^ \t]/

function crowded(lines: readonly string[], apart: ReadonlyMap<number, Kind>): Refusal | null {
  let block = emptyCount()
  for (const [n, line] of lines.entries()) {
    if (!line.trim() || apart.get(n) === 'code') { block = emptyCount(); continue }
    if (apart.get(n) === 'row' || ITEM.test(line)) block = emptyCount()
    const count = apart.get(n) === 'row' ? emptyCount() : block
    const refusal = (says: string): Refusal => ({ line: n, says })
    for (const [end] of line.matchAll(HTML_ENDS)) {
      if (end.endsWith('>')) {
        count.html.delete('<!')
        count.html.delete(OPENED_BY[end] ?? '')
        continue
      }
      const opened = (count.html.get(end) ?? 0) + 1
      if (opened > LIMITS.markdownOpenHtmlPerParagraph) return refusal(`opens more than ${LIMITS.markdownOpenHtmlPerParagraph} HTML comments or instructions in a paragraph without closing them`)
      count.html.set(end, opened)
    }
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (c === '\\') i++
      else if (c === '[') {
        if (++count.depth > LIMITS.markdownBracketDepth) return refusal(`opens more than ${LIMITS.markdownBracketDepth} square brackets without closing them`)
        if (++count.brackets > LIMITS.markdownBracketsPerParagraph) return refusal(`takes a paragraph past ${LIMITS.markdownBracketsPerParagraph} square brackets`)
      }
      else if (c === ']' && count.depth > 0) count.depth--
      else if ((c === '*' || c === '_' || c === '~') && ++count.delimiters > LIMITS.markdownDelimitersPerParagraph) {
        return refusal(`takes a paragraph past ${LIMITS.markdownDelimitersPerParagraph} unescaped * _ ~ characters`)
      }
    }
  }
  return null
}

export function pastLimit(lines: readonly string[], first = 0): Refusal | null {
  let found = crowded(lines, new Map())
  for (let end = first; found && end < lines.length;) {
    end = Math.max(found.line + 2, end * 8)
    if (end * 2 > lines.length) end = lines.length
    found = crowded(lines, linesApart(lines.slice(0, end)))
    if (found && found.line < end - 1) break
  }
  return found
}

function certainBlocks(lines: readonly string[]): number {
  let count = 0
  let boundary = true
  let inList = false
  for (const line of lines) {
    if (/<|`{3}|~{3}/.test(line)) break
    const root: boolean = (boundary || inList) && /^[-+*] \p{L}/u.test(line)
    const child: boolean = inList && /^  [-+*] \p{L}/u.test(line)
    inList = root || child
    if (inList || (boundary && /^\p{L}/u.test(line))) count++
    boundary = line === ''
  }
  return count
}

function guard(markdown: string): Problem | null {
  if (Buffer.byteLength(markdown, 'utf8') > LIMITS.markdownBytes) return problem('report.md', `is larger than ${LIMITS.markdownBytes / 1_000_000} MB`)
  const lines = markdown.split('\n')
  const nested = nestedTooDeep(lines)
  const readable = nested ? lines.slice(0, nested.line) : lines
  const found = pastLimit(readable) ?? nested
  if (found) return problem('report.md', `line ${found.line + 1} ${found.says}`)
  if (certainBlocks(lines) > LIMITS.blocks) return { path: [], where: 'document', message: `document ${itemLimit(LIMITS.blocks)}` }
  return null
}

type Walk = { src: string; defs: Map<string, string>; out: Draft[]; starts?: ReadonlySet<number>; misplaced?: string }

function phrasing(nodes: PhrasingContent[], walk: Walk): Run[] {
  const runs: Run[] = []
  const html = openMarks()
  const visit = (node: PhrasingContent, marks: Omit<Run, 'text'>) => {
    const withHtml = (): Omit<Run, 'text'> => ({ ...marks, ...html.marks() })
    switch (node.type) {
      case 'text': {
        const text = node.value.replace(/(?:(?<![ \t])[ \t]+)?\n[ \t]*/g, ' ')
        pushRun(runs, runs.at(-1)?.text.endsWith('\n') ? text.trimStart() : text, withHtml())
        return
      }
      case 'break': pushRun(runs, '\n', withHtml()); return
      case 'inlineCode': pushRun(runs, node.value, { ...withHtml(), code: 1 }); return
      case 'emphasis': for (const c of node.children) visit(c, { ...marks, i: 1 }); return
      case 'strong': for (const c of node.children) visit(c, { ...marks, b: 1 }); return
      case 'delete': for (const c of node.children) visit(c, { ...marks, s: 1 }); return
      case 'link': {
        const href = safeHref(node.url)
        for (const c of node.children) visit(c, href ? { ...marks, href } : marks)
        return
      }
      case 'linkReference': {
        const href = safeHref(walk.defs.get(node.identifier.toLowerCase()))
        for (const c of node.children) visit(c, href ? { ...marks, href } : marks)
        return
      }
      case 'image': case 'imageReference': if (node.type === 'image' && pictureOf(node)) walk.misplaced ??= node.url; pushRun(runs, node.alt ?? '', withHtml()); return
      case 'html': {
        const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?![a-zA-Z0-9])([^>]*)>$/.exec(node.value.trim())
        if (!m) return
        const [, close, rawTag, attrs] = m
        const tag = (rawTag as string).toLowerCase()
        if (tag === 'br') { if (!close) pushRun(runs, '\n', withHtml()); return }
        if (close) { html.close(tag); return }
        if (/\/\s*$/.test(attrs ?? '') || !markOfTag(tag)) return
        html.open(tag, attrs ?? '')
        return
      }
      default: return
    }
  }
  for (const n of nodes) visit(n, {})
  return runs
}

const CALLOUT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i

function startsUnescaped(node: Nodes, walk: Walk, char: string): boolean {
  const at = node.position?.start.offset
  return at !== undefined && walk.src[at] === char
}

const PICTURE = /^picture:(.+)$/

const oneLine = (alt: string) => nfc(withoutControls(alt)).replace(/\s+/g, ' ').trim()

function pictureOf(node: PhrasingContent): Extract<Draft, { type: 'picture' }> | null {
  const file = node.type === 'image' ? PICTURE.exec(node.url)?.[1] : undefined
  return file && node.type === 'image' ? { type: 'picture', file, alt: oneLine(node.alt ?? ''), width: 0, height: 0 } : null
}

function legan(node: Paragraph): Draft | null {
  const [only, ...rest] = node.children
  if (!only || rest.length || only.type !== 'link') return null
  const m = /^legan:(issue|doc)\/(.+)$/.exec(only.url)
  if (!m) return null
  try {
    return { type: m[1] as 'issue' | 'doc', ref: decodeURIComponent(m[2] as string) }
  } catch {
    return null
  }
}

function tableCells(node: Table, walk: Walk): Run[][][] {
  const rows = node.children.map(row => row.children.map(cell => phrasing(cell.children, walk)))
  const width = Math.max(1, rows[0]?.length ?? 1)
  return rows.map(r => Array.from({ length: width }, (_, c) => r[c] ?? []))
}

type As = { type: 'quote' | 'callout' } | null

function flow(node: RootContent | BlockContent, walk: Walk, as: As) {
  const push = (d: Draft) => walk.out.push(d)
  switch (node.type) {
    case 'heading': {
      const runs = phrasing(node.children, walk)
      push({ type: 'h', ...(node.depth === 1 ? { level: 1 as const } : node.depth > 2 ? { level: 3 as const } : {}), ...inlineFields(runs) })
      return
    }
    case 'paragraph': {
      const link = as ? null : legan(node)
      if (link) { push(link); return }
      let words: PhrasingContent[] = []
      const flush = () => {
        const runs = phrasing(words, walk)
        if (words.length === node.children.length || textOf(runs).trim()) push({ type: as?.type ?? 'p', ...inlineFields(runs) })
        words = []
      }
      for (const child of node.children) {
        const picture = pictureOf(child)
        if (!picture) {
          words.push(child)
          continue
        }
        flush()
        push(picture)
      }
      if (words.length) flush()
      return
    }
    case 'html': {
      if (/^<br\s*\/?>$/i.test(node.value.trim())) { push({ type: as?.type ?? 'p', text: '' }); return }
      const tagsEnd = node.value.lastIndexOf('>') + 1
      const words = node.value.slice(0, tagsEnd).replace(/<[^>]*>/g, ' ') + node.value.slice(tagsEnd)
      const runs = phrasing([{ type: 'text', value: words.replace(/\s+/g, ' ').trim() }], walk)
      if (textOf(runs)) push({ type: as?.type ?? 'p', ...inlineFields(runs) })
      return
    }
    case 'code': push({ type: 'code', text: node.value }); return
    case 'table': push({ type: 'table', ...tableFields(tableCells(node, walk)) }); return
    case 'blockquote': {
      if (!node.children.length) { push({ type: as?.type ?? 'quote', text: '' }); return }
      let kind: As = as ?? { type: 'quote' }
      node.children.forEach((child, i) => {
        if (i === 0 && child.type === 'paragraph' && startsUnescaped(child, walk, '[')) {
          const first = child.children[0]
          if (first?.type === 'text' && CALLOUT.test(first.value)) {
            kind = { type: 'callout' }
            const value = first.value.replace(CALLOUT, '')
            const children: PhrasingContent[] = [...(value ? [{ ...first, value }] : []), ...child.children.slice(1)]
            const lead = children[0]
            if (lead?.type === 'break') children.shift()
            push({ type: 'callout', ...inlineFields(phrasing(children, walk)) })
            return
          }
        }
        flow(child, walk, kind)
      })
      return
    }
    case 'list': {
      node.children.forEach((item, at) => {
        const number = (node.start ?? 1) + at
        const [first, ...rest] = item.children
        let checked = item.checked
        let lead: Run[] = []
        let tail = rest
        if (first?.type === 'paragraph') {
          const only = first.children.length === 1 ? first.children[0] : undefined
          if ((checked === null || checked === undefined) && only?.type === 'text' && /^\[( |x|X)\]$/.test(only.value) && startsUnescaped(first, walk, '[')) checked = only.value !== '[ ]'
          else lead = phrasing(first.children, walk)
        } else if (first) tail = item.children
        const extra: (BlockContent | RootContent)[] = []
        for (const child of tail) {
          if (child.type === 'paragraph' && !extra.length) {
            const more = phrasing(child.children, walk)
            if (lead.length) for (const run of [{ text: '\n' }, ...more]) pushRun(lead, run.text, run)
            else lead = more
          } else extra.push(child)
        }
        const fields = inlineFields(lead)
        if (checked !== null && checked !== undefined) push({ type: 'check', done: checked, ...fields })
        else if (!node.ordered) push({ type: 'li', ...fields })
        else push({ type: 'ol', ...(walk.out.at(-1)?.type !== 'ol' && walk.starts?.has(number) && { start: number }), ...fields })
        for (const child of extra) flow(child, walk, null)
      })
      return
    }
    default: return
  }
}

function contentKey(b: Block | Draft): string {
  const { id: _id, by: _by, ...rest } = b as Block
  return nfc(JSON.stringify(canonical(rest as Draft)))
}

export function markdownToBlocks(markdown: string, options: MarkdownToBlocksOptions = {}): Result<DocumentBody> {
  if (typeof markdown !== 'string') return { ok: false, problems: [problem('report.md', 'must be text')] }
  const source = nfc(withoutControls(markdown.replace(/\r\n?/g, '\n')))
  const refused = guard(source)
  if (refused) return { ok: false, problems: [refused] }
  const tree = parseTree(source)
  const defs = new Map<string, string>()
  for (const node of tree.children) if (node.type === 'definition') defs.set((node as Definition).identifier.toLowerCase(), (node as Definition).url)
  const previous = options.previous ?? []
  const walk: Walk = { src: source, defs, out: [], starts: new Set(previous.flatMap(b => (b.type === 'ol' && b.start ? [b.start] : []))) }
  for (const node of tree.children) {
    if (!options.reportCharts || node.type !== 'code' || node.lang !== REPORT_CHART) { flow(node, walk, null); continue }
    const chart = readReportChart(node.value)
    walk.out.push(chart.success ? { type: 'table', ...reportChartTable(chart.data) } : { type: 'code', text: node.value })
  }

  if (walk.misplaced) return { ok: false, problems: [problem(walk.misplaced, 'stands inside a list, a table or a line of text. Give it a line of its own, with an empty line before and after it')] }

  const pictures = previous.filter(b => b.type === 'picture')
  for (const [at, draft] of walk.out.entries()) {
    if (draft.type !== 'picture') continue
    const known = pictures.findIndex(b => b.file === draft.file)
    const [kept] = known < 0 ? [] : pictures.splice(known, 1)
    if (!kept) return { ok: false, problems: [problem(`picture:${draft.file}`, 'is not in the text you were given, or is there fewer times. You can keep, move or remove a picture that is there, but only a person can add one')] }
    walk.out[at] = { ...draft, width: kept.width, height: kept.height }
  }
  const pool = new Map<string, Block[]>()
  for (const b of previous) {
    const key = contentKey(b)
    pool.set(key, [...(pool.get(key) ?? []), b])
  }
  const taken = new Set(previous.map(b => b.id))
  let seq = 0
  const fresh = options.newBlockId ?? (() => {
    let candidate = `md${++seq}`
    while (taken.has(candidate)) candidate = `md${++seq}`
    return candidate
  })
  const blocks = walk.out.map(draft => {
    const match = pool.get(contentKey(draft))?.shift()
    if (match?.type === 'ol' && draft.type === 'ol') {
      const { start: _start, ...kept } = match
      return { ...kept, ...(draft.start && { start: draft.start }) }
    }
    if (match) return match
    const id = fresh()
    taken.add(id)
    return { id, ...draft, ...(options.by !== undefined ? { by: options.by } : {}) } as Block
  })
  const parsed = DocumentBodySchema.safeParse(blocks)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, problems: problemsOf(parsed.error, 'block') }
}

function canonical(b: Draft): Draft {
  switch (b.type) {
    case 'code': return { type: 'code', text: b.text }
    case 'table': return { type: 'table', ...(reportChartIn(b) && { chartKind: b.chartKind }), ...tableFields(tableRuns(b)) }
    case 'picture': return { type: 'picture', file: b.file, alt: oneLine(b.alt), width: 0, height: 0 }
    case 'issue': case 'doc': return { type: b.type, ref: b.ref }
    case 'h': return { type: 'h', ...(b.level === 1 || b.level === 3 ? { level: b.level } : {}), ...inlineFields(blockRuns(b)) }
    case 'check': return { type: 'check', done: b.done, ...inlineFields(blockRuns(b)) }
    default: return { type: b.type, ...inlineFields(blockRuns(b)) }
  }
}

const SPACE_ENTITY: Record<string, string> = { ' ': '&#32;', '\t': '&#9;' }

function escapeText(text: string, at: { start: boolean; end: boolean }): string {
  let out = text
    .replace(/[\\`*_~[\]<>|]/g, '\\$&')
    .replace(/&(?=#?[A-Za-z0-9]+;)/g, '\\&')
  if (at.start) {
    out = out.replace(/^[ \t]/, c => SPACE_ENTITY[c] as string)
      .replace(/^([#=+-])/, '\\$1')
      .replace(/^(\d+)([.)])/, '$1\\$2')
  }
  if (at.end) out = out.replace(/[ \t]$/, c => SPACE_ENTITY[c] as string)
  return out
}

function destination(href: string): string {
  const safe = href.replace(/&(?=#?[A-Za-z0-9]+;)/g, '\\&')
  return /[\s()<>\\]/.test(href) ? `<${safe.replace(/[\\<>]/g, '\\$&')}>` : safe
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(t => t.length))
  const fence = '`'.repeat(longest + 1)
  const pad = /^[ `]|[ `]$/.test(text) && text.trim() !== '' ? ' ' : ''
  return fence + pad + text + pad + fence
}

const MD_OPEN: Record<Exclude<Mark, 'href' | 'code'>, string> = { b: '**', i: '*', s: '~~', u: '<u>' }
const MD_CLOSE: Record<Exclude<Mark, 'href' | 'code'>, string> = { b: '**', i: '*', s: '~~', u: '</u>' }
const MD_ORDER: Exclude<Mark, 'code'>[] = ['href', 'b', 'i', 's', 'u']

function splitBreaks(text: string, at: { start: boolean; end: boolean }, encode: (part: string, at: { start: boolean; end: boolean }) => string): string {
  const parts = text.split('\n')
  return parts.map((part, i) => encode(part, { start: at.start && i === 0, end: at.end && i === parts.length - 1 })).join('<br>')
}

const closeMarkdown = (frame: [Exclude<Mark, 'code'>, string | 1]) => (frame[0] === 'href' ? `](${destination(String(frame[1]))})` : MD_CLOSE[frame[0]])

function inlineMarkdown(runs: Run[]): string {
  let out = ''
  let open: [Exclude<Mark, 'code'>, string | 1][] = []
  runs.forEach((r, n) => {
    const want: [Exclude<Mark, 'code'>, string | 1][] = []
    for (const k of MD_ORDER) { const v = r[k]; if (v) want.push([k, v]) }
    let same = 0
    while (same < open.length && same < want.length && open[same]?.[0] === want[same]?.[0] && open[same]?.[1] === want[same]?.[1]) same++
    for (let i = open.length - 1; i >= same; i--) out += closeMarkdown(open[i] as [Exclude<Mark, 'code'>, string | 1])
    for (let i = same; i < want.length; i++) {
      const [k] = want[i] as [Exclude<Mark, 'code'>, string | 1]
      out += k === 'href' ? '[' : MD_OPEN[k]
    }
    open = want
    const at = { start: n === 0, end: n === runs.length - 1 }
    out += r.code ? r.text.split('\n').map(codeSpan).join('<br>') : splitBreaks(r.text, at, escapeText)
  })
  for (let i = open.length - 1; i >= 0; i--) out += closeMarkdown(open[i] as [Exclude<Mark, 'code'>, string | 1])
  return out
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const closeHtml = ([k]: [Mark, string | 1]) => (k === 'href' ? '</a>' : `</${k}>`)

function inlineHtml(runs: Run[]): string {
  let out = ''
  let open: [Mark, string | 1][] = []
  runs.forEach((r, n) => {
    const want: [Mark, string | 1][] = []
    for (const k of MARK_ORDER) { const v = r[k]; if (v) want.push([k, v]) }
    let same = 0
    while (same < open.length && same < want.length && open[same]?.[0] === want[same]?.[0] && open[same]?.[1] === want[same]?.[1]) same++
    for (let i = open.length - 1; i >= same; i--) out += closeHtml(open[i] as [Mark, string | 1])
    for (let i = same; i < want.length; i++) {
      const [k, v] = want[i] as [Mark, string | 1]
      out += k === 'href' ? `<a href="${escapeAttr(String(v))}">` : `<${k}>`
    }
    open = want
    out += splitBreaks(r.text, { start: n === 0, end: n === runs.length - 1 }, escapeText)
  })
  for (let i = open.length - 1; i >= 0; i--) out += closeHtml(open[i] as [Mark, string | 1])
  return out
}

const tableCell = (markdown: string) => markdown.replace(/(?<!\\)\|/g, '\\|')

function serialize(b: Draft, number: number, inline: (runs: Run[]) => string): string {
  const content = (x: { text: string; html?: string | undefined }) => inline(blockRuns(x))
  switch (b.type) {
    case 'p': return b.text ? content(b) : '<br>'
    case 'h': {
      const marks = '#'.repeat(b.level === 1 ? 1 : b.level === 3 ? 3 : 2)
      const s = content(b).replace(/#$/, '\\#')
      return s ? `${marks} ${s}` : marks
    }
    case 'li': return b.text ? `- ${content(b)}` : '-'
    case 'ol': return b.text ? `${number}. ${content(b)}` : `${number}.`
    case 'check': return `- [${b.done ? 'x' : ' '}]${b.text ? ' ' + content(b) : ''}`
    case 'quote': return b.text ? `> ${content(b)}` : '>'
    case 'callout': return b.text ? `> [!NOTE]\n> ${content(b)}` : '> [!NOTE]'
    case 'code': {
      const text = withoutControls(b.text.replace(/\r\n?/g, '\n'))
      const longest = Math.max(0, ...(text.match(/`{3,}/g) ?? []).map(t => t.length))
      const fence = '`'.repeat(Math.max(3, longest + 1))
      return `${fence}\n${text}${text ? '\n' : ''}${fence}`
    }
    case 'table': {
      const chart = reportChartIn(b)
      if (chart) return writeReportChart(chart)
      const [head = [], ...body] = tableRuns(b)
      const line = (row: Run[][]) => `| ${row.map(runs => tableCell(inline(runs))).join(' | ')} |`
      return [line(head), `|${head.map(() => ' --- ').join('|')}|`, ...body.map(line)].join('\n')
    }
    case 'picture': return `![${escapeText(b.alt, { start: true, end: true })}](picture:${destination(b.file)})`
    case 'issue': case 'doc':
      return `[${escapeText(b.ref, { start: true, end: true })}](legan:${b.type}/${encodeURIComponent(b.ref)})`
  }
}

function roundTrips(md: string, want: Draft): boolean {
  const tree = parseTree(md)
  const walk: Walk = { src: md, defs: new Map(), out: [] }
  for (const node of tree.children) flow(node, walk, null)
  return walk.out.length === 1 && JSON.stringify(canonical(walk.out[0] as Draft)) === JSON.stringify(want)
}

function cleanRuns(runs: Run[]): Run[] {
  const merged: Run[] = []
  for (const r of runs) pushRun(merged, withoutControls(r.text.replace(/\r\n?/g, '\n')), r)
  return merged
}

function cleanText<T extends { text: string; html?: string | undefined }>(b: T): T {
  const { html: _html, ...rest } = b
  return { ...rest, ...inlineFields(cleanRuns(blockRuns(b))) } as T
}

function cleanDraft(b: Draft): Draft {
  if (b.type === 'table') return { type: 'table', ...(b.chartKind && { chartKind: b.chartKind }), ...tableFields(tableRuns(b).map(row => row.map(cleanRuns))) }
  if (b.type === 'issue' || b.type === 'doc' || b.type === 'picture' || b.type === 'code') return b
  return cleanText(b)
}

const bullet = (t: string | undefined) => t === 'li' || t === 'check'

export function blocksToMarkdown(body: DocumentBody): string {
  const out: string[] = []
  let number = 0
  body.forEach((block, i) => {
    const prev = body[i - 1]
    number = nextNumber(number, block)
    const want = canonical(cleanDraft(block as Draft))
    let md = serialize(want, number, inlineMarkdown)
    if (!(want.type === 'table' && want.chartKind) && !roundTrips(md, want)) md = serialize(want, number, inlineHtml)
    const sameList = prev && ((bullet(prev.type) && bullet(block.type)) || (prev.type === 'ol' && block.type === 'ol'))
    out.push(i === 0 ? md : (sameList ? '\n' : '\n\n') + md)
  })
  return out.length ? nfc(out.join('')) + '\n' : ''
}
