import { cellHtmlOf, type FormattedTable } from './docxText.ts'

export type Mark = 'href' | 'code' | 'b' | 'i' | 'u' | 's'
export type Run = { text: string; href?: string; code?: 1; b?: 1; i?: 1; u?: 1; s?: 1 }

export const MARK_ORDER: readonly Mark[] = ['href', 'code', 'b', 'i', 'u', 's']

const TAG_MARK: Record<string, Exclude<Mark, 'href'>> = {
  b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', ins: 'u', s: 's', strike: 's', del: 's', code: 'code', kbd: 'code', tt: 'code', samp: 'code',
}

export function markOfTag(tag: string): Mark | null {
  if (tag === 'a') return 'href'
  return TAG_MARK[tag] ?? null
}

export const nfc = (s: string) => s.normalize('NFC')

const isControl = (code: number) => (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f

export function withoutControls(s: string): string {
  let out = ''
  let from = 0
  for (let i = 0; i < s.length; i++) {
    if (!isControl(s.charCodeAt(i))) continue
    out += s.slice(from, i)
    from = i + 1
  }
  return from === 0 ? s : out + s.slice(from)
}

export function safeHref(href: string | undefined | null): string | null {
  const h = String(href ?? '').trim()
  if (!h) return null
  const probe = Array.from(h).filter(ch => ch.charCodeAt(0) > 0x20 && ch.trim()).join('').toLowerCase()
  if (/^[a-z][a-z0-9+.-]*:/.test(probe) && !/^(https?|mailto|tel):/.test(probe)) return null
  return h
}

export const isWebHref = (href: string) => /^(https?:|mailto:|tel:)/i.test(href)

function marksOf(r: Run): Omit<Run, 'text'> {
  const m: Omit<Run, 'text'> = {}
  if (r.href) m.href = r.href
  for (const k of ['code', 'b', 'i', 'u', 's'] as const) if (r[k]) m[k] = 1
  return m
}

const sameMarks = (a: Omit<Run, 'text'>, b: Omit<Run, 'text'>) => MARK_ORDER.every(k => (a[k] ?? 0) === (b[k] ?? 0))

export function pushRun(runs: Run[], text: string, marks: Omit<Run, 'text'>) {
  if (!text) return
  const last = runs[runs.length - 1]
  if (last && sameMarks(marksOf(last), marks)) last.text += text
  else runs.push({ text, ...marksOf({ text, ...marks }) })
}

export const textOf = (runs: Run[]) => runs.map(r => r.text).join('')
export const hasMarks = (runs: Run[]) => runs.some(r => MARK_ORDER.some(k => r[k]))

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(s: string): string {
  return s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]+);/g, (whole, e: string) => {
    if (e[0] !== '#') return ENTITIES[e] ?? whole
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole
  })
}

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;')

const TAG_START = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)/y

type HtmlToken = { text: string } | { close: boolean; tag: string; attrs: string }

function tagEndsIn(html: string): Int32Array {
  const ends = new Int32Array(html.length + 1).fill(-1)
  let [inDouble, inSingle] = [-1, -1]
  for (let at = html.length - 1; at >= 0; at--) {
    const char = html[at]
    const after = ends[at + 1] ?? -1
    ends[at] = char === '>' ? at : char === '"' ? inDouble : char === "'" ? inSingle : after
    if (char === '"') inDouble = after
    if (char === "'") inSingle = after
  }
  return ends
}

function* htmlTokens(html: string): Generator<HtmlToken> {
  const ends = tagEndsIn(html)
  const lastComment = html.lastIndexOf('-->')
  for (let at = 0; at < html.length;) {
    TAG_START.lastIndex = at
    const [start, slash, tag] = TAG_START.exec(html) ?? []
    const from = at + (start?.length ?? 0)
    const end = ends[from] ?? -1
    if (tag !== undefined && end >= 0) {
      yield { close: slash === '/', tag: tag.toLowerCase(), attrs: html.slice(from, end) }
      at = end + 1
    } else if (html.startsWith('<!--', at) && lastComment >= at + 4) at = html.indexOf('-->', at + 4) + 3
    else {
      const next = html[at] === '<' ? at + 1 : html.indexOf('<', at)
      yield { text: html.slice(at, next < 0 ? html.length : next) }
      at = next < 0 ? html.length : next
    }
  }
}

function hrefOfAttrs(attrs: string): string | null {
  const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs)
  return m ? safeHref(decodeEntities(m[1] ?? m[2] ?? m[3] ?? '')) : null
}

export function htmlToRuns(html: string): Run[] {
  const runs: Run[] = []
  const open = openMarks()
  for (const token of htmlTokens(html)) {
    if ('text' in token) {
      pushRun(runs, decodeEntities(token.text), open.marks())
      continue
    }
    const { close, tag, attrs } = token
    if (tag === 'br') { if (!close) pushRun(runs, '\n', open.marks()); continue }
    if (close) { open.close(tag); continue }
    if (/\/\s*$/.test(attrs)) continue
    open.open(tag, attrs)
  }
  return runs
}

export function openMarks() {
  const stack: { tag: string; marks: Omit<Run, 'text'> }[] = []
  const counts = new Map<string, number>()
  const marks = () => stack.at(-1)?.marks ?? {}
  return {
    marks,
    open(tag: string, attrs: string) {
      const mark = markOfTag(tag)
      const href = mark === 'href' ? hrefOfAttrs(attrs) : null
      const added = href ? { href } : mark && mark !== 'href' ? { [mark]: 1 } : {}
      stack.push({ tag, marks: { ...marks(), ...added } })
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    },
    close(tag: string) {
      for (let last = counts.get(tag) ? stack.pop() : undefined; last; last = last.tag === tag ? undefined : stack.pop()) {
        counts.set(last.tag, (counts.get(last.tag) ?? 1) - 1)
      }
    },
  }
}

export function runsToHtml(runs: Run[]): string {
  let out = ''
  let open: [Mark, string | 1][] = []
  const closeTag = ([k]: [Mark, string | 1]) => (k === 'href' ? '</a>' : `</${k}>`)
  for (const r of runs) {
    if (!r.text) continue
    const want: [Mark, string | 1][] = []
    for (const k of MARK_ORDER) { const v = r[k]; if (v) want.push([k, v]) }
    let same = 0
    while (same < open.length && same < want.length && open[same]?.[0] === want[same]?.[0] && open[same]?.[1] === want[same]?.[1]) same++
    for (let i = open.length - 1; i >= same; i--) out += closeTag(open[i] as [Mark, string | 1])
    for (let i = same; i < want.length; i++) {
      const [k, v] = want[i] as [Mark, string | 1]
      out += k === 'href' ? `<a href="${escapeAttr(String(v))}">` : `<${k}>`
    }
    open = want
    out += escapeText(r.text)
  }
  for (let i = open.length - 1; i >= 0; i--) out += closeTag(open[i] as [Mark, string | 1])
  return out
}

export function blockRuns(b: { text: string; html?: string | undefined }): Run[] {
  if (b.html) {
    const runs = htmlToRuns(b.html)
    if (textOf(runs) === b.text) return runs
  }
  return b.text ? [{ text: b.text }] : []
}

export function inlineFields(runs: Run[]): { text: string; html?: string } {
  const text = textOf(runs)
  return hasMarks(runs) ? { text, html: runsToHtml(runs) } : { text }
}

export function tableRuns(table: FormattedTable): Run[][][] {
  const html = cellHtmlOf(table)
  return table.rows.map((row, r) => row.map((text, c) => blockRuns({ text, html: html(r, c) })))
}

export function tableFields(cells: Run[][][]): { rows: string[][]; cellHtml?: (string | null)[][] } {
  const rows = cells.map(row => row.map(textOf))
  if (!cells.some(row => row.some(hasMarks))) return { rows }
  return { rows, cellHtml: cells.map(row => row.map(runs => (hasMarks(runs) ? runsToHtml(runs) : null))) }
}
