export type Shape = 'tower' | 'laptop' | 'display' | 'mini'

export type Spot = { x: number; y: number; k: number }

export type Slab = { left: number; right: number; top: number; bottom: number }

export type Room = { width: number; height: number }

export type TableLayout = {
  small: boolean
  tight: boolean
  height: number
  hub: Spot
  computers: Spot[]
  drop: number
  label: number
  line: number
  hubDrop: number
  hubLabel: number
  slab: Slab
  tiles: Spot[]
  tileLabel: number
  tileHeight: number
  caption: number
  intro: number
}

export type ChoiceLayout = { small: boolean; height: number; spots: Spot[]; drop: number; label: number; slab: Slab | null }

export const PICTURE: Record<Shape | 'tile', { frame: number; aim: number; px: number }> = {
  tower: { frame: 5.6, aim: 1.2, px: 74 },
  laptop: { frame: 5.1, aim: 0.98, px: 47 },
  display: { frame: 5.9, aim: 1.2, px: 43 },
  mini: { frame: 3.7, aim: 0.3, px: 50 },
  tile: { frame: 2.7, aim: 0.08, px: 42 },
}

const TILT = Math.cos(35 * Math.PI / 180)
const DESIGN_WIDTH = 1188
const NARROW = 800
const NARROW_WITH_MANY = 960
const TIGHT = 960
const MOST_WIDE = 1.25
const ONE_ROW = 3
const CHOICES_IN_A_ROW = 4
const COLUMNS = 3
const DROP = 72
const UNDER = 48
const UNDER_WITH_REASON = 70
const REACH: Record<Shape, number> = { tower: 240, laptop: 136, display: 122, mini: 68 }
const WIDTH: Record<Shape, number> = { tower: 262, display: 250, mini: 206, laptop: 244 }
const AS_HUB: Record<Shape, number> = { tower: 1, laptop: 1.35, display: 1.35, mini: 1.5 }
const TILE_PITCH = 114
const TILE_ROOM = 64
const HUB_LABEL = 244
const HEAD = 108
const HEAD_WITH_NEWS = 224

const sum = (list: readonly number[]): number => list.reduce((all, one) => all + one, 0)
const scaleOf = (width: number): number => Math.min(MOST_WIDE, width / DESIGN_WIDTH)
const inColumns = (n: number, most: number): number[] => n <= most ? [n] : n === 4 && most === COLUMNS ? [2, 2] : [most, ...inColumns(n - most, most)]
const PLACES = [[], [0.5], [0.3, 0.7], [0.17, 0.5, 0.83]] as const

export function pictureBox(shape: Shape | 'tile', k: number): { size: number; left: number; top: number } {
  const { frame, aim, px } = PICTURE[shape]
  const size = frame * px * k
  return { size, left: -size / 2, top: -size * (0.5 + aim * TILT / frame) }
}

export const hubScale = (shape: Shape): number => AS_HUB[shape]

export const reachOf = (shape: Shape, k: number): number => REACH[shape] * k

type Rows = { spots: Spot[]; bottom: number }

function rowsOf(n: number, width: number, from: { left: number; top: number }, pitch: number, k: number): Rows {
  const rows = inColumns(n, COLUMNS)
  const spots = rows.flatMap((count, row) => PLACES[count as 0 | 1 | 2 | 3].map(at => ({ x: from.left + width * at, y: from.top + row * pitch, k })))
  return { spots, bottom: from.top + (rows.length - 1) * pitch }
}

export type TableAsk = { room: Room; hub: Shape; joined: number; waiting: number; tiles: number; news: boolean; reasons: boolean; action?: number }

function smallTable({ room, hub, joined, waiting, tiles, reasons, action = 0 }: TableAsk): TableLayout {
  const width = Math.min(room.width, 620)
  const left = (room.width - width) / 2
  const middle = room.width / 2
  const under = reasons ? UNDER_WITH_REASON : UNDER
  const accounts = rowsOf(tiles, width, { left, top: 84 }, 104, 0.74)
  const on = { x: middle, y: accounts.bottom + 192, k: 0.62 * AS_HUB[hub] }
  const own = rowsOf(joined, width, { left, top: on.y + 170 + (action ? action + 14 : 0) }, 172, 0.5)
  const slab = { left: left + 12, right: left + width - 12, top: on.y - 70, bottom: joined ? own.bottom + 84 : on.y + (action ? 98 + action : 82) }
  const others = rowsOf(waiting, width, { left, top: slab.bottom + 116 }, 154 + under - UNDER, 0.48)
  return {
    small: true, tight: false, hub: on, computers: [...own.spots, ...others.spots], drop: 38, label: width * 0.3 - 6, line: width * 0.33 - 4, hubDrop: 50, hubLabel: Math.min(width - 40, HUB_LABEL),
    slab, tiles: accounts.spots, tileLabel: width * 0.3 - 6, tileHeight: 100, caption: slab.bottom + 16, intro: room.width - 32,
    height: waiting ? others.bottom + 38 + under + 24 : slab.bottom + 52,
  }
}

function wideComputers({ joined, waiting, reasons }: TableAsk, k: number, hubX: number, top: number) {
  const n = joined + waiting
  if (n <= ONE_ROW) {
    const columns = [456, 284, 114]
    const spots = Array.from({ length: n }, (_, i): Spot => i < joined ? { x: columns[i]! * k, y: top, k } : { x: (columns[i]! - 28 + i * 5) * k, y: top, k: k * 0.84 })
    return { spots, pitch: 170 * k, back: top, front: top, scale: k }
  }
  const under = reasons ? UNDER_WITH_REASON : UNDER
  const near = Math.ceil(joined / 2)
  const columns = near + Math.ceil(waiting / 2)
  const pitch = Math.min(170 * k, (hubX - 144 * k - 24) / columns)
  const scale = k * 0.64
  const step = (REACH.laptop + DROP) * scale + under + 8
  const front = top + step
  const at = (i: number, first: number): Spot => ({ x: hubX - 144 * k - pitch * (first + Math.floor(i / 2) + 0.5), y: i % 2 ? top : front, k: scale })
  const spots = Array.from({ length: n }, (_, i) => i < joined ? at(i, 0) : at(i - joined, near))
  return { spots, pitch, back: top, front, scale }
}

function wideTable(ask: TableAsk): TableLayout {
  const { room, hub, joined, waiting, tiles, news, reasons, action = 0 } = ask
  const k = scaleOf(room.width)
  const tight = room.width < TIGHT
  const many = joined + waiting > ONE_ROW
  const plain = Math.min(660 * k, Math.max(562 * k, room.height - 330))
  const hubX = 654 * k
  const head = !news ? HEAD : tight ? HEAD_WITH_NEWS + 30 : HEAD_WITH_NEWS
  const lowered = Math.max(0, head + REACH.laptop * k - (352 * k + (plain - 562 * k) / 2))
  const lift = (plain - 562 * k) / 2 + lowered
  const top = many ? head + REACH.laptop * k * 0.64 : 352 * k + lift
  const { spots, pitch, back, front, scale } = wideComputers(ask, k, hubX, top)
  const hubY = many ? Math.max((back + front) / 2 + 44 * k, 252 * k) : front
  const drop = many ? DROP * scale : DROP * k
  const under = reasons ? UNDER_WITH_REASON : UNDER
  const last = Math.max(-1, ...spots.slice(0, joined).map((_, i) => many ? Math.floor(i / 2) : i))
  const held = spots.slice(0, joined)
  const slab = {
    left: last < 0 ? hubX - 144 * k : many ? hubX - 144 * k - pitch * (last + 1) - 6 * k : spots[last]!.x - 90 * k,
    right: hubX + 156 * k,
    top: Math.min(hubY - 104 * k, ...held.map(spot => spot.y - 62 * spot.k)),
    bottom: Math.max(hubY + DROP * k + Math.max(54 * k, 54) + action, ...held.map(spot => spot.y + drop + UNDER + 8)),
  }
  const x = tight ? room.width - 196 : room.width - 296 * k
  const label = pitch - 10
  const free = many ? 144 * k : spots.length ? 198 * k - label / 2 : Infinity
  const spread = Math.min(TILE_PITCH * k, Math.max(TILE_ROOM, (slab.bottom - 40 - 96 * k) / Math.max(1, tiles - 1)))
  const first = tiles <= ONE_ROW ? 128 * k + lift : Math.max(72, 242 * k + lift - spread * (tiles - 1) / 2)
  const column = Array.from({ length: tiles }, (_, i): Spot => ({ x, y: first + i * (tiles <= ONE_ROW ? TILE_PITCH * k : spread), k }))
  const caption = Math.max(slab.bottom + 20 * k, (column.at(-1)?.y ?? 0) + 42)
  const lowest = Math.max(caption + 16, ...spots.map(spot => spot.y + drop + under))
  return {
    small: false, tight, hub: { x: hubX, y: hubY, k: k * AS_HUB[hub] }, computers: spots, drop, label, line: label,
    hubDrop: DROP * k, hubLabel: Math.min(HUB_LABEL, 2 * Math.min(156 * k - 8, free - 6)),
    slab, tiles: column, tileLabel: tight ? 138 : 296 * k - 62 - 24, tileHeight: Math.min(92 * k, (tiles <= ONE_ROW ? TILE_PITCH * k : spread) - 4), caption, intro: Math.min(460, hubX - 115 * k - 48),
    height: Math.max(plain + (many ? 0 : lowered), lowest + 28),
  }
}

export function tableLayout(ask: TableAsk): TableLayout {
  const narrow = ask.joined + ask.waiting > ONE_ROW ? NARROW_WITH_MANY : NARROW
  return ask.room.width < narrow ? smallTable(ask) : wideTable(ask)
}

export function signInLayout(room: Room, hub: Shape): Pick<TableLayout, 'small' | 'height' | 'hub' | 'drop' | 'slab' | 'caption'> {
  if (smallToSignIn(room.width)) {
    const at = { x: room.width / 2, y: 186, k: 0.7 * AS_HUB[hub] }
    const half = Math.min(room.width, 620) / 2 - 12
    return { small: true, height: 330, hub: at, drop: 50, slab: { left: at.x - half, right: at.x + half, top: 112, bottom: 268 }, caption: 284 }
  }
  const wide = scaleOf(room.width)
  const k = 1.3 * wide
  const height = Math.max(560 * wide, room.height)
  const [x, y] = [room.width * 0.25, 120 + (height - 120) / 2 + 46 * k]
  const slab = { left: x - 190 * k, right: x + 190 * k, top: y - 104 * k, bottom: y + 116 * k }
  return { small: false, height, hub: { x, y, k: k * AS_HUB[hub] }, drop: DROP * k, slab, caption: slab.bottom + 20 * k }
}

const DECIDE = 192
const CHOICE_UNDER = 74

function wideChoice(room: Room, shapes: readonly Shape[], chosen: number): ChoiceLayout {
  const wide = scaleOf(room.width)
  const rows = inColumns(shapes.length, shapes.length > CHOICES_IN_A_ROW ? COLUMNS : CHOICES_IN_A_ROW)
  const k = (rows.length > 1 ? 0.72 : 1.08) * wide
  const drop = (rows.length > 1 ? DROP : 74) * k
  const starts = rows.map((_, row) => sum(rows.slice(0, row)))
  const reach = rows.map((count, row) => Math.max(...shapes.slice(starts[row]!, starts[row]! + count).map(shape => reachOf(shape, k))))
  const heads = 132
  const used = sum(reach) + rows.length * (drop + CHOICE_UNDER) + (rows.length - 1) * 28
  const height = Math.max(600 * wide, room.height, heads + used + DECIDE)
  let y = heads + (height - heads - DECIDE - used) / 2
  let label = Infinity
  const spots = rows.flatMap((count, row) => {
    const widths = shapes.slice(starts[row]!, starts[row]! + count).map(shape => WIDTH[shape] * k)
    const gap = count > 1 ? Math.min(110 * k, (room.width - 64 - sum(widths)) / (count - 1)) : 0
    let x = (room.width - sum(widths) - gap * (count - 1)) / 2
    y += reach[row]!
    const line = widths.map((width): Spot => {
      const spot = { x: x + width / 2, y, k }
      label = Math.min(label, width + Math.min(0, gap))
      x += width + gap
      return spot
    })
    y += drop + CHOICE_UNDER + 28
    return line
  })
  const at = spots[chosen]
  const half = at ? WIDTH[shapes[chosen]!] * k / 2 : 0
  return {
    small: false, height, spots, drop, label: label - 12,
    slab: at ? { left: at.x - half, right: at.x + half, top: at.y - 96 * k, bottom: at.y + drop + CHOICE_UNDER } : null,
  }
}

function smallChoice(room: Room, shapes: readonly Shape[], chosen: number): ChoiceLayout {
  const width = Math.min(room.width, 560)
  const left = (room.width - width) / 2
  const spots = shapes.map((shape, i): Spot => ({
    x: left + width * (i === shapes.length - 1 && i % 2 === 0 ? 0.5 : i % 2 ? 0.74 : 0.26), y: 162 + Math.floor(i / 2) * 238, k: shape === 'tower' ? 0.56 : 0.7,
  }))
  const at = spots[chosen]
  return {
    small: true, height: (spots.at(-1)?.y ?? 0) + 140, spots, drop: 42, label: width * 0.46,
    slab: at ? { left: at.x - width * 0.238, right: at.x + width * 0.238, top: at.y - 60, bottom: at.y + 42 + CHOICE_UNDER + 10 } : null,
  }
}

export const smallToChoose = (width: number, choices: number): boolean => width < (choices > CHOICES_IN_A_ROW ? NARROW_WITH_MANY : NARROW)

export const smallToSignIn = (width: number): boolean => width < NARROW

export const choiceLayout = (room: Room, shapes: readonly Shape[], chosen: number): ChoiceLayout =>
  smallToChoose(room.width, shapes.length) ? smallChoice(room, shapes, chosen) : wideChoice(room, shapes, chosen)

type Lines = Pick<TableLayout, 'small' | 'tight' | 'hub' | 'slab' | 'tiles' | 'computers'>

const turn = (x: number, y: number, dx: number, dy: number, sweep: 'xy' | 'yx'): string => sweep === 'xy' ? `q${x} 0 ${dx} ${dy}` : `q0 ${y} ${dx} ${dy}`

function route(points: readonly (readonly [number, number])[], rx: number, ry: number): string {
  let d = `M${points[0]![0]} ${points[0]![1]}`
  for (let i = 1; i < points.length; i++) {
    const [[px, py], [x, y], next] = [points[i - 1]!, points[i]!, points[i + 1]]
    const level = y === py
    if (!next) {
      d += level ? `H${x}` : `V${y}`
      continue
    }
    const sx = Math.sign(level ? x - px : next[0] - x)
    const sy = Math.sign(level ? next[1] - y : y - py)
    const cx = Math.min(rx, Math.abs(level ? x - px : next[0] - x) / 2) * sx
    const cy = Math.min(ry, Math.abs(level ? next[1] - y : y - py) / 2) * sy
    d += level ? `H${x - cx}${turn(cx, cy, cx, cy, 'xy')}` : `V${y - cy}${turn(cx, cy, cx, cy, 'yx')}`
  }
  return d
}

const cornered = (points: (readonly [number, number])[]) => points.filter((point, i) => !i || Math.abs(point[0] - points[i - 1]![0]) + Math.abs(point[1] - points[i - 1]![1]) > 0.5)
  .filter((point, i, all) => {
    const [before, after] = [all[i - 1], all[i + 1]]
    return !before || !after || !((before[0] === point[0] && point[0] === after[0]) || (before[1] === point[1] && point[1] === after[1]))
  })

const RX = 18
const RY = 11

function gapBeside({ x }: Spot, passed: readonly Spot[]): number {
  const gaps = passed.slice(1).map((spot, i) => (spot.x + passed[i]!.x) / 2)
  return gaps.reduce((best, gap) => Math.abs(gap - x) < Math.abs(best - x) ? gap : best, gaps[0] ?? x)
}

export function computerLine({ small, hub, computers }: Lines, index: number, joined: number): string {
  const at = computers[index]!
  if (!small) return route(cornered(at.y === hub.y ? [[at.x, at.y], [hub.x, hub.y]] : [[at.x, at.y], [hub.x, at.y], [hub.x, hub.y]]), RX, RY)
  const own = computers.slice(0, joined)
  const bus = own[0]!.y - 76
  if (at.y === own[0]!.y) return route(cornered([[at.x, at.y], [at.x, bus], [hub.x, bus], [hub.x, hub.y]]), RX * 0.74, RY * 0.74)
  const aside = gapBeside(at, own.filter(({ y }) => y === own[0]!.y))
  return route(cornered([[at.x, at.y], [aside, at.y], [aside, bus], [hub.x, bus], [hub.x, hub.y]]), RX * 0.74, RY * 0.74)
}

export function accountLine({ small, tight, hub, slab, tiles }: Lines, index: number): string {
  const at = tiles[index]!
  if (!small) {
    const edge = at.x - 31 * at.k
    const bend = tight ? (slab.right + edge) / 2 : slab.right + 32 * at.k
    return route(cornered(Math.abs(at.y - hub.y) < 24 ? [[hub.x, hub.y], [edge, hub.y]] : [[hub.x, hub.y], [bend, hub.y], [bend, at.y], [edge, at.y]]), RX * at.k, RY * at.k)
  }
  const lowest = tiles.at(-1)!.y
  const bus = lowest + 38
  if (at.y === lowest) return route(cornered([[hub.x, hub.y], [hub.x, bus], [at.x, bus], [at.x, at.y]]), RX * 0.74, RY * 0.74)
  const aside = gapBeside(at, tiles.filter(({ y }) => y === lowest))
  return route(cornered([[hub.x, hub.y], [hub.x, bus], [aside, bus], [aside, at.y], [at.x, at.y]]), RX * 0.74, RY * 0.74)
}
