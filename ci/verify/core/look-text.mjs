import { contrast, distance, hex, over, parseColour } from './colour.mjs'

export const LOOK_FORMAT = 'legan-look/1'
const NAME = 32
const SAME = 0.5
const NEAR_COLOUR = 12
const READ_EDGE = 1568
const READ_PIXELS = 1_150_000
const NOT_SIZES = /^--(space|r|text|weight|leading|z|duration|speed|shimmer|optical|tracking)-/

const num = n => (n == null || !Number.isFinite(n) ? '?' : String(Math.round(n * 10) / 10))
const signed = n => (n > 0 ? `+${num(n)}` : num(n))
const short = name => {
  const one = String(name ?? '').replace(/\s+/g, ' ').trim()
  return one.length > NAME ? `${one.slice(0, NAME - 1)}…` : one
}
export const who = item => `${item.role}${item.name ? ` "${short(item.name)}"` : ''}`

export function readCost({ width, height }) {
  if (!(width > 0 && height > 0)) return 0
  const scale = Math.min(1, READ_EDGE / Math.max(width, height), Math.sqrt(READ_PIXELS / (width * height)))
  return Math.max(1, Math.ceil((Math.round(width * scale) * Math.round(height * scale)) / 750))
}

export function tokenIndex(tokens = {}, rootSize = 16) {
  const index = { colours: [], lengths: [], numbers: [] }
  for (const [name, { value, normal }] of Object.entries(tokens)) {
    const length = /^(-?\d*\.?\d+)(px|rem)$/.exec(value)
    if (length) index.lengths.push({ name, v: Number(length[1]) * (length[2] === 'rem' ? rootSize : 1) })
    else if (/^-?\d*\.?\d+$/.test(value)) index.numbers.push({ name, v: Number(value) })
    else {
      const c = parseColour(normal) ?? parseColour(value)
      if (c) index.colours.push({ name, c })
    }
  }
  return index
}

const PREFER = {
  space: name => name.startsWith('--space-'),
  radius: name => name.startsWith('--r-'),
  text: name => name.startsWith('--text-'),
  size: name => !NOT_SIZES.test(name),
}

export function lengthNames(index, value, kind) {
  if (value == null || Math.abs(value) < 0.05) return []
  const hits = index.lengths.filter(t => Math.abs(t.v - value) < 0.05).map(t => t.name)
  const first = hits.filter(PREFER[kind] ?? PREFER.size)
  const rest = kind === 'space' || kind === 'size' ? hits.filter(n => !first.includes(n) && PREFER.size(n)) : []
  return [...first, ...rest].slice(0, 2)
}

const lengthText = (index, value, kind, { raw = false } = {}) => {
  if (value == null) return '?'
  const names = lengthNames(index, value, kind)
  if (names.length) return `${num(value)} ${names.join(' ')}`
  return raw && Math.abs(value) >= 0.05 ? `${num(value)} raw` : num(value)
}

export function colourNames(index, c) {
  const exact = index.colours.filter(t => distance(t.c, c) <= 1).map(t => t.name)
  if (exact.length) return { names: exact.slice(0, 2) }
  const near = index.colours.map(t => ({ name: t.name, off: distance(t.c, c) })).filter(t => t.off <= NEAR_COLOUR).sort((a, b) => a.off - b.off)[0]
  return { names: [], near }
}

const paintOf = paint => (paint ? parseColour(paint.normal) ?? parseColour(paint.raw) : null)

const colourText = (index, c) => {
  if (!c) return '?'
  if (c.a === 0) return 'none'
  const { names, near } = colourNames(index, c)
  if (names.length) return `${hex(c)} ${names.join(' ')}`
  return `${hex(c)} raw${near ? `, near ${near.name} (${near.off} off)` : ''}`
}

const WHITE = { r: 255, g: 255, b: 255, a: 1 }
const BLACK = { r: 0, g: 0, b: 0, a: 1 }

export function backdropOf(item, theme) {
  const layers = [paintOf(item.background), ...(item.backdrop ?? []).map(paintOf)].filter(c => c && c.a > 0)
  const opaque = layers.findIndex(c => c.a >= 1)
  const stack = opaque < 0 ? [...layers, theme === 'dark' ? BLACK : WHITE] : layers.slice(0, opaque + 1)
  return { colour: stack.reduceRight((below, top) => over(top, below)), assumed: opaque < 0 }
}

const level = (ratio, font) => {
  const large = font.size >= 24 || (font.size >= 18.66 && font.weight >= 700)
  if (ratio >= 7) return 'AAA'
  if (ratio >= 4.5) return 'AA'
  if (ratio >= 3) return large ? 'AA large text' : 'fails AA for text this size'
  return 'fails AA'
}

const sides = (values, index, kind) => {
  if (!values || values.every(v => !v)) return '0'
  const same = values.every(v => v === values[0])
  const shown = same ? [values[0]] : values
  return shown.map(v => lengthText(index, v, kind, { raw: true })).join(', ')
}

const edgesOf = (box, container) => {
  const inner = { x: container.box.x + container.border[3], y: container.box.y + container.border[0], right: container.box.x + container.box.width - container.border[1], bottom: container.box.y + container.box.height - container.border[2] }
  return { left: box.x - inner.x, top: box.y - inner.y, right: inner.right - (box.x + box.width), bottom: inner.bottom - (box.y + box.height) }
}

const gapBetween = (a, b) => {
  const xGap = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width))
  const yGap = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height))
  if (xGap >= -SAME && yGap < 0) return { axis: 'x', gap: xGap }
  if (yGap >= -SAME && xGap < 0) return { axis: 'y', gap: yGap }
  if (xGap >= 0 || yGap >= 0) return xGap >= yGap ? { axis: 'x', gap: xGap } : { axis: 'y', gap: yGap }
  return { axis: 'overlap', gap: Math.max(xGap, yGap) }
}

const METRICS = {
  top: i => i.box.y,
  'centre y': i => i.box.y + i.box.height / 2,
  bottom: i => i.box.y + i.box.height,
  baseline: i => i.text?.baseline ?? null,
  left: i => i.box.x,
  'centre x': i => i.box.x + i.box.width / 2,
  'text left': i => i.text?.left ?? null,
}

export const axisOf = items => {
  if (items.length < 2) return 'x'
  const centres = items.map(i => [i.box.x + i.box.width / 2, i.box.y + i.box.height / 2])
  const spread = k => Math.max(...centres.map(c => c[k])) - Math.min(...centres.map(c => c[k]))
  return spread(0) >= spread(1) ? 'x' : 'y'
}

const overlap = (a, b, axis) => (axis === 'x' ? Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) : Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) > 0

function lineUp(target, others, metrics, where) {
  const shared = []
  const off = []
  for (const metric of metrics) {
    const mine = METRICS[metric](target)
    if (mine == null) continue
    const diffs = others.map(o => ({ o, d: METRICS[metric](o) })).filter(x => x.d != null).map(x => ({ o: x.o, d: x.d - mine }))
    if (!diffs.length) continue
    const apart = diffs.filter(x => Math.abs(x.d) > SAME)
    if (!apart.length) shared.push(metric)
    else off.push(`${metric} ${apart.slice(0, 3).map(x => `${who(x.o)} ${signed(x.d)}`).join(', ')}${apart.length < diffs.length ? ', the rest same' : ''}`)
  }
  return [shared.length ? `shares ${shared.join(', ')} with ${others.length === 1 ? who(others[0]) : `all ${others.length} ${where}`}` : null, ...off].filter(Boolean)
}

function alignment(target, others) {
  const row = others.filter(o => overlap(target.box, o.box, 'x'))
  const column = others.filter(o => !row.includes(o) && overlap(target.box, o.box, 'y'))
  const parts = [
    ...(row.length ? lineUp(target, row, ['top', 'centre y', 'bottom', 'baseline'], 'on its row') : []),
    ...(column.length ? lineUp(target, column, ['left', 'centre x', 'text left'], 'in its column') : []),
  ]
  return parts.length ? parts : ['no neighbour on its row or in its column']
}

export function linesOf(items) {
  const lines = []
  for (const item of [...items].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) {
    const line = lines.find(l => overlap(l[0].box, item.box, 'x'))
    if (line) line.push(item)
    else lines.push([item])
  }
  return lines.map(line => line.sort((a, b) => a.box.x - b.box.x))
}

const fontText = (index, font) => {
  const parts = [font.family, lengthText(index, font.size, 'text', { raw: true })]
  const weight = index.numbers.filter(t => t.name.startsWith('--weight-') && t.v === font.weight).map(t => t.name)[0]
  parts.push(`weight ${font.weight}${weight ? ` ${weight}` : ' raw'}`)
  parts.push(font.lineHeight == null ? 'line normal' : `line ${num(font.lineHeight)}`)
  if (font.letterSpacing) parts.push(`tracking ${num(font.letterSpacing)}`)
  if (font.numeric) parts.push(font.numeric)
  if (font.features) parts.push(font.features.replace(/"/g, ''))
  const opsz = /"opsz"\s+([\d.]+)/.exec(font.variation ?? '')?.[1]
  if (opsz) parts.push(`opsz ${opsz}`)
  if (font.loaded === false) parts.push('NOT LOADED, a fallback draws it')
  return parts.join(', ')
}

const textText = item => {
  const lines = item.text ? `${item.text.lines} line${item.text.lines === 1 ? '' : 's'}` : 'no text'
  if (!item.clipped?.length) return `${lines}, fits`
  return `${lines}, ${item.clipped.map(c => `${c.where === 'self' ? 'it' : c.where} ${c.kind === 'cut' ? `is cut by ${num(c.by)}px${c.ellipsis ? ' with an ellipsis' : ''}` : c.kind === 'scrolls' ? `scrolls ${num(c.by)}px more` : `overflows by ${num(c.by)}px`}${c.axis === 'y' ? ' vertically' : ''}`).join('; ')}`
}

const coverText = item => {
  if (item.offscreen) return `off screen (${item.offscreen}); look never scrolls`
  if (item.covered) return `covered at its centre by ${item.covered.by}${item.covered.role ? ` (role ${item.covered.role})` : ''}`
  return 'not covered'
}

const focusText = (index, item) => {
  const f = item.focus
  if (!f) return 'not focused; look never focuses'
  const ring = f.outline.style !== 'none' && f.outline.width ? `outline ${num(f.outline.width)} ${f.outline.style} ${colourText(index, paintOf(f.outline.colour))}${f.outline.offset ? ` offset ${num(f.outline.offset)}` : ''}` : 'no outline'
  const fill = paintOf(f.background)
  return `focused${f.self ? '' : ' inside it'}${f.visible ? ', focus-visible' : ''}; ${ring}${f.shadow ? '; with a box shadow' : ''}${fill && fill.a > 0 ? `; background ${colourText(index, fill)}` : ''}`
}

const surfaceText = (index, item) => {
  const parts = [`background ${colourText(index, paintOf(item.background))}${item.image ? ' with an image or gradient' : ''}`]
  const width = item.border.width
  if (width.some(Boolean) && item.border.style !== 'none') parts.push(`border ${width.every(w => w === width[0]) ? num(width[0]) : width.map(num).join(' ')} ${item.border.style} ${paintOf(item.border.colour)?.a === 0 ? 'transparent' : colourText(index, paintOf(item.border.colour))}`)
  if (item.shadow) parts.push('box shadow')
  if (item.opacity < 1) parts.push(`opacity ${item.opacity}`)
  return parts.join('; ')
}

function colourRow(index, item, theme) {
  const ink = paintOf(item.colour)
  const back = backdropOf(item, theme)
  if (!ink) return '?'
  const ratio = contrast(ink, back.colour)
  return `text ${colourText(index, ink)} on ${colourText(index, back.colour)}${back.assumed ? ' (no opaque background found; page default assumed)' : ''}; contrast ${ratio}:1 ${level(ratio, item.font)}${item.opacity < 1 ? `, before opacity ${item.opacity}` : ''}`
}

const TYPE_FIELDS = [['size', f => f.size], ['lineHeight', f => f.lineHeight, 'line'], ['weight', f => f.weight], ['letterSpacing', f => f.letterSpacing, 'tracking'], ['opticalSize', f => Number(/"opsz"\s+([\d.]+)/.exec(f.variation ?? '')?.[1] ?? NaN), 'opsz']]

export function referenceRows(look) {
  const rows = []
  const t = look.target
  for (const ref of look.references ?? []) {
    if (ref.expected == null) {
      rows.push({ key: `reference ${ref.part}`, text: `${ref.part}: no reference value (${ref.label.replace(/^not measured: /, '')})` })
      continue
    }
    const diffs = []
    const same = []
    if (ref.check === 'type') {
      for (const [field, read, label = field] of TYPE_FIELDS) {
        if (ref.expected[field] == null) continue
        const here = read(t.font)
        const want = ref.expected[field]
        if (Number.isFinite(here) && Math.abs(here - want) <= 0.05) same.push(`${label} ${num(want)}`)
        else diffs.push(`${label} ${Number.isFinite(here) ? num(here) : 'unset'}, reference ${num(want)}${Number.isFinite(here) ? ` (${signed(here - want)})` : ''}`)
      }
      for (const feature of ref.expected.features ?? []) if (!String(t.font.features ?? '').includes(feature) && feature !== 'calt') diffs.push(`feature ${feature} missing`)
      if (ref.expected.numeric && !String(t.font.numeric ?? '').includes(ref.expected.numeric)) diffs.push(`${ref.expected.numeric} missing`)
    } else if (ref.check === 'height' || ref.check === 'width') {
      const here = t.box[ref.check]
      const within = ref.check === 'height' ? 0.5 : 1
      if (Math.abs(here - ref.expected) <= within) same.push(`${ref.check} ${num(ref.expected)}`)
      else diffs.push(`${ref.check} ${num(here)}, reference ${num(ref.expected)} (${signed(here - ref.expected)})`)
    } else continue
    rows.push({ key: `reference ${ref.part} ${ref.check}`, text: `${ref.part} (${ref.label}): ${diffs.length ? `${diffs.join('; ')}${same.length ? `; same ${same.join(', ')}` : ''}` : `same ${same.join(', ')}`}` })
  }
  const index = tokenIndex(t.tokens, t.rootSize)
  const reference = look.referenceColours ?? {}
  const seen = new Set()
  for (const [what, c] of [['text', t.text || t.field ? paintOf(t.colour) : null], ['background', backdropOf(t, t.theme).colour]]) {
    if (!c) continue
    for (const name of colourNames(index, c).names) {
      if (!reference[name] || seen.has(name)) continue
      seen.add(name)
      const want = parseColour(reference[name])
      const off = distance(want, c)
      rows.push({ key: `reference colour ${name}`, text: `${what} ${name} ${hex(c)}, reference ${hex(want)}${off <= 3 ? ', same' : ` (${off} off per channel)`}` })
    }
  }
  return rows
}

function childCells(index, item, previous, axis) {
  const g = previous ? gapBetween(previous.box, item.box) : null
  const flags = [
    item.clipped?.some(c => c.kind === 'cut') && 'cut',
    item.clipped?.some(c => c.kind === 'overflows') && 'overflows',
    item.covered && 'covered',
    item.offscreen && 'off screen',
    item.text?.lines > 1 && `${item.text.lines} lines`,
    item.focus && 'focused',
  ].filter(Boolean)
  return {
    at: `${num(item.box.x)},${num(item.box.y)}`,
    size: `${num(item.box.width)}×${num(item.box.height)}`,
    gap: !g ? '' : g.axis === axis ? lengthText(index, g.gap, 'space') : g.axis === 'overlap' ? 'overlaps' : `${g.axis} ${num(g.gap)}`,
    font: item.text ? `${num(item.font.size)}/${item.font.weight}` : '',
    text: item.text ? colourText(index, paintOf(item.colour)).replace(/^#\w+ (--)/, '$1') : '',
    background: (() => {
      const c = paintOf(item.background)
      return !c || c.a === 0 ? '' : colourText(index, c).replace(/^#\w+ (--)/, '$1')
    })(),
    radius: item.radius?.[0] ? lengthText(index, item.radius[0], 'radius') : '',
    flags: flags.join(' '),
  }
}

function rhythm(index, lines, cells, axis) {
  const rows = []
  const items = lines.flat()
  const numbers = cells.map(c => c.gap).filter(g => g && !g.startsWith('line') && !g.startsWith('x ') && !g.startsWith('y ') && g !== 'overlaps').map(g => parseFloat(g)).filter(Number.isFinite)
  if (lines.length > 1) rows.push({ key: 'rhythm lines', text: `wraps to ${lines.length} lines of ${lines.map(l => l.length).join(', ')}` })
  if (numbers.length) {
    const counts = new Map()
    for (const n of numbers) counts.set(n, (counts.get(n) ?? 0) + 1)
    const usual = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
    const odd = cells.map((c, i) => ({ n: parseFloat(c.gap), i })).filter(x => Number.isFinite(x.n) && Math.abs(x.n - usual) > SAME)
    rows.push({ key: 'rhythm gaps', text: `gaps ${numbers.map(num).join(', ')}${odd.length ? `: uneven, ${odd.map(x => `${x.i} to ${x.i + 1} is ${num(x.n)}`).join('; ')} where most are ${num(usual)}` : numbers.length > 1 ? ', even' : ''}` })
  }
  const cross = axis === 'x' ? ['top', 'centre y', 'baseline'] : ['left', 'text left']
  for (const metric of cross) {
    const spreads = (axis === 'x' ? lines : [items]).map(line => line.map(i => METRICS[metric](i)).filter(v => v != null)).filter(v => v.length > 1).map(v => Math.max(...v) - Math.min(...v))
    if (!spreads.length) continue
    const spread = Math.max(...spreads)
    rows.push({ key: `rhythm ${metric}`, text: `${metric} ${spread <= SAME ? `shared by all${lines.length > 1 && axis === 'x' ? ' on each line' : ''}` : `spreads ${num(spread)}px${lines.length > 1 && axis === 'x' ? ' on one line' : ''}`}` })
  }
  const size = axis === 'x' ? 'height' : 'width'
  const counts = new Map()
  for (const i of items) counts.set(num(i.box[size]), (counts.get(num(i.box[size])) ?? 0) + 1)
  rows.push({ key: `rhythm ${size}`, text: `${size}s ${[...counts.entries()].map(([v, n]) => (n > 1 ? `${v} ×${n}` : v)).join(', ')}` })
  return rows
}

export function summarize(look) {
  const t = look.target
  const index = tokenIndex(t.tokens, t.rootSize)
  const rows = []
  const add = (key, text) => rows.push({ key, text })
  add('view', `${t.viewport.width}×${t.viewport.height} ${t.theme}`)
  add('box', `${num(t.box.width)}×${num(t.box.height)} at ${num(t.box.x)},${num(t.box.y)}${t.classes.length ? ` (.${t.classes.join('.')})` : ''}`)
  if (t.container) {
    const e = edgesOf(t.box, t.container)
    const c = t.container
    const centred = [Math.abs(e.left - e.right) <= SAME && 'horizontally', Math.abs(e.top - e.bottom) <= SAME && 'vertically'].filter(Boolean)
    add('container', `${c.tag} ${num(c.box.width)}×${num(c.box.height)}, ${c.display}${c.display.includes('flex') ? ` ${c.direction}` : ''}, padding ${sides(c.padding, index, 'space')}${c.gap.some(Boolean) ? `, gap ${lengthText(index, c.gap[1] || c.gap[0], 'space', { raw: true })}` : ''}`)
    add('edges', `left ${lengthText(index, e.left, 'space')}, top ${lengthText(index, e.top, 'space')}, right ${lengthText(index, e.right, 'space')}, bottom ${lengthText(index, e.bottom, 'space')}; ${centred.length ? `centred ${centred.join(' and ')}` : 'not centred'}`)
  }
  const neighbours = look.neighbours ?? []
  if (neighbours.length) {
    const before = neighbours.filter(n => n.side === 'before').at(-1)
    const after = neighbours.find(n => n.side === 'after')
    const gapText = n => {
      const g = gapBetween(n.box, t.box)
      return g.axis === 'overlap' ? `${who(n)} overlaps it` : `${who(n)} ${lengthText(index, g.gap, 'space')}${g.axis === 'y' ? ' vertically' : ''}`
    }
    add('gaps', [before && `before ${gapText(before)}`, after && `after ${gapText(after)}`].filter(Boolean).join('; '))
    add('align', alignment(t, neighbours).join('; '))
  }
  add('font', t.text || t.field ? fontText(index, t.font) : 'no text')
  if (t.text || t.field) add('colour', colourRow(index, t, t.theme))
  add('surface', surfaceText(index, t))
  add('radius', t.radius.every(r => r === t.radius[0]) ? lengthText(index, t.radius[0], 'radius', { raw: true }) : t.radius.map(r => lengthText(index, r, 'radius', { raw: true })).join(', '))
  add('padding', sides(t.padding, index, 'space'))
  add('text', textText(t))
  add('covered', coverText(t))
  add('focus', focusText(index, t))
  for (const row of referenceRows(look)) add(row.key, row.text)
  const kids = look.children ?? []
  if (kids.length < 2) return { title: `look ${who(look)}`, rows, children: null }
  const axis = axisOf(kids)
  const lines = axis === 'x' ? linesOf(kids) : [[...kids].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)]
  const counts = new Map()
  const cells = lines.flatMap((line, l) => line.map((item, at) => {
    const base = who(item)
    counts.set(base, (counts.get(base) ?? 0) + 1)
    const cell = childCells(index, item, line[at - 1], axis)
    return { key: counts.get(base) > 1 ? `${base} #${counts.get(base)}` : base, ...cell, gap: at === 0 && l > 0 ? `line ${l + 1}` : cell.gap }
  }))
  return { title: `look ${who(look)}`, rows, children: { axis, cells, rhythm: rhythm(index, lines, cells, axis), more: look.moreChildren ?? 0 } }
}

const LABEL = 10
const COLUMNS = [['key', 'control'], ['at', 'at'], ['size', 'w×h'], ['gap', 'gap'], ['font', 'font'], ['text', 'text'], ['background', 'background'], ['radius', 'radius'], ['flags', '']]

const labelOf = key => (key.startsWith('reference') ? 'reference' : key.startsWith('rhythm') ? 'rhythm' : key)

export function describeLook(look) {
  const s = summarize(look)
  const lines = [s.title]
  let last = ''
  for (const row of s.rows) {
    const label = labelOf(row.key)
    lines.push(`${(label === last ? '' : label).padEnd(LABEL)}${row.text}`)
    last = label
  }
  if (look.picture) lines.push(`${'picture'.padEnd(LABEL)}${look.picture.file}, 1x ${look.picture.width}×${look.picture.height}, about ${readCost(look.picture)} tokens to read; open it only when you must see it`)
  if (s.children) {
    const n = s.children.cells.length
    lines.push(`${'children'.padEnd(LABEL)}${n}${s.children.more ? ` of ${n + s.children.more}` : ''}, ${s.children.axis === 'x' ? 'left to right' : 'top to bottom'}`)
    const widths = COLUMNS.map(([k, h]) => Math.max(h.length, ...s.children.cells.map(c => String(c[k]).length)))
    const row = values => `  ${values.map((v, i) => String(v).padEnd(widths[i])).join('  ')}`.trimEnd()
    lines.push(row(COLUMNS.map(([, h]) => h)))
    for (const c of s.children.cells) lines.push(row(COLUMNS.map(([k]) => c[k])))
    last = ''
    for (const r of s.children.rhythm) {
      lines.push(`${('rhythm' === last ? '' : 'rhythm').padEnd(LABEL)}${r.text}`)
      last = 'rhythm'
    }
  }
  return lines.join('\n')
}

const flatten = look => {
  const s = summarize(look)
  const map = new Map(s.rows.map(r => [r.key, r.text]))
  for (const c of s.children?.cells ?? []) for (const [k] of COLUMNS.slice(1)) map.set(`${c.key} ${k}`, c[k])
  for (const r of s.children?.rhythm ?? []) map.set(r.key, r.text)
  return map
}

export function compareLooks(a, b, { labels = ['before', 'after'] } = {}) {
  const left = flatten(a)
  const right = flatten(b)
  const keys = [...new Set([...left.keys(), ...right.keys()])]
  const differ = keys.filter(k => left.get(k) !== right.get(k))
  const head = `compare ${who(a)}${who(a) === who(b) ? '' : ` with ${who(b)}`}: A ${labels[0]}, B ${labels[1]}`
  if (!differ.length) return { same: true, text: `${head}\nno difference in ${keys.length} facts` }
  const lines = [head]
  for (const k of differ) {
    const label = labelOf(k)
    lines.push(`${label}${label === k ? '' : ` ${k.replace(/^(reference|rhythm) ?/, '')}`}`)
    lines.push(`  A ${left.get(k) ?? '(none)'}`)
    lines.push(`  B ${right.get(k) ?? '(none)'}`)
  }
  lines.push(`${keys.length - differ.length} other facts the same`)
  return { same: false, text: lines.join('\n') }
}
