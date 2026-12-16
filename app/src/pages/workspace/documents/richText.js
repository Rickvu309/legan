// Inline formatting for document blocks. A text block always keeps `text`, its plain words, which search, diffs and
// exports read. When it has bold, italic, underline, strikethrough, inline code or links it also keeps `html`, limited
// to <b>, <i>, <u>, <s>, <code> and <a href>. Everything here is string work with no DOM, so Node tests, the Word
// export and the print layout share it with the editor.
//
// Inside, a block's words are runs: [{ text, b, i, u, s, code, href }], one run per stretch with the same marks.

export const ZWSP = '​'
// Nesting order in the stored html, outermost first.
const ORDER = ['href', 'code', 'b', 'i', 'u', 's']
const ALIAS = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', ins: 'u', s: 's', strike: 's', del: 's', code: 'code', kbd: 'code', tt: 'code', samp: 'code' }
const VOID = new Set(['br', 'img', 'input', 'hr', 'meta', 'link', 'col', 'wbr', 'source', 'area', 'base', 'embed', 'param', 'track'])
const SKIP = new Set(['script', 'style', 'head', 'title', 'template', 'noscript', 'svg', 'math', 'button', 'select', 'textarea', 'iframe', 'object'])
const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'blockquote', 'pre', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption', 'dl', 'dt', 'dd', 'hr', 'address', 'details', 'summary', 'caption'])

/* ---------- html strings ---------- */

// Named entities a clipboard may hold, as code points. Spaces of every width become plain spaces; a soft hyphen is dropped.
const NAMED = { amp: 38, lt: 60, gt: 62, quot: 34, apos: 39, nbsp: 32, ensp: 32, emsp: 32, thinsp: 32, ndash: 8211, mdash: 8212, hellip: 8230, lsquo: 8216, rsquo: 8217, ldquo: 8220, rdquo: 8221, bull: 8226, middot: 183, copy: 169, reg: 174, trade: 8482, shy: 0 }
export function decode(s) {
  return s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, e) => {
    if (e[0] !== '#') return e in NAMED ? (NAMED[e] ? String.fromCodePoint(NAMED[e]) : '') : m
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    if (!n || n > 0x10FFFF) return m
    return n === 0xA0 ? ' ' : String.fromCodePoint(n)
  })
}
export const escapeText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\?[^>]*>|<(\/?)([a-zA-Z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
function* tokens(html) {
  for (const m of String(html || '').matchAll(TOKEN)) {
    if (m[2]) {
      const attrs = {}
      if (!m[1]) for (const a of m[3].matchAll(ATTR)) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '')
      yield { tag: m[2].toLowerCase(), close: !!m[1], attrs, selfClosing: /\/\s*$/.test(m[3]) }
    } else if (m[0][0] !== '<' || m[0] === '<') yield { text: m[0] === '<' ? '<' : decode(m[0]) }
  }
}

// Links may point at the web, mail, a phone or a page inside Legan. Anything else (javascript:, data:) is dropped.
export function safeHref(href) {
  const h = String(href ?? '').trim()
  if (!h) return null
  const probe = h.replace(/[\s\u0000-\u001F]/g, '').toLowerCase()
  if (/^[a-z][a-z0-9+.-]*:/.test(probe) && !/^(https?|mailto|tel):/.test(probe)) return null
  return h
}

// What someone typed into the link field, as an href: a bare domain gets https://, an address gets mailto:.
export function normalizeHref(input) {
  const v = String(input ?? '').trim()
  if (!v) return null
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v)) return 'mailto:' + v
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(v)) return safeHref(v)
  if (/^[^\s]+\.[^\s]{2,}/.test(v) && !/\s/.test(v)) return 'https://' + v
  return null
}

function styleMarks(style) {
  const s = style.toLowerCase(), m = {}
  const weight = /font-weight\s*:\s*([a-z0-9]+)/.exec(s)?.[1]
  if (weight) m.b = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600 ? 1 : 0
  const font = /font-style\s*:\s*([a-z]+)/.exec(s)?.[1]
  if (font) m.i = font === 'italic' || font === 'oblique' ? 1 : 0
  const line = /text-decoration(?:-line)?\s*:\s*([^;]+)/.exec(s)?.[1]
  if (line?.includes('underline')) m.u = 1
  if (line?.includes('line-through')) m.s = 1
  return m
}
function tagMarks({ tag, attrs }) {
  const m = {}
  if (ALIAS[tag]) m[ALIAS[tag]] = 1
  if (tag === 'a') { const href = safeHref(attrs.href); if (href) m.href = href }
  if (attrs.style) Object.assign(m, styleMarks(attrs.style))
  return m
}

/* ---------- runs ---------- */

const marksOf = r => { const m = {}; for (const k of ORDER) if (r[k]) m[k] = r[k]; return m }
const sameMarks = (a, b) => ORDER.every(k => (a[k] || 0) === (b[k] || 0))
function pushRun(runs, text, marks) {
  if (!text) return
  const last = runs[runs.length - 1]
  if (last && sameMarks(last, marks)) last.text += text
  else runs.push({ text, ...marksOf(marks) })
}
export const textOf = runs => runs.map(r => r.text).join('')
export const hasMarks = runs => runs.some(r => ORDER.some(k => r[k]))

// Runs from html. Block tags inside a block (a pasted <div>, a <br>) become line breaks; one trailing <br>, the
// placeholder a browser leaves in an emptied field, is dropped. Zero-width placeholders go unless asked to stay.
export function parseInline(html, { keepZwsp = false } = {}) {
  const runs = [], stack = []
  let skip = 0, brAtEnd = false
  const push = (text, br = false) => {
    if (!keepZwsp) text = text.replaceAll(ZWSP, '')
    if (!text) return
    const marks = {}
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
    const last = runs[runs.length - 1]
    last.text = last.text.slice(0, -1)
    if (!last.text) runs.pop()
  }
  return runs
}

export function toHtml(runs) {
  let out = '', open = []
  for (const r of runs) {
    if (!r.text) continue
    const want = ORDER.filter(k => r[k]).map(k => [k, r[k]])
    let same = 0
    while (same < open.length && same < want.length && open[same][0] === want[same][0] && open[same][1] === want[same][1]) same++
    for (let i = open.length - 1; i >= same; i--) out += open[i][0] === 'href' ? '</a>' : `</${open[i][0]}>`
    for (let i = same; i < want.length; i++) out += want[i][0] === 'href' ? `<a href="${escapeAttr(want[i][1])}">` : `<${want[i][0]}>`
    open = want
    out += escapeText(r.text)
  }
  for (let i = open.length - 1; i >= 0; i--) out += open[i][0] === 'href' ? '</a>' : `</${open[i][0]}>`
  return out
}

export const sanitizeHtml = html => toHtml(parseInline(html))
export const htmlToText = html => textOf(parseInline(html))

// A block's runs. Stored html that no longer spells the block's text (an edit that only changed `text`) is ignored.
export function blockRuns(b) {
  const text = b.text || ''
  if (b.html) {
    const runs = parseInline(b.html)
    if (textOf(runs) === text) return runs
  }
  return text ? [{ text }] : []
}
export const blockHtml = b => toHtml(blockRuns(b))

export function withRuns(b, runs) {
  const { html, ...rest } = b
  const text = textOf(runs)
  return hasMarks(runs) ? { ...rest, text, html: toHtml(runs) } : { ...rest, text }
}
export function withText(b, text) {
  const { html, ...rest } = b
  return { ...rest, text }
}

export function sliceRuns(runs, from = 0, to = Infinity) {
  const out = []
  let at = 0
  for (const r of runs) {
    const end = at + r.text.length
    const a = Math.max(from, at), z = Math.min(to, end)
    if (z > a) pushRun(out, r.text.slice(a - at, z - at), r)
    at = end
  }
  return out
}
export function concatRuns(...parts) {
  const out = []
  for (const part of parts) for (const r of part) pushRun(out, r.text, r)
  return out
}
export const plainRuns = text => (text ? [{ text }] : [])

// Turn one mark on or off across [from, to). For links the value is the href.
export function setMark(runs, from, to, key, value) {
  const mid = sliceRuns(runs, from, to).map(r => { const { [key]: _, ...rest } = r; return value ? { ...rest, [key]: value } : rest })
  return concatRuns(sliceRuns(runs, 0, from), mid, sliceRuns(runs, to))
}
export const hasMark = (runs, from, to, key) => {
  const part = sliceRuns(runs, from, to)
  return part.length > 0 && part.every(r => r[key])
}
// The marks new typing at `at` picks up: those of the character before it.
export function marksAt(runs, at) {
  const r = sliceRuns(runs, Math.max(0, at - 1), Math.max(1, at))[0]
  return r ? marksOf(r) : {}
}
// The link around a position or selection, as [start, end, href].
export function linkAt(runs, from, to = from) {
  const spans = []
  let at = 0
  for (const r of runs) {
    const last = spans[spans.length - 1]
    if (last && last.href === r.href) last.end += r.text.length
    else spans.push({ start: at, end: at + r.text.length, href: r.href })
    at += r.text.length
  }
  const hit = spans.find(s => s.href && s.start <= from && to <= s.end && (from < s.end || from === to))
  return hit ? [hit.start, hit.end, hit.href] : null
}

/* ---------- Markdown ---------- */

// Linear's Markdown shortcuts. A closing delimiter typed at `caret` turns the text it closes into a mark.
const RULES = [
  { key: 'code', re: /(^|[^`\\])`([^`]+)`$/, size: 1 },
  { key: 'b', re: /(^|[^*\\])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, size: 2 },
  { key: 'b', re: /(^|[^_\w\\])__([^_\s](?:[^_]*[^_\s])?)__$/, size: 2 },
  { key: 's', re: /(^|[^~\\])~~([^~\s](?:[^~]*[^~\s])?)~~$/, size: 2 },
  { key: 'i', re: /(^|[^*\\])\*([^*\s](?:[^*]*[^*\s])?)\*$/, size: 1 },
  { key: 'i', re: /(^|[^_\w\\])_([^_\s](?:[^_]*[^_\s])?)_$/, size: 1 },
  { key: 's', re: /(^|[^~\\])~([^~\s](?:[^~]*[^~\s])?)~$/, size: 1 },
]
export function inlineRule(runs, caret) {
  const before = textOf(sliceRuns(runs, 0, caret))
  for (const rule of RULES) {
    const m = rule.re.exec(before)
    if (!m) continue
    const start = m.index + m[1].length, inner = m[2].length, size = rule.size
    if (sliceRuns(runs, start, caret).some(r => r.code)) continue
    const content = sliceRuns(runs, start + size, start + size + inner).map(r => ({ ...r, [rule.key]: 1 }))
    return { runs: concatRuns(sliceRuns(runs, 0, start), content, sliceRuns(runs, caret)), caret: start + inner, key: rule.key }
  }
  return null
}

const INLINE = /`([^`]+)`|\*\*([^*]+?)\*\*|__([^_]+?)__|~~([^~]+?)~~|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\s](?:[^*]*?[^*\s])?)\*(?!\*)|(?<![\w_])_([^_\s](?:[^_]*?[^_\s])?)_(?![\w_])|(?<!~)~([^~\s](?:[^~]*?[^~\s])?)~(?!~)/g
export function inlineMarkdown(md) {
  const out = []
  let at = 0
  const add = (runs, key, value = 1) => { for (const r of runs) pushRun(out, r.text, key ? { ...r, [key]: value } : r) }
  for (const m of String(md).matchAll(INLINE)) {
    add(plainRuns(md.slice(at, m.index)))
    if (m[1] != null) add(plainRuns(m[1]), 'code')
    else if (m[2] != null || m[3] != null) add(inlineMarkdown(m[2] ?? m[3]), 'b')
    else if (m[4] != null || m[9] != null) add(inlineMarkdown(m[4] ?? m[9]), 's')
    else if (m[5] != null) { const href = safeHref(m[6]); add(inlineMarkdown(m[5]), href ? 'href' : null, href) }
    else add(inlineMarkdown(m[7] ?? m[8]), 'i')
    at = m.index + m[0].length
  }
  add(plainRuns(md.slice(at)))
  return out
}

const tableCells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
// Pasted plain text, one block per line, with Markdown headings, lists, checklists, quotes, fences and tables.
export function markdownToBlocks(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      const body = []
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) body.push(lines[i])
      out.push({ type: 'code', text: body.join('\n') })
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = []
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(tableCells(lines[i]))
      i--
      const width = Math.max(...rows.map(r => r.length))
      out.push({ type: 'table', rows: rows.map(r => [...r, ...Array(width - r.length).fill('')]) })
      continue
    }
    if (!line.trim()) continue
    let m
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) out.push({ type: 'h', ...(m[1].length === 1 ? { level: 1 } : m[1].length > 2 ? { level: 3 } : {}), runs: inlineMarkdown(m[2]) })
    else if ((m = /^\s*(?:[-*+]\s+)?\[( |x|X)?\]\s+(.*)$/.exec(line))) out.push({ type: 'check', done: !!m[1]?.trim(), runs: inlineMarkdown(m[2]) })
    else if ((m = /^\s*[-*+•]\s+(.*)$/.exec(line))) out.push({ type: 'li', runs: inlineMarkdown(m[1]) })
    else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) out.push({ type: 'ol', runs: inlineMarkdown(m[1]) })
    else if ((m = /^>\s?(.*)$/.exec(line))) out.push({ type: 'quote', runs: inlineMarkdown(m[1]) })
    else out.push({ type: 'p', runs: inlineMarkdown(line) })
  }
  return out
}
export const hasMarkdown = text => /[*_~`#>|[]|^\s*([-+]|\d+[.)])\s/.test(text)

/* ---------- pasted html ---------- */

const truthy = v => v != null && v !== 'false' && v !== '0'
// Pasted html as blocks: paragraphs, headings, lists, checklists, quotes, callouts, code and tables, each with its marks.
export function htmlToBlocks(html) {
  const out = [], stack = []
  let cur = null, skip = 0, table = null, cell = null
  const within = test => stack.findLast(test)
  const kind = () => {
    if (within(f => f.tag === 'pre')) return { type: 'code' }
    const h = within(f => /^h[1-6]$/.test(f.tag))
    if (h) return { type: 'h', ...(h.tag === 'h1' ? { level: 1 } : h.tag === 'h2' ? {} : { level: 3 }) }
    const li = within(f => f.tag === 'li')
    if (li) {
      const a = li.attrs
      if (li.check != null || a['data-type'] === 'todo_item' || a.role === 'checkbox' || 'data-checked' in a || 'data-done' in a) {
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
  const push = text => {
    if (table) { if (cell != null) table.rows.at(-1)[cell] += text; return }
    const k = kind()
    if (k.type !== 'code') text = text.replace(/[\t\n\r ]+/g, ' ')
    if (!cur) { if (k.type !== 'code' && !text.trim()) return; cur = { ...k, runs: [] } }
    const marks = {}
    for (const f of stack) Object.assign(marks, f.marks)
    if (cur.type === 'code') pushRun(cur.runs, text, {})
    else pushRun(cur.runs, textOf(cur.runs).endsWith(' ') ? text.replace(/^ /, '') : text, marks)
  }
  for (const t of tokens(html)) {
    if (t.text != null) { if (!skip) push(t.text.replace(/ /g, ' ')); continue }
    if (SKIP.has(t.tag)) { if (t.close) skip = Math.max(0, skip - 1); else if (!t.selfClosing) skip++; continue }
    if (skip) continue
    if (t.tag === 'br') { if (within(f => f.tag === 'pre')) push('\n'); else if (!table) flush(); else if (cell != null) push(' '); continue }
    if (t.tag === 'input' && (t.attrs.type || '').toLowerCase() === 'checkbox') {
      const li = within(f => f.tag === 'li')
      if (li) li.check = 'checked' in t.attrs
      continue
    }
    if (t.tag === 'table' && !table && !t.close) { flush(); table = { rows: [] }; stack.push({ tag: 'table', attrs: t.attrs, marks: {} }); continue }
    if (table) {
      if (t.tag === 'tr' && !t.close) { table.rows.push([]); cell = null }
      else if ((t.tag === 'td' || t.tag === 'th') && !t.close) { if (!table.rows.length) table.rows.push([]); table.rows.at(-1).push(''); cell = table.rows.at(-1).length - 1 }
      else if (t.tag === 'table' && t.close) {
        const rows = table.rows.map(r => r.map(c => c.replace(/\s+/g, ' ').trim())).filter(r => r.length)
        const width = Math.max(0, ...rows.map(r => r.length))
        if (width) out.push({ type: 'table', rows: rows.map(r => [...r, ...Array(width - r.length).fill('')]) })
        table = cell = null
        stack.length = Math.max(0, stack.findLastIndex(f => f.tag === 'table'))
      }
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
