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
import { inOrder, type InOrder } from './inOrder.ts'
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
type List = Extract<RootContent, { type: 'list' }>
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

export const DROPPED = ['image', 'rule', 'note', 'html', 'link', 'language', 'cells'] as const
export type Dropped = (typeof DROPPED)[number]
export type ReadBody = { ok: true; value: DocumentBody; dropped?: Dropped[]; lost?: string[] } | Extract<Result<DocumentBody>, { ok: false }>

type Walk = { src: string; defs: Map<string, string>; out: Draft[]; dropped: Set<Dropped>; used: Set<string>; notes: string[]; inCell?: boolean; misplaced?: string }

const walkOf = (src: string, defs = new Map<string, string>()): Walk => ({ src, defs, out: [], dropped: new Set(), used: new Set(), notes: [] })

function phrasing(nodes: PhrasingContent[], walk: Walk): Run[] {
  const runs: Run[] = []
  const html = openMarks()
  const visit = (node: PhrasingContent, marks: Omit<Run, 'text'>) => {
    const withHtml = (): Omit<Run, 'text'> => ({ ...marks, ...html.marks() })
    switch (node.type) {
      case 'text': {
        const text = node.value.replace(/(?:(?<![ \t])[ \t]+)?\n[ \t]*/g, ' ')
        const isMeant = walk.src[node.position?.start.offset ?? -1] === '&'
        pushRun(runs, runs.at(-1)?.text.endsWith('\n') && !isMeant ? text.replace(/^[ \t]+/, '') : text, withHtml())
        return
      }
      case 'break': pushRun(runs, '\n', withHtml()); return
      case 'inlineCode': pushRun(runs, node.value, { ...withHtml(), code: 1 }); return
      case 'emphasis': for (const c of node.children) visit(c, { ...marks, i: 1 }); return
      case 'strong': for (const c of node.children) visit(c, { ...marks, b: 1 }); return
      case 'delete': for (const c of node.children) visit(c, { ...marks, s: 1 }); return
      case 'link': {
        const href = safeHref(node.url)
        if (!href) walk.dropped.add('link')
        for (const c of node.children) visit(c, href ? { ...marks, href } : marks)
        return
      }
      case 'linkReference': {
        const href = safeHref(walk.defs.get(node.identifier.toLowerCase()))
        if (!href) walk.dropped.add('link')
        walk.used.add(node.identifier.toLowerCase())
        for (const c of node.children) visit(c, href ? { ...marks, href } : marks)
        return
      }
      case 'image': case 'imageReference':
        if (node.type === 'image' && pictureOf(node)) walk.misplaced ??= node.url
        else walk.dropped.add('image')
        if (node.type === 'imageReference') walk.used.add(node.identifier.toLowerCase())
        pushRun(runs, node.alt ?? '', withHtml())
        return
      case 'html': {
        const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?![a-zA-Z0-9])([^>]*)>$/.exec((walk.inCell ? node.value.replace(/\\\|/g, '|') : node.value).trim())
        if (!m) { walk.dropped.add('html'); return }
        const [, close, rawTag, attrs] = m
        const tag = (rawTag as string).toLowerCase()
        if (tag === 'br') { if (!close) pushRun(runs, '\n', withHtml()); return }
        if (close) { html.close(tag); return }
        if (/\/\s*$/.test(attrs ?? '') || !markOfTag(tag)) { walk.dropped.add('html'); return }
        html.open(tag, attrs ?? '')
        if (markOfTag(tag) === 'href' && !html.marks().href) walk.dropped.add('link')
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
  walk.inCell = true
  const rows = node.children.map(row => row.children.map(cell => phrasing(cell.children, walk)))
  walk.inCell = false
  const width = Math.max(1, rows[0]?.length ?? 1)
  if (rows.some(row => row.slice(width).some(runs => textOf(runs).trim()))) walk.dropped.add('cells')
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
      walk.dropped.add('html')
      const tagsEnd = node.value.lastIndexOf('>') + 1
      const words = node.value.slice(0, tagsEnd).replace(/<[^>]*>/g, ' ') + node.value.slice(tagsEnd)
      const runs = phrasing([{ type: 'text', value: words.replace(/\s+/g, ' ').trim() }], walk)
      if (textOf(runs)) push({ type: as?.type ?? 'p', ...inlineFields(runs) })
      return
    }
    case 'code':
      if (node.lang && node.lang !== REPORT_CHART) walk.dropped.add('language')
      push({ type: 'code', text: node.value })
      return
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
    case 'list': node.children.forEach((_, at) => listItem(node, at, walk)); return
    case 'thematicBreak': walk.dropped.add('rule'); return
    case 'definition': walk.notes.push(node.identifier.toLowerCase()); return
    default: return
  }
}

function listItem(node: List, at: number, walk: Walk) {
  const item = node.children[at]
  if (!item) return
  const push = (d: Draft) => walk.out.push(d)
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
  else push({ type: 'ol', ...(walk.out.at(-1)?.type !== 'ol' && number > 1 && number <= LIMITS.listStart && { start: number }), ...fields })
  for (const child of extra) flow(child, walk, null)
}

function contentKey(b: Block | Draft): string {
  const { id: _id, by: _by, ...rest } = b as Block
  return nfc(JSON.stringify(canonical(rest as Draft)))
}

type Segment = { node: RootContent; at: number; text: string; number: number }

function segmentsOf(tree: Root, source: string): Segment[] {
  const textOfNode = ({ position }: RootContent | List['children'][number]) => withoutEnd(source.slice(position?.start.offset, position?.end.offset))
  return tree.children.flatMap((node): Segment[] => {
    if (node.type !== 'list') return [{ node, at: 0, text: textOfNode(node), number: 0 }]
    return node.children.map((item, at) => ({ node, at, text: textOfNode(item), number: node.ordered ? (node.start ?? 1) + at : 0 }))
  })
}

function withoutEnd(text: string): string {
  let end = text.length
  while (end && ' \t\n'.includes(text.charAt(end - 1))) end--
  return text.slice(0, end)
}

const stepText = (text: string) => `\0step${text.replace(/^\d+[.)]/, '')}`
const pictureText = ({ file, alt }: { file: string; alt: string }) => `\0picture:${file}\0${oneLine(alt)}`

function cameAs({ node, text, number }: Segment): string {
  if (number || (node.type === 'list' && node.ordered)) return stepText(text)
  const [only, ...rest] = node.type === 'paragraph' ? node.children : []
  const picture = only && !rest.length ? pictureOf(only) : null
  return picture ? pictureText(picture) : text
}

function wasGivenAs({ block, text }: Piece, charts: boolean): string {
  if (block.type === 'picture') return pictureText(block)
  if (block.type === 'table' && reportChartIn(block) && !charts) return '\0chart'
  return block.type === 'ol' ? stepText(withoutEnd(nfc(text))) : withoutEnd(nfc(text))
}

function formattedFirst(given: readonly Piece[], texts: readonly string[], { same, instead }: InOrder): Map<number, number> {
  const kept = new Map(same)
  const segmentOf = new Map([...same].map(([segment, from]) => [from, segment]))
  const changed = new Set(instead.values())
  const rank = (from: number) => (given[from]?.isWhole ? 2 : 0) + (segmentOf.has(from) ? 0 : 1)
  let open = new Map<string, number[]>()
  const settle = (equal: readonly number[]) => {
    const segments = equal.flatMap(from => segmentOf.get(from) ?? [])
    const chosen = equal.toSorted((a, b) => rank(a) - rank(b)).slice(0, segments.length).toSorted((a, b) => a - b)
    for (const [at, segment] of segments.entries()) kept.set(segment, chosen[at] ?? 0)
  }
  for (const [from, text] of texts.entries()) {
    const equal = open.get(text) ?? []
    if (segmentOf.has(from) || changed.has(from)) {
      for (const [other, all] of open) if (other !== text || changed.has(from)) settle(all)
      open = new Map()
    }
    if (changed.has(from)) continue
    equal.push(from)
    open.set(text, equal)
  }
  for (const equal of open.values()) settle(equal)
  return kept
}

function sameContent(left: ReadonlySet<number>, previous: DocumentBody): (key: string) => number | undefined {
  const pool = Map.groupBy(left, from => contentKey(previous[from] as Block))
  return key => {
    const all = pool.get(key)
    let next = all?.shift()
    while (next !== undefined && !left.has(next)) next = all?.shift()
    return next
  }
}

function startingAt(block: Extract<Block, { type: 'ol' }>, number: number, given: number | null): Block {
  if (number === (block.start ?? 1) || (block.start !== undefined && number === given)) return block
  const { start: _start, ...rest } = block
  return { ...rest, ...(number > 1 && number <= LIMITS.listStart && { start: number }) }
}

export function markdownToBlocks(markdown: string, options: MarkdownToBlocksOptions = {}): ReadBody {
  if (typeof markdown !== 'string') return { ok: false, problems: [problem('report.md', 'must be text')] }
  const source = nfc(withoutControls(markdown.replace(/\r\n?/g, '\n')))
  const refused = guard(source)
  if (refused) return { ok: false, problems: [refused] }
  const tree = parseTree(source)
  const defs = new Map<string, string>()
  for (const node of tree.children) if (node.type === 'definition') defs.set((node as Definition).identifier.toLowerCase(), (node as Definition).url)

  const previous = options.previous ?? []
  const given = piecesOf(previous)
  const segments = segmentsOf(tree, source)
  const texts = given.map(piece => wasGivenAs(piece, options.reportCharts === true))
  const order = inOrder(texts, segments.map(cameAs))
  const { instead } = order
  const same = formattedFirst(given, texts, order)
  const left = new Set(previous.keys())
  for (const from of same.values()) left.delete(from)

  const walk = walkOf(source, defs)
  const found: { segment: number; from: number | undefined }[] = []
  for (const [segment, { node, at }] of segments.entries()) {
    const from = same.get(segment)
    const block = from === undefined ? undefined : previous[from]
    const chart = !block && options.reportCharts && node.type === 'code' && node.lang === REPORT_CHART ? readReportChart(node.value) : null
    if (block) walk.out.push(block)
    else if (chart) walk.out.push(chart.success ? { type: 'table', ...reportChartTable(chart.data) } : { type: 'code', text: node.type === 'code' ? node.value : '' })
    else if (node.type === 'list') listItem(node, at, walk)
    else flow(node, walk, null)
    while (found.length < walk.out.length) found.push({ segment, from })
  }
  if (walk.misplaced) return { ok: false, problems: [problem(walk.misplaced, 'stands inside a list, a table or a line of text. Give it a line of its own, with an empty line before and after it')] }

  const pictures = [...left].flatMap(from => (previous[from]?.type === 'picture' ? [previous[from]] : []))
  const contents = sameContent(left, previous)
  for (const [at, draft] of walk.out.entries()) {
    const one = found[at]
    if (!one || one.from !== undefined) continue
    if (draft.type === 'picture') {
      const known = pictures.findIndex(b => b.file === draft.file)
      const [kept] = known < 0 ? [] : pictures.splice(known, 1)
      if (!kept) return { ok: false, problems: [problem(`picture:${draft.file}`, 'is not in the text you were given, or is there fewer times. You can keep, move or remove a picture that is there, but only a person can add one')] }
      walk.out[at] = { ...draft, width: kept.width, height: kept.height }
    }
    const key = contentKey(draft)
    const beside = instead.get(one.segment)
    one.from = beside !== undefined && left.has(beside) && contentKey(previous[beside] as Block) === key ? beside : contents(key)
    if (one.from !== undefined) left.delete(one.from)
  }

  const taken = new Set(previous.map(b => b.id))
  let seq = 0
  const fresh = options.newBlockId ?? (() => {
    let candidate = `md${++seq}`
    while (taken.has(candidate)) candidate = `md${++seq}`
    return candidate
  })
  const blocks = walk.out.map((draft, at) => {
    const { segment = 0, from } = found[at] ?? {}
    const isFirst = walk.out[at - 1]?.type !== 'ol'
    const kept = from === undefined ? undefined : previous[from]
    if (kept?.type === 'ol' && draft.type === 'ol' && isFirst) return startingAt(kept, draft === kept ? segments[segment]?.number ?? 1 : draft.start ?? 1, previous[(from ?? 0) - 1]?.type === 'ol' ? null : given[from ?? 0]?.number ?? 1)
    if (kept) return kept
    const id = fresh()
    taken.add(id)
    const before = previous[instead.get(segment) ?? -1]
    const start = draft.type === 'ol' && !isFirst && before?.type === 'ol' ? before.start : undefined
    return { id, ...draft, ...(start !== undefined && { start }), ...(options.by !== undefined ? { by: options.by } : {}) } as Block
  })
  const parsed = DocumentBodySchema.safeParse(blocks)
  if (!parsed.success) return { ok: false, problems: problemsOf(parsed.error, 'block') }
  if (walk.notes.some(name => name.startsWith('^') || !walk.used.has(name))) walk.dropped.add('note')
  const lost = [...left].flatMap(from => { const piece = given[from]; return piece && !piece.isWhole ? [piece.text] : [] })
  return { ok: true, value: parsed.data, ...(walk.dropped.size && { dropped: [...walk.dropped] }), ...(lost.length && { lost }) }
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

function splitBreaks(runs: readonly Run[], n: number): string {
  const parts = (runs[n]?.text ?? '').split('\n')
  const isAfterBreak = runs[n - 1]?.text.endsWith('\n')
  return parts.map((part, i) => {
    const text = escapeText(part, { start: n === 0 && i === 0, end: n === runs.length - 1 && i === parts.length - 1 })
    return i || isAfterBreak ? text.replace(/^[ \t]/, c => SPACE_ENTITY[c] as string) : text
  }).join('<br>')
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
    out += r.code ? r.text.split('\n').map(codeSpan).join('<br>') : splitBreaks(runs, n)
  })
  for (let i = open.length - 1; i >= 0; i--) out += closeMarkdown(open[i] as [Exclude<Mark, 'code'>, string | 1])
  return out
}

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '&#124;')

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
    out += splitBreaks(runs, n)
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
  const walk = walkOf(md)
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

const BESIDE_MARKDOWN = /<(?!(?:\/?(?:b|strong|i|em|u|ins|s|strike|del|code|kbd|tt|samp|br)\s*\/?|a\s+href="[^"]*"\s*|\/a\s*)>)/i

const holdsMore = (block: Block): boolean => {
  const html = block.type === 'table' ? block.cellHtml?.flat() ?? [] : 'html' in block ? [block.html] : []
  return html.some(one => !!one && BESIDE_MARKDOWN.test(one))
}

type Piece = { block: Block; text: string; number: number; isWhole: boolean }

function piecesOf(body: DocumentBody): Piece[] {
  let number = 0
  return body.map(block => {
    number = nextNumber(number, block)
    const want = canonical(cleanDraft(block as Draft))
    const isChart = want.type === 'table' && !!want.chartKind
    const markdown = serialize(want, number, inlineMarkdown)
    if (isChart || roundTrips(markdown, want)) return { block, text: markdown, number, isWhole: !holdsMore(block) }
    const text = serialize(want, number, inlineHtml)
    return { block, text, number, isWhole: !holdsMore(block) && roundTrips(text, want) }
  })
}

export function blocksToMarkdown(body: DocumentBody): string {
  const out = piecesOf(body).map(({ block, text }, i) => {
    const prev = body[i - 1]
    const sameList = prev && ((bullet(prev.type) && bullet(block.type)) || (prev.type === 'ol' && block.type === 'ol'))
    return i === 0 ? text : (sameList ? '\n' : '\n\n') + text
  })
  return out.length ? nfc(out.join('')) + '\n' : ''
}
