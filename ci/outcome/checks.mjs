import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { posix, join } from 'node:path'
import { promisify } from 'node:util'
import { tool } from './render.mjs'

const VI_LETTER = /[\u0102\u0103\u0110\u0111\u01A0\u01A1\u01AF\u01B0\u1EA0-\u1EF9]/
const VI_MARKED = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i
const STRIPPED_VI = new Set(['khong', 'duoc', 'nguoi', 'cua', 'cac', 'nhung', 'mot', 'voi', 'nay', 'theo', 'tang', 'giam', 'trieu', 'ty', 'nghin', 'doanh', 'thang', 'nam', 'va', 'la', 'de', 'den', 'tu', 'trong', 'cho', 'viec', 'nhieu', 'hon', 'dong', 'bao', 'cao', 'ket', 'qua', 'phan', 'tich', 'khach', 'hang', 'quy', 'so', 'sanh', 'muc', 'tieu', 'can', 'nen', 'chi', 'phi', 'loi', 'nhuan', 'thi', 'truong'])
const UNIT_WORDS = ['million', 'billion', 'thousand', 'trillion', 'tỷ', 'tỉ', 'triệu', 'nghìn', 'ngàn', 'đồng', 'VND', 'VNĐ', 'USD', 'EUR']
const GLUED = new RegExp(`\\d(${UNIT_WORDS.join('|')})(?![\\p{L}])`, 'giu')
const MOJIBAKE = /Ã[\u0080-\u00BF]|Æ°|Æ¡|á»|áº|Ä‘|Ä\u0090|â€/
const RAIL_LABEL = /^[\p{Lu}\d][\p{Lu}\d &/:'-]{2,30}$/u
const PLACEHOLDER_TEXT = /\b(lorem ipsum|TBD|TODO|XX+%?)\b|\[(insert|add|enter|name|company|client|date|placeholder|chèn|nhập|tên)\b[^\]]{0,40}\]|\{\{[^}]*\}\}|click to (add|edit)|nhấp để thêm/i

const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const clip = (text, n = 70) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat
}
const norm = text => words(text).join(' ')
const jaccard = (a, b) => {
  const A = new Set(a), B = new Set(b)
  const inter = [...A].filter(w => B.has(w)).length
  return A.size + B.size ? inter / (A.size + B.size - inter) : 0
}
const list = (items, n = 4) => items.slice(0, n).join('; ') + (items.length > n ? `; and ${items.length - n} more` : '')
const verdict = (found, passText) => ({ pass: !found.length, detail: found.length ? list(found) : passText })
const unit = model => model.kind === 'deck' ? 'slide' : 'page'

export function numberStyle(token) {
  const hasComma = token.includes(','), hasDot = token.includes('.')
  if (hasComma && hasDot) return token.lastIndexOf('.') > token.lastIndexOf(',') ? 'en' : 'vi'
  const sep = hasComma ? ',' : hasDot ? '.' : null
  if (!sep) return null
  const groups = token.split(sep)
  if (groups.length > 2) return groups.slice(1).every(g => g.length === 3) ? (sep === ',' ? 'en' : 'vi') : null
  if (groups[1].length === 3) return null
  return sep === '.' ? 'en' : 'vi'
}

const slideBody = slide => slide.shapes
  .filter(s => s.paragraphs.join(' ').trim() !== slide.title)
  .flatMap(s => s.paragraphs)
  .join(' ')

const isRailLabel = text => RAIL_LABEL.test(text.trim()) && text.trim().split(/\s+/).length <= 4 && /\p{L}{2}/u.test(text)
const RAIL_GAP = 0.35 * 914400
const PT = 12700

function emptyRails(model) {
  const found = []
  for (const slide of model.slides) {
    for (const shape of slide.shapes) {
      const paras = shape.paragraphs
      const filled = paras.filter(p => p.trim())
      if (filled.length !== 1 || !isRailLabel(filled[0])) continue
      const after = paras.slice(paras.indexOf(filled[0]) + 1)
      const b = shape.box
      const below = b && slide.shapes.find(o => o !== shape && o.box
        && o.box.y >= b.y + b.h - 1 && o.box.y - (b.y + b.h) < RAIL_GAP
        && o.box.x < b.x + b.w && o.box.x + o.box.w > b.x)
      const emptyBelow = below && !below.paragraphs.join('').trim()
      if (after.length > 0 || emptyBelow) found.push(`slide ${slide.n}: "${filled[0].trim()}" has no body text`)
    }
  }
  return verdict(found, 'every labelled box has body text')
}

function emptyPlaceholders(model) {
  const found = []
  for (const slide of model.slides) {
    const text = slide.shapes.flatMap(s => s.paragraphs).join('').trim()
    if (!text && !slide.visuals) found.push(`slide ${slide.n} is empty`)
    for (const shape of slide.shapes) {
      if (shape.placeholder && !shape.paragraphs.join('').trim()) found.push(`slide ${slide.n}: ${shape.placeholder} placeholder "${shape.name}" has no text`)
    }
  }
  for (const h of model.headings) if (!h.text.trim()) found.push(`${h.where}: empty heading`)
  for (const block of model.blocks) {
    const m = block.text.match(PLACEHOLDER_TEXT)
    if (m) found.push(`${block.where}: placeholder text "${m[0]}" in "${clip(block.text)}"`)
  }
  return verdict(found, 'no empty placeholders or placeholder text')
}

export const DUPLICATE_SLIDE_JACCARD = 0.4

function duplicateSlides(model) {
  const found = []
  const bodies = model.slides.map(s => ({ n: s.n, title: s.title ?? '', words: words(slideBody(s)).filter(w => w.length > 2 && !/^\d+$/.test(w)) }))
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i], b = bodies[j]
      if (a.words.length < 4 || b.words.length < 4) continue
      const body = jaccard(a.words, b.words)
      const title = jaccard(words(a.title), words(b.title))
      if (body >= DUPLICATE_SLIDE_JACCARD && (title >= 0.3 || body >= 0.6)) found.push(`slides ${a.n} and ${b.n} repeat each other ("${clip(a.title, 40)}" / "${clip(b.title, 40)}", ${Math.round(body * 100)}% shared words)`)
    }
  }
  return verdict(found, 'no near-duplicate slides')
}

function duplicateHeadings(model) {
  const found = []
  const seen = new Map()
  const heads = model.kind === 'deck'
    ? model.slides.filter(s => s.title).map(s => ({ text: s.title, where: `slide ${s.n}` }))
    : model.headings
  for (const h of heads) {
    const key = norm(h.text)
    if (!key) continue
    if (seen.has(key)) found.push(`"${clip(h.text, 50)}" on ${seen.get(key)} and ${h.where}`)
    else seen.set(key, h.where)
  }
  const first = model.headings[0]
  if (model.kind === 'report' && model.title && first && norm(first.text) === norm(model.title)) found.push(`${first.where}: first heading repeats the title "${clip(model.title, 50)}"`)
  return verdict(found, 'headings are distinct')
}

function unitSpacing(model) {
  const found = new Set()
  for (const block of model.blocks) {
    for (const m of block.text.matchAll(GLUED)) {
      const start = Math.max(0, block.text.lastIndexOf(' ', m.index) + 1)
      found.add(`${block.where}: "${block.text.slice(start, m.index + m[0].length)}"`)
    }
  }
  return verdict([...found], 'numbers and units are spaced')
}

const MEASURE = new RegExp(`^\\s*(%|x\\b|lần|${UNIT_WORDS.join('|')})`, 'iu')

function isReference(model, text, token, index) {
  if (model.lang !== 'vi' || !/^\d{1,2}\.\d{1,2}$/.test(token)) return false
  return !MEASURE.test(text.slice(index + token.length)) && !/[$€]\s*$/.test(text.slice(0, index))
}

function separators(model) {
  const seen = { en: [], vi: [] }
  for (const block of model.blocks) {
    for (const { 0: token, index } of block.text.matchAll(/(?<![\d.,])\d+(?:[.,]\d+)+(?!\d)/g)) {
      const style = isReference(model, block.text, token, index) ? null : numberStyle(token)
      if (style && seen[style].length < 3) seen[style].push(`${block.where}: ${token}`)
    }
  }
  const mixed = seen.en.length && seen.vi.length
  return {
    pass: !mixed,
    detail: mixed ? `1,234.5 style (${list(seen.en, 2)}) mixed with 1.234,5 style (${list(seen.vi, 2)})` : 'one separator style',
  }
}

export const MANY_LONG_NUMBERS = 3

function longNumbers(model) {
  const found = new Set()
  for (const block of model.blocks) {
    for (const [token] of block.text.matchAll(/(?<![\d.,])\d{1,3}([.,])\d{3}(?:\1\d{3})+(?!\d)/g)) found.add(`${block.where}: ${token}`)
  }
  return found.size >= MANY_LONG_NUMBERS ? verdict([...found], '') : { pass: true, detail: `${found.size} raw numbers of a million or more` }
}

export const MAX_FONT_FAMILIES = 2

function fontFamilies(model) {
  const families = [...new Set(model.fonts.map(f => f.family))]
  return {
    pass: families.length <= MAX_FONT_FAMILIES,
    detail: `${families.length} famil${families.length === 1 ? 'y' : 'ies'}: ${families.join(', ') || 'none named'}`,
  }
}

function fontVietnamese(model) {
  if (!model.blocks.some(b => VI_LETTER.test(b.text))) return { pass: true, detail: 'no Vietnamese text' }
  const missing = model.fonts.filter(f => f.vietnamese === false).map(f => f.family)
  const unknown = model.fonts.filter(f => f.vietnamese == null).map(f => f.family)
  return {
    pass: !missing.length,
    detail: missing.length ? `no Vietnamese glyphs in ${missing.join(', ')}` : `fonts cover Vietnamese${unknown.length ? ` (coverage unknown for ${unknown.join(', ')})` : ''}`,
  }
}

const SLACK = 1

function overflow(model) {
  const found = new Set()
  for (const page of model.pages) {
    for (const line of page.lines) {
      if (line.xMin < -SLACK || line.yMin < -SLACK || line.xMax > page.width + SLACK || line.yMax > page.height + SLACK) found.add(`${unit(model)} ${page.n}: "${clip(line.text, 40)}" runs off the ${unit(model)}`)
    }
  }
  if (model.slideSize) {
    for (const slide of model.slides) {
      for (const shape of slide.shapes) {
        const b = shape.box
        if (!b || !shape.paragraphs.join('').trim()) continue
        if (b.x < 0 || b.y < 0 || b.x + b.w > model.slideSize.w || b.y + b.h > model.slideSize.h) found.add(`slide ${slide.n}: box "${clip(shape.paragraphs.join(' '), 40)}" sits past the slide edge`)
      }
    }
  }
  return verdict([...found], 'all text inside the page')
}

export const OVERLAP_SHARE = 0.25

function overlap(model) {
  const found = []
  for (const page of model.pages) {
    const lines = page.lines.filter(l => l.text.trim() && l.xMax > l.xMin && l.yMax > l.yMin)
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i], b = lines[j]
        const w = Math.min(a.xMax, b.xMax) - Math.max(a.xMin, b.xMin)
        const h = Math.min(a.yMax, b.yMax) - Math.max(a.yMin, b.yMin)
        if (w <= 0 || h <= 0) continue
        const smaller = Math.min((a.xMax - a.xMin) * (a.yMax - a.yMin), (b.xMax - b.xMin) * (b.yMax - b.yMin))
        if ((w * h) / smaller > OVERLAP_SHARE) found.push(`${unit(model)} ${page.n}: "${clip(a.text, 30)}" overlaps "${clip(b.text, 30)}"`)
      }
    }
  }
  return verdict(found, 'no text drawn over other text')
}

const LINE_TOP = 0.08
const LINE_BOTTOM = 0.88

function textOnLine(model) {
  const found = []
  for (const page of model.pages) {
    const rules = model.slides.find(s => s.n === page.n)?.rules ?? []
    for (const line of page.lines) {
      const height = line.yMax - line.yMin
      const hit = rules.some(r => Math.min(line.xMax, r.x + r.w) - Math.max(line.xMin, r.x) > 4 && r.y > line.yMin + LINE_TOP * height && r.y < line.yMin + LINE_BOTTOM * height)
      if (hit) found.push(`slide ${page.n}: "${clip(line.text, 40)}" runs over a line`)
    }
  }
  return verdict(found, 'no text runs over a line')
}

export const MIN_BODY_PT = 10

function smallText(model) {
  const found = new Map()
  for (const run of model.runs) {
    if (run.size == null || run.size >= MIN_BODY_PT || !run.text.trim()) continue
    const key = `${run.where} at ${run.size} pt`
    if (!found.has(key)) found.set(key, `${key}: "${clip(run.text, 40)}"`)
  }
  return verdict([...found.values()], `all text at ${MIN_BODY_PT} pt or more`)
}

function encoding(model) {
  const found = []
  for (const block of model.blocks) {
    if (block.text.includes('\uFFFD')) found.push(`${block.where}: replacement character in "${clip(block.text, 40)}"`)
    const bad = block.text.match(MOJIBAKE)
    if (bad) found.push(`${block.where}: mojibake "${bad[0]}" in "${clip(block.text, 40)}"`)
    if (block.text !== block.text.normalize('NFC')) found.push(`${block.where}: text is not NFC "${clip(block.text, 40)}"`)
  }
  return verdict(found, 'clean Unicode text')
}

function strippedVietnamese(model) {
  const found = []
  for (const block of model.blocks) {
    const ws = [...new Set(block.text.toLowerCase().match(/\p{L}+/gu))]
    if (ws.length < 5) continue
    const marked = ws.filter(w => VI_MARKED.test(w)).length
    const stripped = ws.filter(w => STRIPPED_VI.has(w)).length
    if (marked / ws.length < 0.1 && stripped / ws.length >= 0.4) found.push(`${block.where}: no diacritics in "${clip(block.text, 50)}"`)
  }
  return verdict(found, 'Vietnamese words carry their diacritics')
}

const ENGLISH_LABEL = /^(KEY TAKEAWAYS?|TAKEAWAYS?|SUMMARY|EXECUTIVE SUMMARY|NEXT STEPS|SOURCES?|NOTES?|RECOMMENDATIONS?|AGENDA|APPENDIX|RISKS?|OPTIONS?|DECISIONS?)$/

function foreignLabels(model) {
  const found = model.blocks.filter(b => ENGLISH_LABEL.test(b.text.trim())).map(b => `${b.where}: English label "${b.text.trim()}" in a Vietnamese ${model.kind}`)
  return verdict(found, 'labels are in Vietnamese')
}

export const FACTS_SHARE = 0.8

function facts(model) {
  const text = model.blocks.map(b => b.text).join('\n')
  const missing = model.facts.filter(f => !new RegExp(f.pattern, 'i').test(text)).map(f => f.label)
  const share = 1 - missing.length / model.facts.length
  return { pass: share >= FACTS_SHARE, detail: missing.length ? `missing ${list(missing)}` : 'every source fact is there' }
}

const deckOnly = m => m.kind === 'deck'
const viOnly = m => m.lang === 'vi'

export const CHECKS = [
  { id: 'empty-rail', label: 'Labelled boxes have body text', weight: 3, applies: deckOnly, run: emptyRails },
  { id: 'empty-placeholder', label: 'No empty placeholders, slides or placeholder text', weight: 3, run: emptyPlaceholders },
  { id: 'duplicate-slides', label: 'No near-duplicate slides', weight: 2, applies: deckOnly, run: duplicateSlides },
  { id: 'duplicate-headings', label: 'Headings distinct and not repeating the title', weight: 2, run: duplicateHeadings },
  { id: 'unit-spacing', label: 'Numbers spaced from their units', weight: 2, run: unitSpacing },
  { id: 'separators', label: 'One thousand/decimal separator style', weight: 1, run: separators },
  { id: 'long-numbers', label: 'Large numbers scaled (no 131,200,000)', weight: 1, run: longNumbers },
  { id: 'font-families', label: `At most ${MAX_FONT_FAMILIES} font families`, weight: 1, run: fontFamilies },
  { id: 'font-vietnamese', label: 'Fonts cover Vietnamese', weight: 2, run: fontVietnamese },
  { id: 'overflow', label: 'Text stays inside the page', weight: 3, run: overflow },
  { id: 'text-overlap', label: 'No text drawn over other text', weight: 2, run: overlap },
  { id: 'text-on-line', label: 'No text runs over a table or divider line', weight: 1, applies: deckOnly, run: textOnLine },
  { id: 'small-text', label: `Text at ${MIN_BODY_PT} pt or more`, weight: 1, run: smallText },
  { id: 'encoding', label: 'Clean Unicode (NFC, no mojibake, no U+FFFD)', weight: 3, run: encoding },
  { id: 'vi-diacritics', label: 'Vietnamese words carry diacritics', weight: 3, applies: viOnly, run: strippedVietnamese },
  { id: 'foreign-label', label: 'Labels are in the language of the work', weight: 2, applies: viOnly, run: foreignLabels },
  { id: 'facts', label: 'Carries the facts the sources give', weight: 3, applies: m => m.facts?.length > 0, run: facts },
]

export function runChecks(model) {
  return CHECKS.filter(c => !c.applies || c.applies(model)).map(c => ({ id: c.id, label: c.label, weight: c.weight, ...c.run(model) }))
}

export function deterministicScore(checks) {
  const total = checks.reduce((s, c) => s + c.weight, 0)
  return total ? Math.round((1000 * checks.reduce((s, c) => s + (c.pass ? c.weight : 0), 0)) / total) / 10 : 100
}

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const decode = s => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? m))
const attr = (xml, name) => xml.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
const all = (xml, re) => [...xml.matchAll(re)]

async function openZip(file) {
  const require = createRequire(join(import.meta.dirname, '../../server/package.json'))
  const { default: JSZip } = await import(require.resolve('jszip'))
  const zip = await JSZip.loadAsync(await readFile(file))
  return { read: path => zip.file(path)?.async('string') ?? Promise.resolve(null) }
}

const target = (dir, t) => t.startsWith('/') ? t.slice(1) : posix.normalize(posix.join(dir, t))
const rels = async (zip, part) => {
  const dir = posix.dirname(part)
  const xml = await zip.read(posix.join(dir, '_rels', `${posix.basename(part)}.rels`))
  return Object.fromEntries(all(xml ?? '', /<Relationship\b[^>]*>/g).map(([r]) => [attr(r, 'Id'), target(dir, attr(r, 'Target'))]))
}

const themeFonts = xml => ({
  major: xml?.match(/<a:majorFont>\s*<a:latin typeface="([^"]*)"/)?.[1] ?? null,
  minor: xml?.match(/<a:minorFont>\s*<a:latin typeface="([^"]*)"/)?.[1] ?? null,
})

export function formatChartValue(value, code) {
  const v = Number(value)
  if (!code || code === 'General' || Number.isNaN(v)) return String(value)
  const literals = []
  const pattern = code.split(';')[0].replace(/"([^"]*)"|\\(.)/g, (m, q, c) => `\u0000${literals.push(q ?? c) - 1}\u0000`)
  const numeric = pattern.match(/[#0,.]+/)?.[0] ?? '0'
  const decimals = numeric.includes('.') ? numeric.split('.')[1].replace(/[^0#]/g, '').length : 0
  const scaled = pattern.includes('%') ? v * 100 : v
  let digits = Math.abs(scaled).toFixed(decimals)
  if (numeric.includes(',')) {
    const [int, frac] = digits.split('.')
    digits = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? `.${frac}` : '')
  }
  return pattern.replace(numeric, (scaled < 0 ? '-' : '') + digits)
    .replace(/[_*]./g, '').replace(/\[[^\]]*\]/g, '')
    .replace(/\u0000(\d+)\u0000/g, (m, i) => literals[Number(i)])
}

function topLevel(spTree) {
  const out = []
  let depth = 0
  const re = /<p:grpSp>|<\/p:grpSp>|<p:sp>[\s\S]*?<\/p:sp>|<p:graphicFrame>[\s\S]*?<\/p:graphicFrame>|<p:pic>[\s\S]*?<\/p:pic>/g
  for (const [xml] of spTree.matchAll(re)) {
    if (xml === '<p:grpSp>') depth++
    else if (xml === '</p:grpSp>') depth--
    else out.push({ xml, grouped: depth > 0 })
  }
  return out
}

const drawingParagraphs = xml => all(xml, /<a:p>[\s\S]*?<\/a:p>|<a:p\/>/g).map(([p]) => decode(all(p, /<a:t>([^<]*)<\/a:t>|<a:br\/>/g).map(m => m[1] ?? '\n').join('')))
const boxOf = xml => {
  const off = xml.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/), ext = xml.match(/<a:ext cx="(\d+)" cy="(\d+)"\/>/)
  return off && ext ? { x: +off[1], y: +off[2], w: +ext[1], h: +ext[2] } : null
}

export function chartLabels(ser) {
  const val = ser.match(/<c:val>[\s\S]*?<\/c:val>/)?.[0] ?? ''
  const formatIn = xml => { const tag = xml?.match(/<c:numFmt [^>]*>/)?.[0]; return tag ? decode(attr(tag, 'formatCode')) : null }
  const labels = ser.match(/<c:dLbls>[\s\S]*?<\/c:dLbls>/)?.[0] ?? ''
  const perPoint = new Map(all(labels, /<c:dLbl>[\s\S]*?<\/c:dLbl>/g).map(([l]) => [l.match(/<c:idx val="(\d+)"/)?.[1], formatIn(l)]))
  const written = new Map(all(labels, /<c:dLbl>[\s\S]*?<\/c:dLbl>/g).map(([l]) => [l.match(/<c:idx val="(\d+)"/)?.[1], decode(all(l, /<a:t>([^<]*)<\/a:t>/g).map(m => m[1]).join(''))]))
  const shared = formatIn(labels.replace(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g, '')) ?? decode(val.match(/<c:formatCode>([^<]*)<\/c:formatCode>/)?.[1] ?? 'General')
  return all(val, /<c:pt idx="(\d+)"[^>]*>\s*<c:v>([^<]*)<\/c:v>/g).map(([, idx, v]) => written.get(idx) || formatChartValue(v, perPoint.get(idx) ?? shared))
}

const pair = (xml, tag, a, b) => xml.match(new RegExp(`<a:${tag} ${a}="(-?\\d+)" ${b}="(-?\\d+)"`))?.slice(1).map(Number)
const RULE = { thick: 2.5, wide: 30 }

export function rulesIn(xml) {
  const rules = []
  const stack = [{ sx: 1, sy: 1, dx: 0, dy: 0 }]
  for (const [tag] of xml.matchAll(/<p:grpSp>[\s\S]*?(?:<\/p:grpSpPr>|<p:grpSpPr\/>)|<\/p:grpSp>|<p:(sp|cxnSp)>[\s\S]*?<\/p:\1>/g)) {
    const on = stack.at(-1)
    if (tag === '</p:grpSp>') { stack.pop(); continue }
    const off = pair(tag, 'off', 'x', 'y'), ext = pair(tag, 'ext', 'cx', 'cy')
    if (tag.startsWith('<p:grpSp>')) {
      const from = pair(tag, 'chOff', 'x', 'y'), size = pair(tag, 'chExt', 'cx', 'cy')
      if (!off || !ext || !from || !size?.[0] || !size[1]) { stack.push(on); continue }
      const sx = ext[0] / size[0], sy = ext[1] / size[1]
      stack.push({ sx: on.sx * sx, sy: on.sy * sy, dx: on.dx + on.sx * (off[0] - from[0] * sx), dy: on.dy + on.sy * (off[1] - from[1] * sy) })
      continue
    }
    if (!off || !ext || /<a:t>/.test(tag) || !/<p:spPr[\s\S]*<a:solidFill>[\s\S]*<\/p:spPr>/.test(tag)) continue
    const w = on.sx * ext[0] / PT, h = on.sy * ext[1] / PT
    if (h <= RULE.thick && w >= RULE.wide) rules.push({ x: (on.dx + on.sx * off[0]) / PT, y: (on.dy + on.sy * off[1]) / PT + h / 2, w })
  }
  return rules
}

async function chartBlocks(zip, part, where) {
  const xml = await zip.read(part)
  if (!xml) return []
  const blocks = []
  for (const [t] of all(xml, /<c:title>[\s\S]*?<\/c:title>/g)) {
    const text = decode(all(t, /<a:t>([^<]*)<\/a:t>/g).map(m => m[1]).join(''))
    if (text) blocks.push({ where, text })
  }
  for (const [ser] of all(xml, /<c:ser>[\s\S]*?<\/c:ser>/g)) {
    const name = ser.match(/<c:tx>[\s\S]*?<c:v>([^<]*)<\/c:v>/)?.[1]
    if (name) blocks.push({ where, text: decode(name) })
    const cats = all(ser.match(/<c:cat>[\s\S]*?<\/c:cat>/)?.[0] ?? '', /<c:v>([^<]*)<\/c:v>/g).map(m => decode(m[1]))
    if (cats.length) blocks.push({ where, text: cats.join(', ') })
    const values = chartLabels(ser)
    if (values.length) blocks.push({ where: `${where} chart`, text: values.join(', ') })
  }
  return blocks
}

async function extractDeck(zip) {
  const pres = await zip.read('ppt/presentation.xml')
  const presRels = await rels(zip, 'ppt/presentation.xml')
  const size = pres.match(/<p:sldSz cx="(\d+)" cy="(\d+)"/)
  const theme = themeFonts(await zip.read('ppt/theme/theme1.xml'))
  const resolveFont = f => f === '+mj-lt' ? theme.major : f === '+mn-lt' ? theme.minor : f
  const slides = [], blocks = [], runs = []
  const order = all(pres.match(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/)?.[0] ?? '', /r:id="([^"]+)"/g).map(m => presRels[m[1]])
  for (const [index, part] of order.entries()) {
    const n = index + 1, where = `slide ${n}`
    const xml = await zip.read(part)
    const slideRels = await rels(zip, part)
    const shapes = []
    let visuals = false
    for (const node of topLevel(xml.match(/<p:spTree>[\s\S]*<\/p:spTree>/)?.[0] ?? '')) {
      if (node.xml.startsWith('<p:pic>')) { visuals = true; continue }
      const chartId = node.xml.match(/<c:chart [^>]*r:id="([^"]+)"/)?.[1]
      if (chartId) { visuals = true; blocks.push(...await chartBlocks(zip, slideRels[chartId], where)); continue }
      const ph = node.xml.match(/<p:ph\b[^>]*>/)?.[0]
      if (!/<p:txBody>|<a:tbl>/.test(node.xml) && !ph) continue
      if (/<a:tbl>/.test(node.xml)) visuals = true
      const paragraphs = drawingParagraphs(node.xml)
      const shapeRuns = all(node.xml, /<a:r>[\s\S]*?<\/a:r>/g).map(([r]) => {
        const sz = attr(r.match(/<a:rPr[^>]*>/)?.[0] ?? '', 'sz')
        return { where, font: resolveFont(r.match(/<a:latin typeface="([^"]*)"/)?.[1] ?? '+mn-lt'), size: sz ? Number(sz) / 100 : null, text: decode(r.match(/<a:t>([^<]*)<\/a:t>/)?.[1] ?? '') }
      })
      runs.push(...shapeRuns)
      const maxSize = Math.max(0, ...shapeRuns.filter(r => r.text.trim()).map(r => r.size ?? 0))
      shapes.push({
        name: decode(node.xml.match(/<p:cNvPr [^>]*name="([^"]*)"/)?.[1] ?? ''),
        placeholder: ph ? (attr(ph, 'type') ?? 'body') : null,
        box: node.grouped ? null : boxOf(node.xml),
        paragraphs,
        maxSize,
      })
      for (const p of paragraphs) if (p.trim()) blocks.push({ where, text: p })
    }
    const texty = shapes.filter(s => s.paragraphs.join('').trim())
    const titleShape = texty.find(s => /title/i.test(s.placeholder ?? ''))
      ?? texty.filter(s => s.paragraphs.length <= 3 && /\p{L}{3}/u.test(s.paragraphs.join(' '))).sort((a, b) => b.maxSize - a.maxSize || (a.box?.y ?? 0) - (b.box?.y ?? 0))[0]
    slides.push({ n, title: titleShape ? titleShape.paragraphs.join(' ').trim() : null, shapes: shapes.map(({ maxSize, ...s }) => s), visuals, rules: rulesIn(xml) })
  }
  const title = decode((await zip.read('docProps/core.xml'))?.match(/<dc:title>([^<]*)<\/dc:title>/)?.[1] ?? '') || null
  return { title, slideSize: size ? { w: +size[1], h: +size[2] } : null, slides, headings: [], blocks, runs }
}

async function extractReport(zip) {
  const docRels = await rels(zip, 'word/document.xml').catch(() => ({}))
  const doc = await zip.read('word/document.xml')
  const stylesXml = (await zip.read('word/styles.xml')) ?? ''
  const theme = themeFonts(await zip.read('word/theme/theme1.xml'))
  const fontOf = rPr => {
    const f = rPr?.match(/<w:rFonts\b[^>]*>/)?.[0]
    if (!f) return null
    const direct = attr(f, 'w:ascii') ?? attr(f, 'w:hAnsi')
    if (direct) return direct
    const t = attr(f, 'w:asciiTheme') ?? attr(f, 'w:hAnsiTheme')
    return t ? (t.startsWith('major') ? theme.major : theme.minor) : null
  }
  const sizeOf = rPr => { const v = rPr?.match(/<w:sz w:val="(\d+)"/)?.[1]; return v ? Number(v) / 2 : null }
  const styles = Object.fromEntries(all(stylesXml, /<w:style\b[\s\S]*?<\/w:style>/g).map(([s]) => {
    const rPr = s.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0]
    return [attr(s, 'w:styleId'), {
      name: (s.match(/<w:name w:val="([^"]*)"/)?.[1] ?? '').toLowerCase(),
      basedOn: s.match(/<w:basedOn w:val="([^"]*)"/)?.[1],
      outline: s.match(/<w:outlineLvl w:val="(\d)"/)?.[1],
      font: fontOf(rPr), size: sizeOf(rPr),
    }]
  }))
  const defaults = stylesXml.match(/<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/)?.[0]
  const defaultFont = fontOf(defaults) ?? theme.minor, defaultSize = sizeOf(defaults) ?? 10
  const normal = Object.keys(styles).find(id => styles[id].name === 'normal')
  const inherit = (id, key) => {
    for (let s = id ?? normal, hops = 0; s && styles[s] && hops < 20; s = styles[s].basedOn, hops++) if (styles[s][key] != null) return styles[s][key]
    return null
  }
  const headings = [], blocks = [], runs = []
  let title = null, n = 0
  for (const [p] of all(doc, /<w:p\b[^>]*>[\s\S]*?<\/w:p>|<w:p\b[^>]*\/>/g)) {
    n++
    const styleId = p.match(/<w:pStyle w:val="([^"]*)"/)?.[1]
    const style = styles[styleId]
    const pieces = all(p, /<w:r\b[^>]*>[\s\S]*?<\/w:r>/g).map(([r]) => {
      const rPr = r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0]
      const text = decode(all(r, /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g).map(m => m[1] ?? (m[0] === '<w:tab/>' ? '\t' : '\n')).join(''))
      return { text, font: fontOf(rPr) ?? inherit(styleId, 'font') ?? defaultFont, size: sizeOf(rPr) ?? inherit(styleId, 'size') ?? defaultSize }
    })
    const text = pieces.map(x => x.text).join('')
    const where = `paragraph ${n}`
    const name = style?.name ?? ''
    const level = name === 'title' ? 0 : /^heading \d$/.test(name) ? Number(name.slice(8)) : style?.outline != null ? Number(style.outline) + 1 : null
    if (level === 0) title ??= text.trim()
    else if (level) headings.push({ level, text, where })
    const links = [...new Set(all(p, /<w:hyperlink\b[^>]*r:id="([^"]+)"/g).map(m => docRels[m[1]]?.match(/https?:\/+([^/]+)/)?.[1]).filter(Boolean))]
    if (text.trim()) blocks.push({ where, text, ...(links.length && { links }) })
    for (const piece of pieces) runs.push({ where, ...piece })
  }
  title ??= decode((await zip.read('docProps/core.xml'))?.match(/<dc:title>([^<]*)<\/dc:title>/)?.[1] ?? '') || null
  return { title, slideSize: null, slides: [], headings, blocks, runs }
}

const KNOWN_VI = { arial: true, 'times new roman': true, calibri: true, 'calibri light': true, cambria: true, 'segoe ui': true, tahoma: true, verdana: true, roboto: true, inter: true, 'noto sans': true, 'noto serif': true, 'be vietnam pro': true, 'open sans': true, aptos: true, 'courier new': true, helvetica: false, 'helvetica neue': false, futura: false, 'gill sans': false, 'gill sans mt': false, avenir: false, 'century gothic': false, 'franklin gothic': false, gotham: false }

async function fontCoverage(families) {
  const familiesFrom = async args => {
    try {
      const { cmd, env } = tool('fc-list')
      const { stdout } = await promisify(execFile)(cmd, args, { env })
      return new Set(stdout.split('\n').flatMap(l => l.split(',')).map(s => s.trim().toLowerCase()).filter(Boolean))
    } catch {
      return new Set()
    }
  }
  const installed = await familiesFrom([':', 'family'])
  const covering = await familiesFrom([':charset=1ea0 1ef9 111 1b0', 'family'])
  return families.map(family => {
    const key = family.toLowerCase()
    return { family, vietnamese: installed.has(key) ? covering.has(key) : (KNOWN_VI[key] ?? null) }
  })
}

const pageOf = (pages, text) => {
  const needle = norm(text).slice(0, 40)
  if (!needle) return null
  return pages.find(p => norm(p.lines.map(l => l.text).join(' ')).includes(needle))?.n ?? null
}

export async function extract(file, { kind, lang, pages = [] }) {
  const zip = await openZip(file)
  const parts = kind === 'deck' ? await extractDeck(zip) : await extractReport(zip)
  if (kind === 'report') {
    const texts = new Map([...parts.headings, ...parts.blocks].map(b => [b.where, b.text]))
    const pageFor = new Map([...texts].map(([w, text]) => [w, pageOf(pages, text)]))
    for (const item of [...parts.blocks, ...parts.headings, ...parts.runs]) {
      const page = pageFor.get(item.where)
      if (page) item.where = `page ${page}`
    }
  }
  const families = [...new Set(parts.runs.filter(r => r.text.trim() && r.font).map(r => r.font))]
  return { kind, lang, ...parts, fonts: await fontCoverage(families), pages }
}

export function plainText(model, { links = false } = {}) {
  const lines = []
  let last = null
  for (const b of model.blocks) {
    if (b.where !== last) lines.push(`\n[${b.where}]`)
    last = b.where
    lines.push(links && b.links ? `${b.text} [cites ${b.links.join(', ')}]` : b.text)
  }
  return lines.join('\n').trim()
}
