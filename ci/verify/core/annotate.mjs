export const NOTE_MAX = 90

export const STYLE = {
  accent: '#dc2626',
  edge: '#ffffff',
  ink: '#ffffff',
  shadow: '#000000',
  font: '600 12px "Inter Variable", Inter, system-ui, sans-serif',
  fontFamily: '"Inter Variable", Inter, system-ui, sans-serif',
  ring: { pad: 4, radius: 6, width: 2.5, edge: 1.5 },
  line: { width: 2, edge: 1.5, head: 9, headHalf: 5, dot: 3 },
  label: { padLeft: 6, padRight: 9, padY: 5, line: 16, badge: 16, badgeGap: 6, text: 200, radius: 6, edge: 1.5 },
  gap: { mark: 22, point: 6, arrow: 10, margin: 6, crop: 12 },
}

const POINTER = [[0, 0], [0, 22.5], [5.75, 17.25], [9.5, 25.75], [13, 24.25], [9.25, 16], [16.25, 16]]

export const ATTRIBUTE = 'data-verify-annotation'

export function noteProblem(note) {
  const text = String(note ?? '').trim()
  if (!text) return 'has no note after " = "; write what the person should see, or leave out " = "'
  if (text.length > NOTE_MAX) return `has a note of ${text.length} characters; shorten it to ${NOTE_MAX} or fewer, a picture is not a paragraph`
  return null
}

const nameOf = target => `${target.role} ${String(target.name).replace(/^~/, '').trim()}`

export function numbered(items) {
  let count = 0
  return items.map(item => ({ ...item, number: item.kind === 'mark' || item.note ? ++count : null }))
}

export function notesOf(items) {
  return numbered(items).map(item => {
    const what = item.kind === 'mark' ? `ring on ${nameOf(item.target)}`
      : item.kind === 'point' ? `pointer on ${nameOf(item.target)}`
      : `arrow from ${nameOf(item.target)} to ${nameOf(item.to)}`
    if (item.number) return `${item.number}. ${item.note} (${what})`
    return `- ${what[0].toUpperCase()}${what.slice(1)}`
  }).join('\n') + '\n'
}

export function wrap(note, widthOf, max = STYLE.label.text) {
  const words = String(note).trim().split(/\s+/)
  const lines = []
  for (const word of words) {
    const last = lines.at(-1)
    if (last && widthOf(`${last} ${word}`) <= max) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  return lines
}

const rect = (x, y, width, height) => ({ x, y, width, height })
const pad = (r, n) => rect(r.x - n, r.y - n, r.width + 2 * n, r.height + 2 * n)
const centre = r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
const meets = (a, b) => overlap(a, b) > 0
const holds = (outer, inner) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5
const union = rects => {
  const x = Math.min(...rects.map(r => r.x))
  const y = Math.min(...rects.map(r => r.y))
  return rect(x, y, Math.max(...rects.map(r => r.x + r.width)) - x, Math.max(...rects.map(r => r.y + r.height)) - y)
}
const clampInto = (r, bounds) => rect(
  Math.min(Math.max(r.x, bounds.x), bounds.x + bounds.width - r.width),
  Math.min(Math.max(r.y, bounds.y), bounds.y + bounds.height - r.height),
  r.width, r.height,
)

export function segmentHits(a, b, r) {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.width - a.x], [-dy, a.y - r.y], [dy, r.y + r.height - a.y]]) {
    if (p === 0) {
      if (q < 0) return false
      continue
    }
    const t = q / p
    if (p < 0) t0 = Math.max(t0, t)
    else t1 = Math.min(t1, t)
    if (t0 > t1) return false
  }
  return t1 - t0 > 1e-6
}

const pathHits = (points, r) => points.slice(1).some((p, i) => segmentHits(points[i], p, r))

const edgeToward = (r, toward) => {
  const c = centre(r)
  const dx = toward.x - c.x
  const dy = toward.y - c.y
  if (!dx && !dy) return c
  const scale = Math.min(dx ? r.width / 2 / Math.abs(dx) : Infinity, dy ? r.height / 2 / Math.abs(dy) : Infinity)
  return { x: c.x + dx * scale, y: c.y + dy * scale }
}

const along = (from, to, by) => {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
  return { x: from.x + ((to.x - from.x) / length) * by, y: from.y + ((to.y - from.y) / length) * by }
}

const curve = (from, control, to, steps = 24) => Array.from({ length: steps + 1 }, (_, i) => {
  const t = i / steps
  const u = 1 - t
  return { x: u * u * from.x + 2 * u * t * control.x + t * t * to.x, y: u * u * from.y + 2 * u * t * control.y + t * t * to.y }
})

export function pointerShape(tip) {
  return POINTER.map(([x, y]) => ({ x: tip.x + x, y: tip.y + y }))
}

const pointerBox = tip => union(pointerShape(tip).map(p => rect(p.x, p.y, 0, 0)))

const labelSize = lines => ({
  width: STYLE.label.padLeft + STYLE.label.badge + STYLE.label.badgeGap + Math.max(...lines.map(l => l.width)) + STYLE.label.padRight,
  height: STYLE.label.padY * 2 + STYLE.label.line * lines.length,
})

export const SIDES = ['right', 'left', 'below', 'above']

export function candidates(target, size, gap, bounds, reach = 440) {
  const { width: w, height: h } = size
  const right = target.x + target.width
  const bottom = target.y + target.height
  const c = centre(target)
  const stack = Array.from({ length: 5 }, (_, k) => k * (h + 8))
  const out = [
    ['right', right + gap, c.y - h / 2], ['right', right + gap, target.y], ['right', right + gap, bottom - h],
    ['left', target.x - gap - w, c.y - h / 2], ['left', target.x - gap - w, target.y], ['left', target.x - gap - w, bottom - h],
    ...stack.flatMap(k => [['below', c.x - w / 2, bottom + gap + k], ['below', c.x - 14, bottom + gap + k], ['below', c.x + 14 - w, bottom + gap + k]]),
    ...stack.flatMap(k => [['above', c.x - w / 2, target.y - gap - h - k], ['above', c.x - 14, target.y - gap - h - k], ['above', c.x + 14 - w, target.y - gap - h - k]]),
  ].map(([side, x, y]) => ({ side, box: rect(x, y, w, h) }))
  for (const d of [12, 28, 48, 76, 110, 150, 200, 260, 340, 440].filter(d => d <= reach)) {
    for (let k = 0; k < 16; k++) {
      const angle = (k * Math.PI) / 8
      const x = c.x + Math.cos(angle) * (target.width / 2 + w / 2 + gap + d) - w / 2
      const y = c.y + Math.sin(angle) * (target.height / 2 + h / 2 + gap + d) - h / 2
      out.push({ side: 'nearest', box: rect(x, y, w, h) })
    }
  }
  const seen = new Set()
  return out.map(c => ({ ...c, box: clampInto(c.box, bounds) })).filter(c => {
    const key = `${Math.round(c.box.x)},${Math.round(c.box.y)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export const TIERS = ['free', 'grown', 'covers content', 'covers an annotation']

function choose(options, judge) {
  const rank = v => [v.tier, v.tier >= 2 ? v.cost : v.shade ?? 0, v.order]
  const before = (a, b) => {
    const [x, y] = [rank(a), rank(b)]
    const at = x.findIndex((v, i) => v !== y[i])
    return at >= 0 && x[at] < y[at]
  }
  let best = null
  options.forEach((option, order) => {
    const verdict = { ...judge(option), order, option }
    if (!best || before(verdict, best)) best = verdict
  })
  return best
}

const apart = (a, b) => Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height))

const ringOf = (box, others, viewport) => {
  const room = Math.min(Infinity, ...others.filter(o => o !== box).map(o => apart(box, o)).filter(d => d >= 0))
  const reach = STYLE.ring.width / 2 + STYLE.ring.edge
  const grow = Math.max(-3, Math.min(STYLE.ring.pad, room / 2 - reach))
  const ring = pad(box, grow)
  const x = Math.max(reach, ring.x)
  const y = Math.max(reach, ring.y)
  return rect(x, y, Math.min(viewport.width - reach, ring.x + ring.width) - x, Math.min(viewport.height - reach, ring.y + ring.height) - y)
}

const tipOf = box => ({ x: box.x + box.width / 2, y: box.y + box.height - Math.min(6, box.height / 4) })

const joinBetween = (label, target) => {
  const overlapX = [Math.max(label.x + 10, target.x + 4), Math.min(label.x + label.width - 10, target.x + target.width - 4)]
  const overlapY = [Math.max(label.y + 6, target.y + 4), Math.min(label.y + label.height - 6, target.y + target.height - 4)]
  const middle = ([a, b], centreOf) => (a <= b ? Math.min(Math.max(centreOf, a), b) : null)
  const cx = middle(overlapX, target.x + target.width / 2)
  const cy = middle(overlapY, target.y + target.height / 2)
  if (cx !== null) return label.y > target.y ? [{ x: cx, y: label.y }, { x: cx, y: target.y + target.height }] : [{ x: cx, y: label.y + label.height }, { x: cx, y: target.y }]
  if (cy !== null) return label.x > target.x ? [{ x: label.x, y: cy }, { x: target.x + target.width, y: cy }] : [{ x: label.x + label.width, y: cy }, { x: target.x, y: cy }]
  return [edgeToward(label, centre(target)), edgeToward(target, centre(label))]
}

const ON_LINE = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74]

const curveAt = ({ from, control, to }, t) => {
  const u = 1 - t
  return { x: u * u * from.x + 2 * u * t * control.x + t * t * to.x, y: u * u * from.y + 2 * u * t * control.y + t * t * to.y }
}

export function touches(label, pointer) {
  if (apart(label, pointer) > 12) return false
  const c = centre(pointer)
  const inner = (at, start, length) => at >= start + length / 4 && at <= start + (length * 3) / 4
  return inner(c.x, label.x, label.width) || inner(c.y, label.y, label.height)
}

const TIER_WEIGHT = [0, 2, 1000, 1_000_000]

export function layout({ viewport, crop = null, obstacles = [], items, widthOf }) {
  const bounds = rect(STYLE.gap.margin, STYLE.gap.margin, viewport.width - 2 * STYLE.gap.margin, viewport.height - 2 * STYLE.gap.margin)
  const marked = numbered(items)
  const controls = marked.flatMap(item => (item.kind === 'arrow' ? [item.box, item.toBox] : [item.box]))
  const content = obstacles.filter(o => o.width > 0 && o.height > 0 && !controls.some(c => holds(o, c)) && !controls.some(c => holds(pad(c, STYLE.ring.pad), o)))
  const region = crop ?? rect(0, 0, viewport.width, viewport.height)
  const near = content.filter(o => meets(o, region))
  const solid = []
  const lines = []
  const rings = []
  const pointers = []
  const arrows = []

  for (const item of marked) {
    if (item.kind === 'mark') {
      item.ring = ringOf(item.box, controls, viewport)
      rings.push(item.ring)
      solid.push(item.ring)
    }
    if (item.kind === 'point') {
      const tip = tipOf(item.box)
      item.tip = tip
      item.pointer = pointerBox(tip)
      item.control = pad(item.box, 2)
      pointers.push({ tip, number: item.number })
      solid.push(item.control, item.pointer)
    }
    if (item.kind === 'arrow') solid.push(pad(item.box, 2), pad(item.toBox, 2))
  }

  const sidesOf = r => [centre(r), { x: r.x + r.width / 2, y: r.y }, { x: r.x + r.width / 2, y: r.y + r.height }, { x: r.x, y: r.y + r.height / 2 }, { x: r.x + r.width, y: r.y + r.height / 2 }]
  for (const item of marked.filter(i => i.kind === 'arrow')) {
    const a = pad(item.box, 4)
    const b = pad(item.toBox, 6)
    const others = solid.filter(s => !meets(s, pad(item.box, 3)) && !meets(s, pad(item.toBox, 3)))
    const routes = []
    sidesOf(a).forEach((start, i) => sidesOf(b).forEach((end, j) => {
      const from = i ? start : edgeToward(a, centre(b))
      const to = j ? end : edgeToward(b, centre(a))
      const length = Math.hypot(to.x - from.x, to.y - from.y)
      const normal = { x: -(to.y - from.y) / (length || 1), y: (to.x - from.x) / (length || 1) }
      const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
      for (const share of [0.08, -0.08, 0, 0.25, -0.25, 0.5, -0.5]) {
        const bulge = Math.sign(share) * Math.min(Math.abs(share) * length, 24 + Math.abs(share) * 120)
        const control = { x: middle.x + normal.x * bulge, y: middle.y + normal.y * bulge }
        routes.push({ from, to, control, points: curve(from, control, to), detour: (i || j ? 1 : 0) + Math.abs(share) })
      }
      for (const control of [{ x: to.x, y: from.y }, { x: from.x, y: to.y }]) routes.push({ from, to, control, points: curve(from, control, to), detour: 1.5 })
    }))
    const best = choose(routes, ({ points, detour }) => {
      const inner = points.slice(2, -2)
      const ends = [pad(item.box, 2), pad(item.toBox, 2)].some(r => inner.some(p => p.x > r.x && p.x < r.x + r.width && p.y > r.y && p.y < r.y + r.height))
      const outside = points.some(p => p.x < 0 || p.y < 0 || p.x > viewport.width || p.y > viewport.height)
      const hard = others.filter(r => pathHits(points, r)).length + (ends ? 10 : 0) + (outside ? 10 : 0)
      const soft = near.filter(r => pathHits(points, r)).length
      return { tier: hard ? 3 : soft ? 2 : 0, cost: hard * 1000 + soft * 10 + detour }
    })
    const { from, to, control, points } = best.option
    arrows.push({ from, control, to, tail: true })
    lines.push(points)
    item.route = { from, control, to }
    item.points = points
  }

  const noted = marked.filter(item => item.note)
  const place = order => {
    const taken = [...solid]
    const drawnLines = [...lines]
    const out = new Map()
    let score = 0
    const pending = new Set(order)
    for (const item of order) {
      pending.delete(item)
      const shades = [...pending].flatMap(other => {
        const r = other.ring ?? other.pointer ?? pad(other.box, 2)
        return [rect(r.x, r.y + r.height, r.width, 320), rect(r.x, r.y - 320, r.width, 320), rect(r.x + r.width, r.y, 320, r.height), rect(r.x - 320, r.y, 320, r.height)]
      })
      const wrapped = wrap(item.note, widthOf).map(text => ({ text, width: widthOf(text) }))
      const size = labelSize(wrapped)
      const onLine = item.kind === 'arrow' ? ON_LINE.map(t => {
        const at = curveAt(item.route, t)
        return { side: 'on the line', box: clampInto(rect(at.x - size.width / 2, at.y - size.height / 2, size.width, size.height), bounds) }
      }) : []
      const middle = onLine.length ? centre(onLine[0].box) : null
      const target = item.kind === 'mark' ? item.ring : item.kind === 'point' ? item.pointer : rect(middle.x - 1, middle.y - 1, 2, 2)
      const own = item.kind === 'mark' ? item.ring : null
      const joinOf = box => {
        if (item.kind === 'arrow' || (item.kind === 'point' && touches(box, item.pointer))) return null
        const [from, to] = item.kind === 'point' ? [edgeToward(box, item.tip), item.tip] : joinBetween(box, target)
        if (Math.hypot(to.x - from.x, to.y - from.y) < STYLE.line.head + 6) return null
        return { from: along(from, to, 2), to: along(to, from, 2) }
      }
      const judge = ({ box }) => {
        const join = joinOf(box)
        const grown = pad(box, 3)
        const blockers = taken.filter(s => s !== own && s !== item.pointer)
        const crossers = blockers.filter(s => s !== item.control)
        const hardArea = blockers.reduce((sum, s) => sum + overlap(grown, s), 0)
          + drawnLines.filter(points => points !== item.points && pathHits(points, grown)).length * 400
          + (join ? crossers.filter(s => segmentHits(join.from, join.to, s)).length * 400 : 0)
          + (own && meets(grown, own) ? 10_000 : 0)
          + (item.pointer && meets(grown, item.pointer) ? 10_000 : 0)
        if (hardArea) return { tier: 3, cost: hardArea }
        const touched = content.filter(o => meets(pad(box, 2), o))
        const crossed = join ? near.filter(o => segmentHits(join.from, join.to, o)) : []
        const shade = shades.filter(r => meets(box, r)).length
        if (!touched.length && !crossed.length) return { tier: 0, cost: 0, shade }
        if (crop && !meets(box, crop) && !crossed.length && !touched.some(o => meets(o, crop))) return { tier: 1, cost: 0, shade }
        return { tier: 2, cost: touched.length * 1000 + touched.reduce((sum, o) => sum + overlap(pad(box, 2), o), 0) + crossed.length * 40 + (join ? Math.hypot(join.to.x - join.from.x, join.to.y - join.from.y) : 0) }
      }
      const onTheLine = onLine.length ? choose(onLine, judge) : null
      const best = onTheLine && onTheLine.tier <= 1 ? onTheLine : choose([...onLine, ...candidates(target, size, STYLE.gap[item.kind], bounds, item.kind === 'arrow' ? 48 : 440)], judge)
      const box = best.option.box
      const join = joinOf(box)
      taken.push(box)
      if (join) drawnLines.push([join.from, join.to])
      score += TIER_WEIGHT[best.tier] + (best.tier >= 2 ? best.cost : 0) + best.order + (best.shade ?? 0) * 50 + (join ? Math.hypot(join.to.x - join.from.x, join.to.y - join.from.y) / 4 : 0)
      out.set(item, { box, join, lines: wrapped.map(l => l.text), side: best.option.side, tier: TIERS[best.tier] })
    }
    return { out, score }
  }
  const orders = [noted, [...noted].sort((a, b) => a.box.x - b.box.x), [...noted].sort((a, b) => b.box.x - a.box.x), [...noted].sort((a, b) => a.box.y - b.box.y), [...noted].sort((a, b) => b.box.y - a.box.y)]
  const chosen = orders.map(place).reduce((best, next) => (next.score < best.score ? next : best))
  const labels = []
  const placed = []
  for (const item of noted) {
    const { box, join, lines: text, side, tier } = chosen.out.get(item)
    labels.push({ ...box, number: item.number, lines: text, kind: item.kind })
    placed.push({ number: item.number, kind: item.kind, side, tier })
    if (join) arrows.push({ from: join.from, control: { x: (join.from.x + join.to.x) / 2, y: (join.from.y + join.to.y) / 2 }, to: join.to, tail: false })
  }

  const drawn = [
    ...rings.map(r => pad(r, STYLE.ring.width)),
    ...pointers.map(p => pad(pointerBox(p.tip), 2)),
    ...labels.map(l => pad(l, 3)),
    ...arrows.map(a => pad(union([a.from, a.control, a.to].map(p => rect(p.x, p.y, 0, 0))), STYLE.line.headHalf + 2)),
  ]
  let clip = null
  if (crop) {
    const grown = union([crop, ...drawn.map(r => pad(r, STYLE.gap.crop))])
    const x = Math.max(0, grown.x)
    const y = Math.max(0, grown.y)
    clip = rect(x, y, Math.min(viewport.width, grown.x + grown.width) - x, Math.min(viewport.height, grown.y + grown.height) - y)
  }
  return { rings, pointers, arrows: arrows.map(({ points, ...a }) => a), labels, placed, clip, drawn }
}

const n = v => Math.round(v * 100) / 100
const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const head = arrow => {
  const { head: length, headHalf: half } = STYLE.line
  const dx = arrow.to.x - arrow.control.x
  const dy = arrow.to.y - arrow.control.y
  const d = Math.hypot(dx, dy) || 1
  const ux = dx / d
  const uy = dy / d
  const base = { x: arrow.to.x - ux * length, y: arrow.to.y - uy * length }
  return { base, points: [arrow.to, { x: base.x - uy * half, y: base.y + ux * half }, { x: base.x + uy * half, y: base.y - ux * half }] }
}

export function svgOf(plan, viewport) {
  const { accent, edge, ink, shadow, fontFamily } = STYLE
  const shade = `filter="url(#verify-annotation-shade)"`
  const parts = []
  for (const r of plan.rings) {
    const box = `x="${n(r.x)}" y="${n(r.y)}" width="${n(r.width)}" height="${n(r.height)}" rx="${STYLE.ring.radius}" fill="none"`
    parts.push(`<rect ${box} stroke="${edge}" stroke-width="${STYLE.ring.width + STYLE.ring.edge * 2}"/>`, `<rect ${box} stroke="${accent}" stroke-width="${STYLE.ring.width}"/>`)
  }
  for (const arrow of plan.arrows) {
    const { base, points } = head(arrow)
    const d = `M${n(arrow.from.x)} ${n(arrow.from.y)} Q${n(arrow.control.x)} ${n(arrow.control.y)} ${n(base.x)} ${n(base.y)}`
    const tri = points.map(p => `${n(p.x)},${n(p.y)}`).join(' ')
    parts.push(
      `<path d="${d}" fill="none" stroke="${edge}" stroke-width="${STYLE.line.width + STYLE.line.edge * 2}" stroke-linecap="round"/>`,
      `<polygon points="${tri}" fill="${edge}" stroke="${edge}" stroke-width="${STYLE.line.edge * 2}" stroke-linejoin="round"/>`,
      ...(arrow.tail ? [`<circle cx="${n(arrow.from.x)}" cy="${n(arrow.from.y)}" r="${STYLE.line.dot}" fill="${accent}" stroke="${edge}" stroke-width="${STYLE.line.edge}"/>`] : []),
      `<path d="${d}" fill="none" stroke="${accent}" stroke-width="${STYLE.line.width}" stroke-linecap="round"/>`,
      `<polygon points="${tri}" fill="${accent}" stroke="${accent}" stroke-width="1" stroke-linejoin="round"/>`,
    )
  }
  for (const p of plan.pointers) {
    const d = pointerShape(p.tip).map((q, i) => `${i ? 'L' : 'M'}${n(q.x)} ${n(q.y)}`).join(' ') + ' Z'
    parts.push(`<path d="${d}" fill="${accent}" stroke="${edge}" stroke-width="${STYLE.label.edge}" stroke-linejoin="round" ${shade}/>`)
  }
  for (const l of plan.labels) {
    const { padLeft, padY, line, badge, badgeGap, radius } = STYLE.label
    const cy = l.y + padY + line / 2
    const cx = l.x + padLeft + badge / 2
    const text = l.lines.map((t, i) => `<text x="${n(l.x + padLeft + badge + badgeGap)}" y="${n(cy + i * line)}" fill="${ink}" dominant-baseline="central">${escape(t)}</text>`).join('')
    parts.push(
      `<g ${shade}><rect x="${n(l.x)}" y="${n(l.y)}" width="${n(l.width)}" height="${n(l.height)}" rx="${radius}" fill="${accent}" stroke="${edge}" stroke-width="${STYLE.label.edge}"/></g>`,
      `<circle cx="${n(cx)}" cy="${n(cy)}" r="${badge / 2}" fill="${ink}"/>`,
      `<text x="${n(cx)}" y="${n(cy)}" fill="${accent}" text-anchor="middle" dominant-baseline="central" font-size="11" font-weight="700" style="font-variant-numeric: tabular-nums">${l.number}</text>`,
      text,
    )
  }
  const style = `position:fixed;left:0;top:0;width:${viewport.width}px;height:${viewport.height}px;pointer-events:none;z-index:2147483647;overflow:visible;margin:0;padding:0;border:0;letter-spacing:normal;word-spacing:normal;text-transform:none;font-style:normal;font-feature-settings:normal;font-kerning:normal;text-rendering:geometricPrecision`
  return `<svg xmlns="http://www.w3.org/2000/svg" ${ATTRIBUTE}="" aria-hidden="true" focusable="false" width="${viewport.width}" height="${viewport.height}" viewBox="0 0 ${viewport.width} ${viewport.height}" style="${style}" font-family="${escape(fontFamily)}" font-size="12" font-weight="600">`
    + `<defs><filter id="verify-annotation-shade" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="1" stdDeviation="1.5" flood-color="${shadow}" flood-opacity="0.35"/></filter></defs>`
    + parts.join('') + '</svg>'
}

export const SCENE = `(() => {
  const out = []
  const W = innerWidth
  const H = innerHeight
  const keep = r => r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < W && r.top < H && r.width * r.height < W * H * 0.4
  const push = r => out.push({ x: r.left, y: r.top, width: r.width, height: r.height })
  const seen = el => !el.closest('[${ATTRIBUTE}]') && (!el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node && out.length < 4000; node = walker.nextNode()) {
    if (!node.data.trim() || !node.parentElement || !seen(node.parentElement)) continue
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) if (keep(r)) push(r)
  }
  for (const el of document.querySelectorAll('button, a[href], input, textarea, select, img, svg, canvas, video, [role=button], [role=checkbox], [role=switch], [role=tab], [role=menuitem], [role=option], [role=img], [role=textbox], [contenteditable=true]')) {
    if (out.length >= 6000) break
    if (!seen(el)) continue
    const r = el.getBoundingClientRect()
    if (keep(r)) push(r)
  }
  return { viewport: { width: W, height: H }, scroll: { x: scrollX, y: scrollY }, obstacles: out }
})()`

export const measureScript = texts => `(() => { const c = document.createElement('canvas').getContext('2d'); c.font = ${JSON.stringify(STYLE.font)}; return ${JSON.stringify(texts)}.map(t => c.measureText(t).width) })()`

export const drawScript = svg => `(() => { const doc = new DOMParser().parseFromString(${JSON.stringify(svg)}, 'image/svg+xml'); document.documentElement.append(document.importNode(doc.documentElement, true)); return document.querySelectorAll('[${ATTRIBUTE}]').length })()`

export const REMOVE = `(() => { document.querySelectorAll('[${ATTRIBUTE}]').forEach(e => e.remove()); return document.querySelectorAll('[${ATTRIBUTE}]').length })()`

export const BOX = 'function () { const r = this.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } }'

export function widthsFor(notes, widths) {
  const words = [...new Set(notes.flatMap(note => String(note).trim().split(/\s+/)))]
  return { words, measured: new Map(words.map((w, i) => [w, widths[i]])), space: widths[words.length] }
}

export function widthOfFrom({ measured, space }) {
  return text => text.split(' ').reduce((sum, word, i) => sum + (measured.get(word) ?? word.length * 7) + (i ? space : 0), 0)
}
