import type { BulletBlock, CalloutBlock, CheckBlock, HeadingBlock, NumberedBlock, ParagraphBlock, PictureBlock, QuoteBlock } from '../../../../../shared/index.ts'

export type MarkKey = 'href' | 'code' | 'b' | 'i' | 'u' | 's'
type Flag = number | boolean
export type Marks = { href?: string; code?: Flag; b?: Flag; i?: Flag; u?: Flag; s?: Flag }
export type Run = Marks & { text: string }
type Attrs = Record<string, string>
type TagToken = { text?: undefined; tag: string; close: boolean; attrs: Attrs; selfClosing: boolean }
type Token = TagToken | { text: string }
type Kind = { type: 'code' } | Pick<HeadingBlock, 'type' | 'level'> | Pick<CheckBlock, 'type' | 'done'> | { type: (BulletBlock | NumberedBlock | QuoteBlock | CalloutBlock | ParagraphBlock)['type'] }
export type Table = { rows: string[][]; cellHtml?: (string | null)[][] }
type PastedPicture = Omit<PictureBlock, 'id' | 'by'>
export type PastedBlock = { type: 'code'; text: string } | ({ type: 'table' } & Table) | PastedPicture | (Exclude<Kind, { type: 'code' }> & { runs: Run[] })

export const ZWSP = '​'
const ORDER: MarkKey[] = ['href', 'code', 'b', 'i', 'u', 's']
const ALIAS: Record<string, Exclude<MarkKey, 'href'>> = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', ins: 'u', s: 's', strike: 's', del: 's', code: 'code', kbd: 'code', tt: 'code', samp: 'code' }
const VOID = new Set(['br', 'img', 'input', 'hr', 'meta', 'link', 'col', 'wbr', 'source', 'area', 'base', 'embed', 'param', 'track'])
const SKIP = new Set(['script', 'style', 'head', 'title', 'template', 'noscript', 'svg', 'math', 'button', 'select', 'textarea', 'iframe', 'object'])
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'blockquote', 'pre', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'hr', 'address', 'details', 'summary', 'caption'])

const NAMED: Record<string, number> = { amp: 38, lt: 60, gt: 62, quot: 34, apos: 39, nbsp: 32, ensp: 32, emsp: 32, thinsp: 32, ndash: 8211, mdash: 8212, hellip: 8230, lsquo: 8216, rsquo: 8217, ldquo: 8220, rdquo: 8221, bull: 8226, middot: 183, copy: 169, reg: 174, trade: 8482, shy: 0 }
export function decode(s: string) {
  return s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, e: string) => {
    if (e[0] !== '#') return Object.hasOwn(NAMED, e) ? (NAMED[e] ? String.fromCodePoint(NAMED[e]) : '') : m
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    if (!n || n > 0x10FFFF) return m
    return n === 0xA0 ? ' ' : String.fromCodePoint(n)
  })
}
export const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const pictureHtml = ({ file, alt, width, height }: PastedPicture) => `<img data-picture="${escapeAttr(file)}" alt="${escapeAttr(alt)}" width="${width}" height="${height}">`
function pictureIn({ tag, attrs }: TagToken): PastedPicture | null {
  const file = tag === 'img' && attrs['data-picture']
  return file ? { type: 'picture', file, alt: attrs['alt'] ?? '', width: Number(attrs['width']) || 1, height: Number(attrs['height']) || 1 } : null
}

const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
const NAME_END = /[\s/>]/

function tagReader(html: string) {
  const ends = new Int32Array(html.length + 1).fill(-1), nameEnds = new Int32Array(html.length + 1).fill(html.length)
  let inDouble = -1, inSingle = -1
  for (let at = html.length - 1; at >= 0; at--) {
    const char = html[at]!, after = ends[at + 1]!
    ends[at] = char === '>' ? at : char === '"' ? inDouble : char === "'" ? inSingle : after
    if (char === '"') inDouble = after
    if (char === "'") inSingle = after
    nameEnds[at] = NAME_END.test(char) ? at : nameEnds[at + 1]!
  }
  const closable = new Int32Array(html.length + 1).fill(-1)
  for (let at = 0; at <= html.length; at++) closable[at] = ends[at]! >= 0 ? at : closable[at - 1] ?? -1
  return (at: number) => {
    const close = html[at + 1] === '/', from = at + (close ? 2 : 1)
    if (!/^[a-zA-Z]/.test(html[from] ?? '')) return null
    const nameEnd = closable[nameEnds[from]!]!
    return nameEnd > from ? { close, name: html.slice(from, nameEnd), attrs: html.slice(nameEnd, ends[nameEnd]), end: ends[nameEnd]! + 1 } : null
  }
}

export function* tokens(source: string | null | undefined): Generator<Token> {
  const html = String(source || '')
  const tagAt = html.includes('<') ? tagReader(html) : () => null
  const lastEnd = html.lastIndexOf('>')
  for (let at = 0; at < html.length;) {
    if (html[at] !== '<') {
      const next = html.indexOf('<', at), end = next < 0 ? html.length : next
      yield { text: decode(html.slice(at, end)) }
      at = end
    } else if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4)
      at = end < 0 ? html.length : end + 3
    } else if ((html[at + 1] === '!' || html[at + 1] === '?') && lastEnd > at) at = html.indexOf('>', at) + 1
    else {
      const tag = tagAt(at)
      if (!tag) { yield { text: '<' }; at++; continue }
      const attrs: Attrs = {}
      if (!tag.close) for (const a of tag.attrs.matchAll(ATTR)) attrs[a[1]!.toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '')
      yield { tag: tag.name.toLowerCase(), close: tag.close, attrs, selfClosing: /\/\s*$/.test(tag.attrs) }
      at = tag.end
    }
  }
}

export function safeHref(href: string | null | undefined) {
  const h = String(href ?? '').trim()
  if (!h) return null
  // oxlint-disable-next-line no-control-regex
  const probe = h.replace(/[\s\u0000-\u001F]/g, '').toLowerCase()
  if (/^[a-z][a-z0-9+.-]*:/.test(probe) && !/^(https?|mailto|tel):/.test(probe)) return null
  return h
}

export function normalizeHref(input: string | null | undefined) {
  const v = String(input ?? '').trim()
  if (!v) return null
  if (/^[^\s@/]+@[^\s@/][^\s@/.]*\.[^\s@/]+$/.test(v)) return 'mailto:' + v
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(v)) return safeHref(v)
  if (/^[^\s]+\.[^\s]{2,}/.test(v) && !/\s/.test(v)) return 'https://' + v
  return null
}

function styleMarks(style: string) {
  const s = style.toLowerCase(), m: Marks = {}
  const weight = /font-weight\s*:\s*([a-z0-9]+)/.exec(s)?.[1]
  if (weight) m.b = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600 ? 1 : 0
  const font = /font-style\s*:\s*([a-z]+)/.exec(s)?.[1]
  if (font) m.i = font === 'italic' || font === 'oblique' ? 1 : 0
  const line = /text-decoration(?:-line)?\s*:\s*([^;]+)/.exec(s)?.[1]
  if (line?.includes('underline')) m.u = 1
  if (line?.includes('line-through')) m.s = 1
  return m
}
function tagMarks({ tag, attrs }: TagToken) {
  const m: Marks = {}
  if (ALIAS[tag]) m[ALIAS[tag]] = 1
  if (tag === 'a') { const href = safeHref(attrs['href']); if (href) m.href = href }
  if (attrs['style']) Object.assign(m, styleMarks(attrs['style']))
  return m
}

const marksOf = (r: Marks): Marks => { const m: Partial<Record<MarkKey, string | Flag>> = {}; for (const k of ORDER) if (r[k]) m[k] = r[k]; return m as Marks }
const sameMarks = (a: Marks, b: Marks) => ORDER.every(k => (a[k] || 0) === (b[k] || 0))
function pushRun(runs: Run[], text: string, marks: Marks) {
  if (!text) return
  const last = runs[runs.length - 1]
  if (last && sameMarks(last, marks)) last.text += text
  else runs.push({ text, ...marksOf(marks) })
}
export const textOf = (runs: Run[]) => runs.map(r => r.text).join('')
export const hasMarks = (runs: Run[]) => runs.some(r => ORDER.some(k => r[k]))

type Opened = { tag: string; marks: Marks; all: Marks }
function openTags<F extends { tag: string; marks: Marks }>() {
  const stack: (F & Opened)[] = [], places = new Map<string, number[]>()
  const cutTo = (length: number) => { while (stack.length > length) places.get(stack.pop()!.tag)!.pop() }
  return {
    stack,
    cutTo,
    marks: (): Marks => stack.at(-1)?.all ?? {},
    open(frame: F) {
      const at = places.get(frame.tag)
      if (at) at.push(stack.length)
      else places.set(frame.tag, [stack.length])
      stack.push({ ...frame, all: { ...stack.at(-1)?.all, ...frame.marks } })
    },
    lastOf: (tag: string) => places.get(tag)?.at(-1) ?? -1,
  }
}

export function parseInline(html: string | null | undefined, { keepZwsp = false } = {}) {
  const runs: Run[] = [], open = openTags()
  let skip = 0, brAtEnd = false, ended = ''
  const push = (text: string, br = false) => {
    if (!keepZwsp) text = text.replaceAll(ZWSP, '')
    if (!text) return
    pushRun(runs, text, open.marks())
    ended = text.at(-1)!
    brAtEnd = br
  }
  for (const t of tokens(html)) {
    if (t.text != null) { if (!skip) push(t.text.replace(/ /g, ' ')); continue }
    if (SKIP.has(t.tag)) { if (t.close) skip = Math.max(0, skip - 1); else if (!t.selfClosing) skip++; continue }
    if (skip) continue
    if (t.tag === 'br') { if (!t.close) push('\n', true); continue }
    if (t.close) {
      const at = open.lastOf(t.tag)
      if (at >= 0) open.cutTo(at)
      continue
    }
    if (VOID.has(t.tag)) continue
    if (BLOCK.has(t.tag) && runs.length && ended !== '\n') push('\n', true)
    if (!t.selfClosing) open.open({ tag: t.tag, marks: tagMarks(t) })
  }
  if (brAtEnd) {
    const last = runs[runs.length - 1]!
    last.text = last.text.slice(0, -1)
    if (!last.text) runs.pop()
  }
  return runs
}

export function toHtml(runs: Run[]) {
  let out = '', open: [MarkKey, Run[MarkKey]][] = []
  for (const r of runs) {
    if (!r.text) continue
    const want = ORDER.filter(k => r[k]).map((k): [MarkKey, Run[MarkKey]] => [k, r[k]])
    let same = 0
    while (same < open.length && same < want.length && open[same]![0] === want[same]![0] && open[same]![1] === want[same]![1]) same++
    for (let i = open.length - 1; i >= same; i--) out += open[i]![0] === 'href' ? '</a>' : `</${open[i]![0]}>`
    for (let i = same; i < want.length; i++) out += want[i]![0] === 'href' ? `<a href="${escapeAttr(want[i]![1] as string)}">` : `<${want[i]![0]}>`
    open = want
    out += escapeText(r.text)
  }
  for (let i = open.length - 1; i >= 0; i--) out += open[i]![0] === 'href' ? '</a>' : `</${open[i]![0]}>`
  return out
}

export function tableOf(cells: Run[][][]): Table {
  const rows = cells.map(row => row.map(textOf))
  return cells.some(row => row.some(hasMarks)) ? { rows, cellHtml: cells.map(row => row.map(runs => (hasMarks(runs) ? toHtml(runs) : null))) } : { rows }
}
export const sanitizeHtml = (html: string | null | undefined) => toHtml(parseInline(html))
export const htmlToText = (html: string | null | undefined) => textOf(parseInline(html))

export function blockRuns(b: { text?: string; html?: string }): Run[] {
  const text = b.text || ''
  if (b.html) {
    const runs = parseInline(b.html)
    if (textOf(runs) === text) return runs
  }
  return text ? [{ text }] : []
}
export const blockHtml = (b: { text?: string; html?: string }) => toHtml(blockRuns(b))

export function withRuns<B extends Record<string, unknown>>(b: B, runs: Run[]): Omit<B, 'html'> & { text: string; html?: string } {
  const { html, ...rest } = b
  const text = textOf(runs)
  return hasMarks(runs) ? { ...rest, text, html: toHtml(runs) } : { ...rest, text }
}
export function withText<B extends Record<string, unknown>>(b: B, text: string): Omit<B, 'html'> & { text: string } {
  const { html, ...rest } = b
  return { ...rest, text }
}

export function sliceRuns(runs: Run[], from = 0, to = Infinity) {
  const out: Run[] = []
  let at = 0
  for (const r of runs) {
    const end = at + r.text.length
    const a = Math.max(from, at), z = Math.min(to, end)
    if (z > a) pushRun(out, r.text.slice(a - at, z - at), r)
    at = end
  }
  return out
}
export function concatRuns(...parts: Run[][]) {
  const out: Run[] = []
  for (const part of parts) for (const r of part) pushRun(out, r.text, r)
  return out
}
export const plainRuns = (text: string): Run[] => (text ? [{ text }] : [])

export function setMark(runs: Run[], from: number, to: number, key: MarkKey, value: Run[MarkKey]) {
  const mid = sliceRuns(runs, from, to).map(r => { const { [key]: _, ...rest } = r; return value ? { ...rest, [key]: value } : rest })
  return concatRuns(sliceRuns(runs, 0, from), mid, sliceRuns(runs, to))
}
export const hasMark = (runs: Run[], from: number, to: number, key: MarkKey) => {
  const part = sliceRuns(runs, from, to)
  return part.length > 0 && part.every(r => r[key])
}
export function marksAt(runs: Run[], at: number) {
  const r = sliceRuns(runs, Math.max(0, at - 1), Math.max(1, at))[0]
  return r ? marksOf(r) : {}
}
export function linkAt(runs: Run[], from: number, to = from): [number, number, string] | null {
  const spans: { start: number; end: number; href: string | undefined }[] = []
  let at = 0
  for (const r of runs) {
    const last = spans[spans.length - 1]
    if (last && last.href === r.href) last.end += r.text.length
    else spans.push({ start: at, end: at + r.text.length, href: r.href })
    at += r.text.length
  }
  const hit = spans.find((s): s is { start: number; end: number; href: string } => !!s.href && s.start <= from && to <= s.end && (from < s.end || from === to))
  return hit ? [hit.start, hit.end, hit.href] : null
}

const RULES: { key: MarkKey; re: RegExp; size: number }[] = [
  { key: 'code', re: /(^|[^`\\])`([^`]+)`$/, size: 1 },
  { key: 'b', re: /(^|[^*\\])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, size: 2 },
  { key: 'b', re: /(^|[^_\w\\])__([^_\s](?:[^_]*[^_\s])?)__$/, size: 2 },
  { key: 's', re: /(^|[^~\\])~~([^~\s](?:[^~]*[^~\s])?)~~$/, size: 2 },
  { key: 'i', re: /(^|[^*\\])\*([^*\s](?:[^*]*[^*\s])?)\*$/, size: 1 },
  { key: 'i', re: /(^|[^_\w\\])_([^_\s](?:[^_]*[^_\s])?)_$/, size: 1 },
  { key: 's', re: /(^|[^~\\])~([^~\s](?:[^~]*[^~\s])?)~$/, size: 1 },
]
export function inlineRule(runs: Run[], caret: number) {
  const before = textOf(sliceRuns(runs, 0, caret))
  for (const rule of RULES) {
    const m = rule.re.exec(before)
    if (!m) continue
    const start = m.index + m[1]!.length, inner = m[2]!.length, size = rule.size
    if (sliceRuns(runs, start, caret).some(r => r.code)) continue
    const content = sliceRuns(runs, start + size, start + size + inner).map(r => ({ ...r, [rule.key]: 1 }))
    return { runs: concatRuns(sliceRuns(runs, 0, start), content, sliceRuns(runs, caret)), caret: start + inner, key: rule.key }
  }
  return null
}

const INLINE = /`([^`]+)`|\*\*([^*]+?)\*\*|__([^_]+?)__|~~([^~]+?)~~|(\[)|(?<![\w*])\*([^*\s](?:[^*]*?[^*\s])?)\*(?!\*)|(?<![\w_])_([^_\s](?:[^_]*?[^_\s])?)_(?![\w_])|(?<!~)~([^~\s](?:[^~]*?[^~\s])?)~(?!~)/g
function linkEnds(md: string) {
  const ends = new Map<number, number>(), opens: number[] = []
  for (const match of md.matchAll(/[()\s]/g)) {
    if (match[0] === '(') opens.push(match.index)
    else if (match[0] === ')') {
      const open = opens.pop()
      if (open !== undefined) ends.set(open, match.index)
    } else opens.length = 0
  }
  return ends
}

function linkReader(md: string) {
  let close = -1
  let ends: Map<number, number> | undefined
  return (at: number) => {
    if (close <= at) {
      close = md.indexOf(']', at + 1)
      if (close < 0) close = md.length
    }
    const from = close + 2
    if (close === at + 1 || md[close + 1] !== '(') return null
    ends ??= linkEnds(md)
    const stop = ends.get(close + 1)
    return stop !== undefined && stop > from ? { label: md.slice(at + 1, close), href: md.slice(from, stop), end: stop + 1 } : null
  }
}
export function inlineMarkdown(md: string): Run[] {
  const out: Run[] = []
  let at = 0
  const add = (runs: Run[], key?: MarkKey | null, value: Run[MarkKey] | null = 1) => { for (const r of runs) pushRun(out, r.text, key ? { ...r, [key]: value } : r) }
  const pattern = new RegExp(INLINE), linkFrom = linkReader(md)
  for (let m = pattern.exec(md); m; m = pattern.exec(md)) {
    const link = m[5] ? linkFrom(m.index) : null
    if (m[5] && !link) continue
    add(plainRuns(md.slice(at, m.index)))
    if (m[1] != null) add(plainRuns(m[1]), 'code')
    else if (m[2] != null || m[3] != null) add(inlineMarkdown((m[2] ?? m[3])!), 'b')
    else if (m[4] != null || m[8] != null) add(inlineMarkdown((m[4] ?? m[8])!), 's')
    else if (link) { const href = safeHref(link.href); add(inlineMarkdown(link.label), href ? 'href' : null, href) }
    else add(inlineMarkdown((m[6] ?? m[7])!), 'i')
    at = pattern.lastIndex = link?.end ?? m.index + m[0].length
  }
  add(plainRuns(md.slice(at)))
  return out
}

const pastedTable = (cells: Run[][][], width: number): PastedBlock => ({ type: 'table', ...tableOf(cells.map(row => Array.from({ length: width }, (_, i) => row[i] ?? []))) })
const tableCells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replaceAll('\\|', '|'))
export function markdownToBlocks(text: string) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  const out: PastedBlock[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (/^\s*```/.test(line)) {
      const body: string[] = []
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]!); i++) body.push(lines[i]!)
      out.push({ type: 'code', text: body.join('\n') })
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: Run[][][] = []
      const header = i
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!); i++) {
        const cells = tableCells(lines[i]!)
        if (i === header + 1 && cells.length === rows[0]!.length && cells.every(cell => /^:?-+:?$/.test(cell))) continue
        rows.push(cells.map(inlineMarkdown))
      }
      i--
      const width = Math.max(...rows.map(r => r.length))
      out.push(pastedTable(rows, width))
      continue
    }
    if (!line.trim()) continue
    let m
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) out.push({ type: 'h', ...(m[1]!.length === 1 ? { level: 1 as const } : m[1]!.length > 2 ? { level: 3 as const } : {}), runs: inlineMarkdown(m[2]!) })
    else if ((m = /^\s*(?:[-*+]\s+)?\[( |x|X)?\]\s+(.*)$/.exec(line))) out.push({ type: 'check', done: !!m[1]?.trim(), runs: inlineMarkdown(m[2]!) })
    else if ((m = /^\s*[-*+•]\s+(.*)$/.exec(line))) out.push({ type: 'li', runs: inlineMarkdown(m[1]!) })
    else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) out.push({ type: 'ol', runs: inlineMarkdown(m[1]!) })
    else if ((m = /^>\s?(.*)$/.exec(line))) out.push({ type: 'quote', runs: inlineMarkdown(m[1]!) })
    else out.push({ type: 'p', runs: inlineMarkdown(line) })
  }
  return out
}
export const hasMarkdown = (text: string) => /[*_~`#>|[]|^\s*([-+]|\d+[.)])\s/.test(text)

const truthy = (v: string | undefined) => v != null && v !== 'false' && v !== '0'
type Frame = { tag: string; attrs: Attrs; check?: boolean }
type Near = { [K in 'pre' | 'heading' | 'item' | 'list' | 'quote' | 'callout']?: Frame }
const NEAR: Record<string, keyof Near> = { pre: 'pre', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', li: 'item', ol: 'list', ul: 'list', blockquote: 'quote' }
const WIDEST = 50, TALLEST = 1000
const span = (value: string | undefined, most: number) => Math.min(Math.max(Number.parseInt(value ?? '', 10) || 1, 1), most)
function fillHeld({ rows, until }: { rows: Run[][][]; until: number[] }) {
  const row = rows.at(-1)
  while (row && (until[row.length] ?? 0) >= rows.length) row.push([])
}
function classStyles(html: string) {
  const styles = new Map<string, string>()
  const start = /<style[^>]*>/giy, near = /<style/gi, close = /<\/style>/gi
  for (let at = near.exec(html); at && html.includes('>', at.index); at = near.exec(html)) {
    start.lastIndex = at.index
    start.exec(html)
    const from = close.lastIndex = start.lastIndex, end = close.exec(html)
    if (!end) break
    const block = html.slice(from, end.index), css = block.slice(0, block.lastIndexOf('}') + 1)
    for (const [, name, rules] of css.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) styles.set(name!, rules!)
    near.lastIndex = close.lastIndex
  }
  return (names: string | undefined) => (names ?? '').split(/\s+/).map(name => styles.get(name) ?? '').join(';')
}
const DOT = 2
const UNSEEN = /(?:^|[;\s])(?:display:\s*none|(?:width|height):\s*[0-2](?:\.\d+)?(?:px)?\s*(?:;|$))/i
export function holdsOtherPictures(html: string) {
  let skip = 0
  for (const t of tokens(html)) {
    if (t.text != null) continue
    if (SKIP.has(t.tag)) { if (t.close) skip = Math.max(0, skip - 1); else if (!t.selfClosing) skip++; continue }
    if (skip || t.close || t.tag !== 'img' || pictureIn(t)) continue
    const dot = [t.attrs['width'], t.attrs['height']].some(side => side && Number.parseFloat(side) <= DOT)
    if (!dot && !UNSEEN.test(t.attrs['style'] ?? '')) return true
  }
  return false
}
export function htmlToBlocks(html: string) {
  const out: PastedBlock[] = [], beside: PastedPicture[] = [], open = openTags<{ tag: string; marks: Marks; near: Near }>()
  let cur: (Kind & { runs: Run[] }) | null = null, skip = 0, table: { rows: Run[][][]; until: number[] } | null = null, cell: number | null = null, ended = ''
  const near = (): Near => open.stack.at(-1)?.near ?? {}
  const enter = ({ tag, attrs }: TagToken, marks: Marks) => {
    const frame: Frame = { tag, attrs }, key = Object.hasOwn(NEAR, tag) && NEAR[tag]
    open.open({ tag, marks, near: { ...near(), ...(key && { [key]: frame }), ...('data-callout' in attrs && { callout: frame }) } })
  }
  const classed = classStyles(html)
  const kind = (): Kind => {
    const { pre, heading: h, item: li, list, callout, quote } = near()
    if (pre) return { type: 'code' }
    if (h) return { type: 'h', ...(h.tag === 'h1' ? { level: 1 as const } : h.tag === 'h2' ? {} : { level: 3 as const }) }
    if (li) {
      const a = li.attrs
      if (li.check != null || a['data-type'] === 'todo_item' || a['role'] === 'checkbox' || 'data-checked' in a || 'data-done' in a) {
        return { type: 'check', done: !!(li.check || truthy(a['data-checked']) || truthy(a['data-done']) || a['aria-checked'] === 'true') }
      }
      return { type: list?.tag === 'ol' ? 'ol' : 'li' }
    }
    if (callout) return { type: 'callout' }
    if (quote) return { type: 'quote' }
    return { type: 'p' }
  }
  const flush = () => {
    if (!cur) return
    if (cur.type === 'code') out.push({ type: 'code', text: textOf(cur.runs).replace(/^\n|\n$/g, '') })
    else {
      const text = textOf(cur.runs), lead = text.length - text.trimStart().length, trail = text.trimEnd().length
      if (trail > lead) out.push({ ...cur, runs: sliceRuns(cur.runs, lead, trail) })
    }
    cur = null
  }
  const add = (runs: Run[], text: string, marks: Marks) => {
    pushRun(runs, text, marks)
    ended = text.at(-1) ?? ended
  }
  const push = (text: string) => {
    if (table) {
      if (cell == null) return
      const runs = table.rows.at(-1)![cell]!
      const flat = text.replace(/\s+/g, ' ')
      add(runs, !runs.length || ended === ' ' ? flat.replace(/^ /, '') : flat, open.marks())
      return
    }
    const k = kind()
    if (k.type !== 'code') text = text.replace(/[\t\n\r ]+/g, ' ')
    if (!cur) { if (k.type !== 'code' && !text.trim()) return; cur = { ...k, runs: [] }; ended = '' }
    if (cur.type === 'code') pushRun(cur.runs, text, {})
    else add(cur.runs, ended === ' ' ? text.replace(/^ /, '') : text, open.marks())
  }
  for (const t of tokens(html)) {
    if (t.text != null) { if (!skip) push(t.text.replace(/ /g, ' ')); continue }
    if (SKIP.has(t.tag)) { if (t.close) skip = Math.max(0, skip - 1); else if (!t.selfClosing) skip++; continue }
    if (skip) continue
    if (t.tag === 'br') { if (near().pre) push('\n'); else if (!table) flush(); else if (cell != null) push(' '); continue }
    if (t.tag === 'input' && (t.attrs['type'] || '').toLowerCase() === 'checkbox') {
      const li = near().item
      if (li) li.check = 'checked' in t.attrs
      continue
    }
    const picture = t.close ? null : pictureIn(t)
    if (picture) {
      if (table) beside.push(picture)
      else { flush(); out.push(picture) }
      continue
    }
    if (t.tag === 'table' && !table && !t.close) { flush(); table = { rows: [], until: [] }; enter(t, {}); continue }
    if (table) {
      const marks = t.close ? {} : tagMarks({ ...t, attrs: { ...t.attrs, style: [classed(t.attrs['class']), t.attrs['style']].join(';') } })
      if (t.tag === 'tr' && !t.close) {
        open.cutTo(open.lastOf('table') + 1)
        enter(t, marks)
        fillHeld(table)
        table.rows.push([])
        cell = null
      } else if ((t.tag === 'td' || t.tag === 'th') && !t.close) {
        open.cutTo(Math.max(open.lastOf('tr'), open.lastOf('table')) + 1)
        enter(t, marks)
        if (!table.rows.length) table.rows.push([])
        const row = table.rows.at(-1)!, at = table.rows.length
        while ((table.until[row.length] ?? 0) >= at) row.push([])
        cell = row.length
        for (let i = span(t.attrs['colspan'], WIDEST); i > 0; i--) { table.until[row.length] = at + span(t.attrs['rowspan'], TALLEST) - 1; row.push([]) }
      }
      else if (t.tag === 'table' && t.close) {
        fillHeld(table)
        const rows = table.rows.filter(r => r.length).map(r => r.map(runs => sliceRuns(runs, 0, textOf(runs).trimEnd().length)))
        const width = Math.max(0, ...rows.map(r => r.length))
        if (width) out.push(pastedTable(rows, width))
        out.push(...beside.splice(0))
        table = cell = null
        open.cutTo(Math.max(0, open.lastOf('table')))
      } else if (t.close) {
        const at = open.lastOf(t.tag)
        if (at >= 0 && at > open.lastOf('table')) open.cutTo(at)
      } else if (!VOID.has(t.tag) && !t.selfClosing) enter(t, marks)
      continue
    }
    if (t.close) {
      const at = open.lastOf(t.tag)
      if (BLOCK.has(t.tag)) flush()
      if (at >= 0) open.cutTo(at)
      continue
    }
    if (VOID.has(t.tag)) continue
    if (BLOCK.has(t.tag)) flush()
    if (!t.selfClosing) enter(t, tagMarks(t))
  }
  flush()
  return out
}
