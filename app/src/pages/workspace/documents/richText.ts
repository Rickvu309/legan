import type { BulletBlock, CalloutBlock, CheckBlock, HeadingBlock, NumberedBlock, ParagraphBlock, QuoteBlock } from '../../../../../shared/index.ts'

export type MarkKey = 'href' | 'code' | 'b' | 'i' | 'u' | 's'
type Flag = number | boolean
export type Marks = { href?: string; code?: Flag; b?: Flag; i?: Flag; u?: Flag; s?: Flag }
export type Run = Marks & { text: string }
type Attrs = Record<string, string>
type TagToken = { text?: undefined; tag: string; close: boolean; attrs: Attrs; selfClosing: boolean }
type Token = TagToken | { text: string }
type Kind = { type: 'code' } | Pick<HeadingBlock, 'type' | 'level'> | Pick<CheckBlock, 'type' | 'done'> | { type: (BulletBlock | NumberedBlock | QuoteBlock | CalloutBlock | ParagraphBlock)['type'] }
export type Table = { rows: string[][]; cellHtml?: (string | null)[][] }
export type PastedBlock = { type: 'code'; text: string } | ({ type: 'table' } & Table) | (Exclude<Kind, { type: 'code' }> & { runs: Run[] })

export const ZWSP = '​'
const ORDER: MarkKey[] = ['href', 'code', 'b', 'i', 'u', 's']
const ALIAS: Record<string, Exclude<MarkKey, 'href'>> = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', ins: 'u', s: 's', strike: 's', del: 's', code: 'code', kbd: 'code', tt: 'code', samp: 'code' }
const VOID = new Set(['br', 'img', 'input', 'hr', 'meta', 'link', 'col', 'wbr', 'source', 'area', 'base', 'embed', 'param', 'track'])
const SKIP = new Set(['script', 'style', 'head', 'title', 'template', 'noscript', 'svg', 'math', 'button', 'select', 'textarea', 'iframe', 'object'])
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'blockquote', 'pre', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'hr', 'address', 'details', 'summary', 'caption'])

const NAMED: Record<string, number> = { amp: 38, lt: 60, gt: 62, quot: 34, apos: 39, nbsp: 32, ensp: 32, emsp: 32, thinsp: 32, ndash: 8211, mdash: 8212, hellip: 8230, lsquo: 8216, rsquo: 8217, ldquo: 8220, rdquo: 8221, bull: 8226, middot: 183, copy: 169, reg: 174, trade: 8482, shy: 0 }
export function decode(s: string) {
  return s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, e: string) => {
    if (e[0] !== '#') return e in NAMED ? (NAMED[e] ? String.fromCodePoint(NAMED[e]) : '') : m
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    if (!n || n > 0x10FFFF) return m
    return n === 0xA0 ? ' ' : String.fromCodePoint(n)
  })
}
export const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\?[^>]*>|<(\/?)([a-zA-Z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
function* tokens(html: string | null | undefined): Generator<Token> {
  for (const m of String(html || '').matchAll(TOKEN)) {
    if (m[2]) {
      const attrs: Attrs = {}
      if (!m[1]) for (const a of m[3]!.matchAll(ATTR)) attrs[a[1]!.toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '')
      yield { tag: m[2].toLowerCase(), close: !!m[1], attrs, selfClosing: /\/\s*$/.test(m[3]!) }
    } else if (m[0][0] !== '<' || m[0] === '<') yield { text: m[0] === '<' ? '<' : decode(m[0]) }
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
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v)) return 'mailto:' + v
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

export function parseInline(html: string | null | undefined, { keepZwsp = false } = {}) {
  const runs: Run[] = [], stack: { tag: string; marks: Marks }[] = []
  let skip = 0, brAtEnd = false
  const push = (text: string, br = false) => {
    if (!keepZwsp) text = text.replaceAll(ZWSP, '')
    if (!text) return
    const marks: Marks = {}
    for (const f of stack) Object.assign(marks, f.marks)
    pushRun(runs, text, marks)
    brAtEnd = br
  }
  for (const t of tokens(html)) {
    if (t.text != null) { if (!skip) push(t.text.replace(/ /g, ' ')); continue }
    if (SKIP.has(t.tag)) { if (t.close) skip = Math.max(0, skip - 1); else if (!t.selfClosing) skip++; continue }
    if (skip) continue
    if (t.tag === 'br') { if (!t.close) push('\n', true); continue }
    if (t.close) {
      const at = stack.findLastIndex(f => f.tag === t.tag)
      if (at >= 0) stack.length = at
      continue
    }
    if (VOID.has(t.tag)) continue
    if (BLOCK.has(t.tag) && runs.length && !textOf(runs).endsWith('\n')) push('\n', true)
    if (!t.selfClosing) stack.push({ tag: t.tag, marks: tagMarks(t) })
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

const INLINE = /`([^`]+)`|\*\*([^*]+?)\*\*|__([^_]+?)__|~~([^~]+?)~~|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\s](?:[^*]*?[^*\s])?)\*(?!\*)|(?<![\w_])_([^_\s](?:[^_]*?[^_\s])?)_(?![\w_])|(?<!~)~([^~\s](?:[^~]*?[^~\s])?)~(?!~)/g
export function inlineMarkdown(md: string): Run[] {
  const out: Run[] = []
  let at = 0
  const add = (runs: Run[], key?: MarkKey | null, value: Run[MarkKey] | null = 1) => { for (const r of runs) pushRun(out, r.text, key ? { ...r, [key]: value } : r) }
  for (const m of String(md).matchAll(INLINE)) {
    add(plainRuns(md.slice(at, m.index)))
    if (m[1] != null) add(plainRuns(m[1]), 'code')
    else if (m[2] != null || m[3] != null) add(inlineMarkdown((m[2] ?? m[3])!), 'b')
    else if (m[4] != null || m[9] != null) add(inlineMarkdown((m[4] ?? m[9])!), 's')
    else if (m[5] != null) { const href = safeHref(m[6]); add(inlineMarkdown(m[5]), href ? 'href' : null, href) }
    else add(inlineMarkdown((m[7] ?? m[8])!), 'i')
    at = m.index + m[0].length
  }
  add(plainRuns(md.slice(at)))
  return out
}

const pastedTable = (cells: Run[][][], width: number): PastedBlock => ({ type: 'table', ...tableOf(cells.map(row => Array.from({ length: width }, (_, i) => row[i] ?? []))) })
const tableCells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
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
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!); i++) if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i]!)) rows.push(tableCells(lines[i]!).map(inlineMarkdown))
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
type Frame = { tag: string; attrs: Attrs; marks: Marks; check?: boolean }
const WIDEST = 50, TALLEST = 1000
const span = (value: string | undefined, most: number) => Math.min(Math.max(Number.parseInt(value ?? '', 10) || 1, 1), most)
function fillHeld({ rows, until }: { rows: Run[][][]; until: number[] }) {
  const row = rows.at(-1)
  while (row && (until[row.length] ?? 0) >= rows.length) row.push([])
}
function classStyles(html: string) {
  const styles = new Map<string, string>()
  for (const [, css] of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) for (const [, name, rules] of css!.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) styles.set(name!, rules!)
  return (names: string | undefined) => (names ?? '').split(/\s+/).map(name => styles.get(name) ?? '').join(';')
}
export function htmlToBlocks(html: string) {
  const out: PastedBlock[] = [], stack: Frame[] = []
  let cur: (Kind & { runs: Run[] }) | null = null, skip = 0, table: { rows: Run[][][]; until: number[] } | null = null, cell: number | null = null
  const within = (test: (f: Frame) => boolean) => stack.findLast(test)
  const classed = classStyles(html)
  const kind = (): Kind => {
    if (within(f => f.tag === 'pre')) return { type: 'code' }
    const h = within(f => /^h[1-6]$/.test(f.tag))
    if (h) return { type: 'h', ...(h.tag === 'h1' ? { level: 1 as const } : h.tag === 'h2' ? {} : { level: 3 as const }) }
    const li = within(f => f.tag === 'li')
    if (li) {
      const a = li.attrs
      if (li.check != null || a['data-type'] === 'todo_item' || a['role'] === 'checkbox' || 'data-checked' in a || 'data-done' in a) {
        return { type: 'check', done: !!(li.check || truthy(a['data-checked']) || truthy(a['data-done']) || a['aria-checked'] === 'true') }
      }
      return { type: within(f => f.tag === 'ol' || f.tag === 'ul')?.tag === 'ol' ? 'ol' : 'li' }
    }
    if (within(f => 'data-callout' in f.attrs)) return { type: 'callout' }
    if (within(f => f.tag === 'blockquote')) return { type: 'quote' }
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
  const push = (text: string) => {
    if (table) {
      if (cell == null) return
      const runs = table.rows.at(-1)![cell]!, marks: Marks = {}
      for (const f of stack) Object.assign(marks, f.marks)
      const flat = text.replace(/\s+/g, ' ')
      pushRun(runs, !runs.length || textOf(runs).endsWith(' ') ? flat.replace(/^ /, '') : flat, marks)
      return
    }
    const k = kind()
    if (k.type !== 'code') text = text.replace(/[\t\n\r ]+/g, ' ')
    if (!cur) { if (k.type !== 'code' && !text.trim()) return; cur = { ...k, runs: [] } }
    const marks: Marks = {}
    for (const f of stack) Object.assign(marks, f.marks)
    if (cur.type === 'code') pushRun(cur.runs, text, {})
    else pushRun(cur.runs, textOf(cur.runs).endsWith(' ') ? text.replace(/^ /, '') : text, marks)
  }
  for (const t of tokens(html)) {
    if (t.text != null) { if (!skip) push(t.text.replace(/ /g, ' ')); continue }
    if (SKIP.has(t.tag)) { if (t.close) skip = Math.max(0, skip - 1); else if (!t.selfClosing) skip++; continue }
    if (skip) continue
    if (t.tag === 'br') { if (within(f => f.tag === 'pre')) push('\n'); else if (!table) flush(); else if (cell != null) push(' '); continue }
    if (t.tag === 'input' && (t.attrs['type'] || '').toLowerCase() === 'checkbox') {
      const li = within(f => f.tag === 'li')
      if (li) li.check = 'checked' in t.attrs
      continue
    }
    if (t.tag === 'table' && !table && !t.close) { flush(); table = { rows: [], until: [] }; stack.push({ tag: 'table', attrs: t.attrs, marks: {} }); continue }
    if (table) {
      const frame = { tag: t.tag, attrs: t.attrs, marks: t.close ? {} : tagMarks({ ...t, attrs: { ...t.attrs, style: [classed(t.attrs['class']), t.attrs['style']].join(';') } }) }
      if (t.tag === 'tr' && !t.close) {
        stack.length = stack.findLastIndex(f => f.tag === 'table') + 1
        stack.push(frame)
        fillHeld(table)
        table.rows.push([])
        cell = null
      } else if ((t.tag === 'td' || t.tag === 'th') && !t.close) {
        stack.length = stack.findLastIndex(f => f.tag === 'tr' || f.tag === 'table') + 1
        stack.push(frame)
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
        table = cell = null
        stack.length = Math.max(0, stack.findLastIndex(f => f.tag === 'table'))
      } else if (t.close) {
        const at = stack.findLastIndex(f => f.tag === t.tag)
        if (at > stack.findLastIndex(f => f.tag === 'table')) stack.length = at
      } else if (!VOID.has(t.tag) && !t.selfClosing) stack.push(frame)
      continue
    }
    if (t.close) {
      const at = stack.findLastIndex(f => f.tag === t.tag)
      if (BLOCK.has(t.tag)) flush()
      if (at >= 0) stack.length = at
      continue
    }
    if (VOID.has(t.tag)) continue
    if (BLOCK.has(t.tag)) flush()
    if (!t.selfClosing) stack.push({ tag: t.tag, attrs: t.attrs, marks: tagMarks(t) })
  }
  flush()
  return out
}
