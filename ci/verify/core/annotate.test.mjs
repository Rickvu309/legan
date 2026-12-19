import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { candidates, layout, touches, notesOf, noteProblem, NOTE_MAX, segmentHits, STYLE, svgOf, wrap } from './annotate.mjs'
import { contrast, parseColour } from './colour.mjs'

const widthOf = text => text.length * 7
const viewport = { width: 1440, height: 900 }
const box = (x, y, width = 80, height = 28) => ({ x, y, width, height })
const target = (role, name) => ({ role, name })
const mark = (b, note = 'Says the computer is connected') => ({ kind: 'mark', box: b, target: target('button', 'Done'), note })
const meets = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)
const inside = (r, outer) => r.x >= outer.x && r.y >= outer.y && r.x + r.width <= outer.x + outer.width && r.y + r.height <= outer.y + outer.height

test('a label goes right, then left, then below, then above, then to the nearest free spot, as its neighbours fill each side', () => {
  const control = box(600, 400)
  const right = box(694, 400)
  const left = box(506, 400)
  const below = box(600, 442)
  const above = box(600, 358)
  const sides = [[], [right], [right, left], [right, left, below], [right, left, below, above]].map(obstacles => {
    const plan = layout({ viewport, obstacles: [control, ...obstacles], items: [mark(control)], widthOf })
    for (const o of obstacles) assert.ok(!meets(plan.labels[0], o), 'the label covers a neighbour while a free spot exists')
    return [plan.placed[0].side, plan.placed[0].tier]
  })
  assert.deepEqual(sides, [['right', 'free'], ['left', 'free'], ['below', 'free'], ['above', 'free'], ['nearest', 'free']])
})

test('placement prefers empty space, then the part a crop grew by, then covering content, and covers another annotation only when nothing else fits', () => {
  const control = box(600, 400)
  const crop = { x: 576, y: 376, width: 128, height: 76 }
  const near = [box(694, 400), box(506, 400), box(600, 442), box(600, 358)]
  const freeOnPage = layout({ viewport, crop, obstacles: near, items: [mark(control)], widthOf })
  assert.equal(freeOnPage.placed[0].tier, 'free')
  const pageFull = Array.from({ length: 30 }, (_, row) => Array.from({ length: 48 }, (_, col) => box(col * 30, row * 30, 26, 26))).flat()
  const busyOutside = pageFull.filter(o => !meets(o, crop))
  const grown = layout({ viewport, crop, obstacles: busyOutside, items: [mark(control)], widthOf })
  assert.equal(grown.placed[0].tier, 'grown')
  assert.ok(!meets(grown.labels[0], crop), 'a grown-crop label sits outside the original crop')
  const covered = layout({ viewport, obstacles: pageFull, items: [mark(control)], widthOf })
  assert.equal(covered.placed[0].tier, 'covers content')
  const marks = Array.from({ length: 6 }, (_, row) => Array.from({ length: 10 }, (_, col) => mark(box(col * 144, row * 150, 140, 146), `Note ${row} ${col}`))).flat()
  const crowded = layout({ viewport, obstacles: [], items: marks, widthOf })
  assert.ok(crowded.placed.some(p => p.tier === 'covers an annotation'))
  for (const l of crowded.labels) assert.ok(inside(l, { x: 0, y: 0, ...viewport }))
})

test('rule 1: a label never covers its control, another marked control, another label or a pointer while room exists', () => {
  const items = [
    mark(box(400, 300, 60, 28), 'Filter keeps its place'),
    mark(box(464, 300, 60, 28), 'Display moved here'),
    mark(box(528, 300, 60, 28), 'New icon'),
    mark(box(592, 300, 60, 28), 'Same gap as the others'),
    { kind: 'point', box: box(700, 300, 60, 28), target: target('button', 'Save'), note: 'Click here' },
  ]
  const plan = layout({ viewport, obstacles: [], items, widthOf })
  assert.equal(plan.labels.length, 5)
  const pointer = { x: 730, y: 322, width: 17, height: 26 }
  for (const [i, label] of plan.labels.entries()) {
    for (const item of items) assert.ok(!meets(label, item.box), `label ${i + 1} covers a marked control`)
    for (const [j, other] of plan.labels.entries()) if (i !== j) assert.ok(!meets(label, other), `label ${i + 1} covers label ${j + 1}`)
    assert.ok(!meets(label, pointer), `label ${i + 1} covers the pointer`)
  }
  assert.ok(plan.placed.every(p => p.tier === 'free'))
})

test('four marks on a tight toolbar keep their rings apart and stack their labels so no leader crosses another label', () => {
  const buttons = [box(150, 8, 32, 32), box(186, 8, 32, 32), box(222, 8, 32, 32), box(258, 8, 32, 32)]
  const crop = { x: 126, y: 0, width: 188, height: 64 }
  const notes = ['Hides rows you have read', 'Filters by type, team or project', 'Grouping and order', 'Starts a chat or an issue']
  const plan = layout({ viewport, crop, obstacles: [...buttons, box(40, 14, 50, 20)], items: buttons.map((b, i) => mark(b, notes[i])), widthOf })
  assert.ok(plan.placed.every(p => p.tier === 'free' || p.tier === 'grown'), JSON.stringify(plan.placed))
  for (const [i, a] of plan.rings.entries()) for (const b of plan.rings.slice(i + 1)) assert.ok(!meets(a, b), 'two rings overlap')
  for (const [i, a] of plan.arrows.entries()) for (const [j, l] of plan.labels.entries()) if (i !== j) assert.ok(!segmentHits(a.from, a.to, l), `leader ${i + 1} crosses label ${j + 1}`)
})

test('rule 2: labels and arrows stay inside the picture, a control at the right edge gets its label on the left and one at the bottom above it', () => {
  const edge = layout({ viewport, obstacles: [box(606, 862, 80, 28), box(794, 862, 80, 28)], items: [mark(box(1350, 400, 80, 28)), mark(box(700, 862, 80, 28), 'At the bottom edge')], widthOf })
  assert.equal(edge.placed[0].side, 'left')
  assert.equal(edge.placed[1].side, 'above')
  for (const r of edge.drawn) assert.ok(r.x >= 0 - 8 && r.y >= -8 && r.x + r.width <= viewport.width + 8 && r.y + r.height <= viewport.height + 8)
  for (const l of edge.labels) assert.ok(inside(l, { x: 0, y: 0, ...viewport }))
  const crop = { x: 1326, y: 376, width: 114, height: 76 }
  const cropped = layout({ viewport, crop, obstacles: [], items: [mark(box(1350, 400, 80, 28))], widthOf })
  assert.ok(inside(crop, cropped.clip), 'the crop only grows')
  assert.ok(inside(cropped.clip, { x: 0, y: 0, ...viewport }), 'within the viewport')
  for (const l of cropped.labels) assert.ok(inside(l, cropped.clip))
  for (const a of cropped.arrows) for (const p of [a.from, a.to]) assert.ok(p.x >= cropped.clip.x && p.x <= cropped.clip.x + cropped.clip.width && p.y >= cropped.clip.y && p.y <= cropped.clip.y + cropped.clip.height)
  assert.equal(layout({ viewport, obstacles: [], items: [mark(box(10, 10))], widthOf }).clip, null)
})

test('rule 3: a long note wraps to a few short lines, and a note over 90 characters is refused with a reason', () => {
  const note = 'Done closes the dialog once the computer says it is ready, and the list shows it as online'
  assert.equal(note.length, NOTE_MAX)
  const lines = wrap(note, widthOf)
  assert.ok(lines.length >= 2 && lines.length <= 4, lines.join(' | '))
  assert.ok(lines.every(l => widthOf(l) <= STYLE.label.text))
  assert.equal(lines.join(' '), note)
  assert.equal(noteProblem(note), null)
  assert.match(noteProblem(`${note}!`), /91 characters; shorten it to 90 or fewer/)
  assert.match(noteProblem(' '), /has no note/)
})

test('rule 4: label text passes WCAG AA, and every stroke and label carries a contrasting edge for light, dark and busy screens', () => {
  const [accent, edge, ink] = [STYLE.accent, STYLE.edge, STYLE.ink].map(parseColour)
  assert.ok(contrast(ink, accent) >= 4.5, `label text ${contrast(ink, accent)}`)
  assert.ok(contrast(accent, ink) >= 4.5, `badge number ${contrast(accent, ink)}`)
  for (const page of ['#ffffff', '#000000', '#0f0f10', '#f4f4f5'].map(parseColour)) assert.ok(contrast(accent, page) >= 3 || contrast(edge, page) >= 3)
  assert.ok(contrast(accent, parseColour('#ffffff')) >= 3 && contrast(accent, parseColour('#000000')) >= 3, 'the accent alone reads on white and on black')
  const plan = layout({ viewport, obstacles: [], items: [mark(box(400, 300)), { kind: 'arrow', box: box(100, 100), toBox: box(400, 600), target: target('button', 'A'), to: target('dialog', 'B'), note: 'Opens this' }], widthOf })
  const svg = svgOf(plan, viewport)
  const ringEdges = svg.match(new RegExp(`<rect [^>]*stroke="${STYLE.edge}" stroke-width="5.5"`, 'g')) ?? []
  assert.equal(ringEdges.length, plan.rings.length, 'each ring has a white edge under it')
  assert.equal((svg.match(new RegExp(`<path [^>]*stroke="${STYLE.edge}"`, 'g')) ?? []).length, plan.arrows.length, 'each arrow has a white edge under it')
  assert.equal((svg.match(new RegExp(`<rect [^>]*fill="${STYLE.accent}" stroke="${STYLE.edge}"`, 'g')) ?? []).length, plan.labels.length, 'each label has a white edge')
})

test('rule 5: numbers in the picture match the numbered lines of the notes file, and every annotation gets a line', () => {
  const items = [
    mark(box(100, 100), 'Says connected'),
    { kind: 'point', box: box(300, 100), target: target('button', '~Save'), note: null },
    { kind: 'arrow', box: box(500, 100), toBox: box(500, 400), target: target('button', 'Move to team'), to: target('dialog', 'Move to team'), note: 'Opens this' },
    { kind: 'point', box: box(700, 100), target: target('link', 'Docs'), note: 'Look here' },
    { kind: 'arrow', box: box(900, 100), toBox: box(900, 400), target: target('button', 'A'), to: target('menu', 'B'), note: null },
  ]
  assert.equal(notesOf(items), [
    '1. Says connected (ring on button Done)',
    '- Pointer on button Save',
    '2. Opens this (arrow from button Move to team to dialog Move to team)',
    '3. Look here (pointer on link Docs)',
    '- Arrow from button A to menu B',
  ].join('\n') + '\n')
  const plan = layout({ viewport, obstacles: [], items, widthOf })
  assert.deepEqual(plan.labels.map(l => l.number), [1, 2, 3])
  const svg = svgOf(plan, viewport)
  assert.deepEqual([...svg.matchAll(/font-weight="700"[^>]*>(\d+)</g)].map(m => Number(m[1])), [1, 2, 3])
})

test('rule 6: the overlay is fixed, ignores the pointer, is hidden from assistive tech and cannot take focus', () => {
  const svg = svgOf(layout({ viewport, obstacles: [], items: [mark(box(10, 10))], widthOf }), viewport)
  assert.match(svg, /^<svg [^>]*data-verify-annotation=""/)
  assert.match(svg, /aria-hidden="true" focusable="false"/)
  assert.match(svg, /style="position:fixed;left:0;top:0;width:1440px;height:900px;pointer-events:none;z-index:2147483647/)
  assert.doesNotMatch(svg, /tabindex|<foreignObject|<a /)
})

test('rule 7: one visual language: one accent, one label style, one arrowhead, and no option to change them', () => {
  const items = [mark(box(100, 100)), { kind: 'point', box: box(300, 300), target: target('button', 'Save'), note: 'Here' }, { kind: 'arrow', box: box(600, 100), toBox: box(900, 500), target: target('button', 'A'), to: target('dialog', 'B'), note: 'Opens' }]
  const svg = svgOf(layout({ viewport, obstacles: [], items, widthOf }), viewport)
  const colours = new Set(svg.match(/#[0-9a-f]{6}\b/gi).map(c => c.toLowerCase()))
  assert.deepEqual([...colours].sort(), [STYLE.accent, STYLE.edge, STYLE.shadow].sort())
  assert.equal(new Set([...svg.matchAll(/<rect [^>]*rx="(\d+)" fill="#dc2626"/g)].map(m => m[1])).size, 1)
  assert.equal(svgOf.length, 2, 'svgOf takes a plan and a viewport, no style')
  const source = readFileSync(join(import.meta.dirname, 'annotate.mjs'), 'utf8')
  assert.equal(new Set(source.match(/#[0-9a-f]{6}\b/gi)).size, 3, 'three colours in the module: accent, white and shadow')
})

test('an arrow between two controls never runs across either control, and its note sits on the line', () => {
  const a = box(200, 200, 120, 32)
  const b = box(700, 500, 200, 120)
  const plan = layout({ viewport, obstacles: [a, b, box(450, 380, 60, 20)], items: [{ kind: 'arrow', box: a, toBox: b, target: target('button', 'A'), to: target('dialog', 'B'), note: 'Opens this dialog' }], widthOf })
  const [arrow] = plan.arrows
  const points = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24
    const u = 1 - t
    return { x: u * u * arrow.from.x + 2 * u * t * arrow.control.x + t * t * arrow.to.x, y: u * u * arrow.from.y + 2 * u * t * arrow.control.y + t * t * arrow.to.y }
  })
  for (const r of [a, b]) assert.ok(!points.slice(1).some((p, i) => segmentHits(points[i], p, r)), 'the arrow crosses one of its own controls')
  assert.ok(!points.slice(1).some((p, i) => segmentHits(points[i], p, box(450, 380, 60, 20))), 'the arrow bends around a control in its way')
  const label = plan.labels[0]
  assert.ok(points.slice(1).some((p, i) => segmentHits(points[i], p, label)), 'the line runs through the note')
  assert.ok(!meets(label, a) && !meets(label, b))
})

test('an arrow whose straight path would cross a paragraph above its start bends around it as an elbow', () => {
  const start = box(575, 460, 74, 30)
  const end = box(24, 16, 30, 30)
  const paragraph = box(450, 420, 300, 20)
  const plan = layout({ viewport, obstacles: [start, end, paragraph], items: [{ kind: 'arrow', box: start, toBox: end, target: target('button', 'New chat'), to: target('button', 'Create new'), note: null }], widthOf })
  const [arrow] = plan.arrows
  const points = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24
    const u = 1 - t
    return { x: u * u * arrow.from.x + 2 * u * t * arrow.control.x + t * t * arrow.to.x, y: u * u * arrow.from.y + 2 * u * t * arrow.control.y + t * t * arrow.to.y }
  })
  assert.ok(!points.slice(1).some((p, i) => segmentHits(points[i], p, paragraph)), JSON.stringify(arrow))
})

test('a mark label is joined to its ring by one arrow that stops at the ring, and the arrow avoids the neighbours', () => {
  const control = box(600, 400)
  const plan = layout({ viewport, obstacles: [control, box(694, 400)], items: [mark(control)], widthOf })
  assert.equal(plan.arrows.length, 1)
  const ring = plan.rings[0]
  const { to } = plan.arrows[0]
  assert.ok(to.x <= ring.x + 0.5 || to.x >= ring.x + ring.width - 0.5 || to.y <= ring.y + 0.5 || to.y >= ring.y + ring.height - 0.5, 'the arrow stops at the ring edge')
  assert.ok(!segmentHits(plan.arrows[0].from, plan.arrows[0].to, box(694, 400)))
})

test('candidates start with the four sides and stay inside the bounds', () => {
  const bounds = { x: 6, y: 6, width: 1428, height: 888 }
  const list = candidates(box(1400, 870, 30, 20), { width: 120, height: 26 }, 18, bounds)
  assert.deepEqual([...new Set(list.slice(0, 8).map(c => c.side))].slice(0, 2), ['right', 'left'])
  for (const c of list) assert.ok(inside(c.box, bounds))
})

const curvePoint = ({ from, control, to }, t) => ({ x: (1 - t) ** 2 * from.x + 2 * (1 - t) * t * control.x + t * t * to.x, y: (1 - t) ** 2 * from.y + 2 * (1 - t) * t * control.y + t * t * to.y })

test('an arrow note sits centred on the curve, and slides along the line when the middle would cover a control', () => {
  const a = box(100, 100, 80, 28)
  const b = box(700, 500, 80, 28)
  const item = { kind: 'arrow', box: a, toBox: b, target: target('button', 'A'), to: target('dialog', 'B'), note: 'Opens this dialog' }
  const free = layout({ viewport, obstacles: [a, b], items: [item], widthOf })
  const middle = curvePoint(free.arrows[0], 0.5)
  const label = free.labels[0]
  assert.equal(free.placed[0].side, 'on the line')
  assert.ok(Math.abs(label.x + label.width / 2 - middle.x) < 1 && Math.abs(label.y + label.height / 2 - middle.y) < 1, 'centred on the midpoint')
  const blocker = { x: middle.x - 30, y: middle.y - 10, width: 60, height: 20 }
  const slid = layout({ viewport, obstacles: [a, b], items: [item, mark(blocker, 'In the way')], widthOf })
  const note = slid.labels.find(l => l.kind === 'arrow')
  assert.equal(slid.placed.find(p => p.kind === 'arrow').side, 'on the line')
  assert.ok(!meets(note, blocker) && !meets(note, a) && !meets(note, b), 'it covers no control')
  const route = slid.arrows.find(x => x.tail)
  const line = Array.from({ length: 49 }, (_, i) => curvePoint(route, i / 48))
  assert.ok(line.slice(1).some((p, i) => segmentHits(line[i], p, note)), 'the line still runs through it')
})

test('a pointer note either touches the pointer or gets a leader that ends at the pointer tip', () => {
  const filter = box(400, 20, 32, 32)
  const display = box(436, 20, 32, 32)
  const items = [mark(display, 'Grouping and order'), { kind: 'point', box: filter, target: target('button', 'Filter'), note: 'Filters by type, team or project' }]
  const tip = { x: 416, y: 46 }
  const check = plan => {
    const label = plan.labels.find(l => l.kind === 'point')
    const pointer = { x: tip.x, y: tip.y, width: 16.25, height: 25.75 }
    if (touches(label, pointer)) return 'touches'
    const leader = plan.arrows.find(x => !x.tail && Math.hypot(x.to.x - tip.x, x.to.y - tip.y) < 3)
    assert.ok(leader, `label ${JSON.stringify(label)} neither touches the pointer nor has a leader to its tip`)
    return 'leader'
  }
  assert.equal(check(layout({ viewport, obstacles: [filter, display], items: items.slice(1), widthOf })), 'touches')
  check(layout({ viewport, obstacles: [filter, display], items, widthOf }))
  const walls = [box(380, 74, 120, 60), box(300, 40, 96, 80), box(440, 56, 200, 80), box(330, 120, 260, 120)]
  assert.equal(check(layout({ viewport, obstacles: [filter, display, ...walls], items, widthOf })), 'leader')
  assert.equal(touches({ x: 200, y: 80, width: 240, height: 26 }, { x: 416, y: 46, width: 16.25, height: 25.75 }), false, 'a label whose end only grazes the pointer does not count as touching')
  assert.equal(touches({ x: 340, y: 78, width: 160, height: 26 }, { x: 416, y: 46, width: 16.25, height: 25.75 }), true)
})

test('when every spot near a control covers something, a label sends a leader across text rather than cover a control', () => {
  const icons = Array.from({ length: 11 }, (_, row) => Array.from({ length: 36 }, (_, col) => box(8 + col * 22, 8 + row * 22, 6, 6))).flat().filter(i => !(i.x > 300 && i.x < 340 && i.y > 110 && i.y < 140))
  const text = box(0, 262, 800, 14)
  const dots = box(322, 124, 10, 6)
  const plan = layout({ viewport: { width: 800, height: 400 }, obstacles: [dots, text, ...icons], items: [mark(dots, 'Changed, 10 by 6 px')], widthOf })
  const label = plan.labels[0]
  assert.ok([text, ...icons].every(o => !meets(label, o)), `the label covers a control: ${JSON.stringify(label)}`)
  assert.equal(plan.placed[0].tier, 'covers content', 'its leader crosses the text, the only cost left')
  const leader = plan.arrows.find(a => !a.tail)
  assert.ok(leader && Math.hypot(leader.to.x - leader.from.x, leader.to.y - leader.from.y) < 220, 'and it takes a near spot past the text')
})
