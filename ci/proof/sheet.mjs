export const SHEET = { width: 850, gap: 14, pad: 18, margin: 30, radius: 13, reach: 30, tip: 3, room: 64, least: { width: 400, height: 160 }, tall: 980 }
export const COLORS = { canvas: '#f4f4f2', card: '#ffffff', line: '#e4e4e7', ink: '#18181b', muted: '#71717a', callout: '#dc2626' }
const FONT = '"Inter Variable", Inter, system-ui, sans-serif'

const DIRECTIONS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]
const ALONG = [0.5, 0.2, 0.8]
const STRETCH = [1, 1.7]

const n = value => Math.round(value * 10) / 10
const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function relative(box, crop) {
  if (!box) return null
  const x = Math.max(box.x, crop.x)
  const y = Math.max(box.y, crop.y)
  const right = Math.min(box.x + box.width, crop.x + crop.width)
  const bottom = Math.min(box.y + box.height, crop.y + crop.height)
  if (right <= x || bottom <= y) return null
  return { x: x - crop.x, y: y - crop.y, width: right - x, height: bottom - y }
}

export const scaled = (box, scale) => box && { x: box.x * scale, y: box.y * scale, width: box.width * scale, height: box.height * scale }

function span(start, end, least, limit) {
  const size = Math.min(limit, Math.max(end - start, least))
  const from = Math.min(Math.max((start + end) / 2 - size / 2, 0), limit - size)
  return [Math.round(from), Math.round(size)]
}

export function cropOf(boxes, viewport, { room = SHEET.room, least = SHEET.least } = {}) {
  const shown = boxes.map(box => relative(box, { x: 0, y: 0, ...viewport })).filter(Boolean)
  if (!shown.length) return { x: 0, y: 0, ...viewport }
  const [x, width] = span(Math.min(...shown.map(b => b.x)) - room, Math.max(...shown.map(b => b.x + b.width)) + room, least.width, viewport.width)
  const [y, height] = span(Math.min(...shown.map(b => b.y)) - room, Math.max(...shown.map(b => b.y + b.height)) + room, least.height, viewport.height)
  return { x, y, width, height }
}

export function shapeOf(width, height, sides = 2) {
  const inner = SHEET.width - SHEET.gap * 2 - SHEET.pad * 2 - 2
  const stacked = Math.min(1, (inner - SHEET.margin * 2) / width)
  const beside = Math.min(1, ((inner - 10) / 2 - SHEET.margin * 2) / width)
  const sideBySide = sides > 1 && beside >= stacked * 0.75 && height * beside < SHEET.tall
  const scale = sideBySide ? beside : stacked
  return { sideBySide, scale, width: width * scale, height: height * scale }
}

const nearest = (box, point) => ({
  x: Math.min(Math.max(point.x, box.x), box.x + box.width),
  y: Math.min(Math.max(point.y, box.y), box.y + box.height),
})

const touches = (box, point, radius) => {
  const near = nearest(box, point)
  return Math.hypot(near.x - point.x, near.y - point.y) < radius
}

export function crossesBox(from, to, box) {
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 2))
  for (let step = 0; step <= steps; step++) {
    const x = from.x + ((to.x - from.x) * step) / steps
    const y = from.y + ((to.y - from.y) * step) / steps
    if (x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height) return true
  }
  return false
}

function spotFor(box, [dx, dy], reach) {
  const x = dx < 0 ? box.x - reach : dx > 0 ? box.x + box.width + reach : box.x + box.width / 2
  const y = dy < 0 ? box.y - reach : dy > 0 ? box.y + box.height + reach : box.y + box.height / 2
  return dx !== 0 && dy !== 0 ? { x: x - (dx * reach) / 3, y: y - (dy * reach) / 3 } : { x, y }
}

function freeSpace(box, [dx, dy], area) {
  const across = dx < 0 ? box.x : dx > 0 ? area.width - box.x - box.width : Infinity
  const down = dy < 0 ? box.y : dy > 0 ? area.height - box.y - box.height : Infinity
  return Math.min(across, down)
}

function candidates(box, reach) {
  const found = []
  for (const [step, factor] of STRETCH.entries()) {
    const away = reach * factor
    for (const [slide, t] of ALONG.entries()) {
      const x = box.x + box.width * t
      const y = box.y + box.height * t
      const options = [[[-1, 0], { x: box.x - away, y }], [[1, 0], { x: box.x + box.width + away, y }], [[0, -1], { x, y: box.y - away }], [[0, 1], { x, y: box.y + box.height + away }]]
      for (const [direction, spot] of options) found.push({ direction, spot, penalty: step * 20 + slide * 6 })
    }
    for (const direction of DIRECTIONS.filter(([dx, dy]) => dx !== 0 && dy !== 0)) found.push({ direction, spot: spotFor(box, direction, away), penalty: step * 20 })
  }
  return found
}

export function place(targets, area, { radius = SHEET.radius, reach = SHEET.reach, margin = SHEET.margin, obstacles = [], avoid = [] } = {}) {
  const placed = []
  const own = [...targets.filter(Boolean), ...avoid]
  const inside = (text, target) => {
    const x = text.x + text.width / 2
    const y = text.y + text.height / 2
    return x >= target.x && x <= target.x + target.width && y >= target.y && y <= target.y + target.height
  }
  const texts = obstacles.filter(text => !own.some(target => inside(text, target)))
  return targets.map(box => {
    if (!box) return null
    let best
    for (const { direction, spot, penalty } of candidates(box, reach + radius)) {
      if (spot.x < -margin + radius || spot.y < -margin + radius || spot.x > area.width + margin - radius || spot.y > area.height + margin - radius) continue
      const inMargin = spot.x < radius || spot.y < radius || spot.x > area.width - radius || spot.y > area.height - radius
      const covers = own.filter(other => touches(other, spot, radius + 4)).length
      const crowds = placed.filter(other => Math.hypot(other.x - spot.x, other.y - spot.y) < radius * 2 + 6).length
      const tip = nearest(box, spot)
      const onText = texts.filter(text => touches(text, spot, radius + 2)).length
      const throughText = texts.filter(text => crossesBox(spot, tip, text)).length
      const room = Math.min(freeSpace(box, direction, area), 240)
      const order = DIRECTIONS.findIndex(([dx, dy]) => dx === direction[0] && dy === direction[1])
      const score = covers * 1000 + crowds * 1000 + onText * 700 + throughText * 300 + (inMargin ? 60 : 0) - room / 8 + order + penalty
      if (!best || score < best.score) best = { x: spot.x, y: spot.y, score }
    }
    const spot = best ? { x: best.x, y: best.y } : spotFor(box, [-1, 0], reach + radius)
    placed.push(spot)
    return spot
  })
}

export function arrow(circle, box, radius = SHEET.radius) {
  const tip = nearest(box, circle)
  const dx = tip.x - circle.x
  const dy = tip.y - circle.y
  const length = Math.hypot(dx, dy) || 1
  return {
    from: { x: circle.x + (dx / length) * (radius + 2), y: circle.y + (dy / length) * (radius + 2) },
    to: { x: tip.x - (dx / length) * SHEET.tip, y: tip.y - (dy / length) * SHEET.tip },
  }
}

export function sheetPlan({ viewport, sides, callouts, obstacles = [] }) {
  const crop = cropOf(callouts.flatMap(callout => callout.boxes), viewport)
  const shape = shapeOf(crop.width, crop.height, sides.length)
  const per = sides.map((_, at) => callouts.map(callout => scaled(relative(callout.boxes[at], crop), shape.scale)))
  const targets = callouts.map((_, index) => per.map(boxes => boxes[index]).findLast(Boolean) ?? null)
  const texts = obstacles.flatMap(list => list.map(box => scaled(relative(box, crop), shape.scale)).filter(Boolean))
  const circles = place(targets, shape, { obstacles: texts, avoid: per.flat().filter(Boolean) })
  return { viewport, crop, shape, circles, arrows: per.map(boxes => circles.map((circle, index) => circle && boxes[index] ? arrow(circle, boxes[index]) : null)) }
}

const STYLE = `*{box-sizing:border-box}html,body{margin:0;background:${COLORS.canvas}}
body{width:${SHEET.width}px;font-family:${FONT};color:${COLORS.ink};-webkit-font-smoothing:antialiased}
main{padding:${SHEET.gap}px}
article{background:${COLORS.card};border:1px solid ${COLORS.line};border-radius:10px;padding:${SHEET.pad}px}
h2{margin:0 0 10px;font-size:15px;line-height:20px;font-weight:600;display:flex;gap:8px;align-items:center}
.badge{font-size:11px;font-weight:600;color:${COLORS.muted};border:1px dashed ${COLORS.muted};border-radius:999px;padding:1px 8px}
.pair{display:flex;flex-direction:column;gap:10px}.pair.beside{flex-direction:row;justify-content:space-between}
.label{font-size:11px;line-height:14px;font-weight:600;letter-spacing:.04em;color:${COLORS.muted};margin-bottom:2px}
.frame{position:relative}.shot{position:absolute;overflow:hidden;border:1px solid ${COLORS.line};border-radius:4px}
.shot img{position:absolute;display:block;max-width:none}.frame svg{position:absolute;left:0;top:0;overflow:visible}
.reason{font-size:12px;color:${COLORS.muted};margin:4px 0 0}
ol{list-style:none;margin:12px 0 0;padding:12px 0 0;border-top:1px solid ${COLORS.line};display:grid;grid-template-columns:1fr 1fr;gap:6px 20px}
li{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:18px}
.number{flex:none;width:18px;height:18px;border-radius:50%;background:${COLORS.callout};color:${COLORS.card};font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center}
.missing{color:${COLORS.muted}}`

function sideHtml(side, plan, arrows) {
  const { crop, shape, circles, viewport } = plan
  const m = SHEET.margin
  const s = shape.scale
  const outer = { width: shape.width + m * 2, height: shape.height + m * 2 }
  const at = point => `${n(point.x + m)},${n(point.y + m)}`
  const lines = arrows.map(line => line
    ? `<polyline points="${at(line.from)} ${at(line.to)}" stroke="${COLORS.card}" stroke-width="6" stroke-linecap="round" fill="none" opacity=".9"/><polyline points="${at(line.from)} ${at(line.to)}" stroke="${COLORS.callout}" stroke-width="2.5" stroke-linecap="round" fill="none" marker-end="url(#tip)"/>`
    : '').join('')
  const dots = circles.map((circle, index) => {
    if (!circle) return ''
    const [x, y] = at(circle).split(',')
    const fill = arrows[index] ? COLORS.callout : COLORS.muted
    return `<g data-callout="${index + 1}"><circle cx="${x}" cy="${y}" r="${SHEET.radius}" fill="${fill}" stroke="${COLORS.card}" stroke-width="2.5"/><text x="${x}" y="${y}" dy=".36em" text-anchor="middle" font-size="13" font-weight="700" font-family='${FONT}' fill="${COLORS.card}">${index + 1}</text></g>`
  }).join('')
  return `<section class="side"><div class="label">${escape(side.label)}</div>
<div class="frame" style="width:${n(outer.width)}px;height:${n(outer.height)}px">
<div class="shot" style="left:${m}px;top:${m}px;width:${n(shape.width)}px;height:${n(shape.height)}px"><img alt="" src="${side.src}" style="left:${n(-crop.x * s - 1)}px;top:${n(-crop.y * s - 1)}px;width:${n(viewport.width * s)}px;height:${n(viewport.height * s)}px"></div>
<svg width="${n(outer.width)}" height="${n(outer.height)}"><defs><marker id="tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="${COLORS.callout}"/></marker></defs>${lines}${dots}</svg></div></section>`
}

export function sheetHtml({ title, badge = null, reason = null, sides, callouts, plan }) {
  const pair = sides.map((side, at) => sideHtml(side, plan, plan.arrows[at])).join('')
  const legend = callouts.map((callout, index) => {
    const missing = sides.filter((side, at) => !callout.boxes[at] && side.missing).map(side => side.missing)
    const tail = missing.length ? ` <span class="missing">(${escape(missing.join('; '))})</span>` : ''
    return `<li><span class="number">${index + 1}</span><span>${escape(callout.note)}${tail}</span></li>`
  }).join('')
  return `<!doctype html><meta charset="utf-8"><style>${STYLE}</style><main><article><h2>${escape(title)}${badge ? `<span class="badge">${escape(badge)}</span>` : ''}</h2>
<div class="pair${plan.shape.sideBySide ? ' beside' : ''}">${pair}</div>${reason ? `<p class="reason">${escape(reason)}</p>` : ''}${legend ? `<ol>${legend}</ol>` : ''}</article></main>`
}
