import assert from 'node:assert/strict'
import test from 'node:test'
import { accountLine, choiceLayout, computerLine, hubScale, reachOf, signInLayout, tableLayout, type Shape, type Slab, type Spot, type TableAsk } from './tableLayout.ts'

type Box = { name: string; left: number; right: number; top: number; bottom: number }

const WIDTHS = [320, 375, 430, 640, 720, 799, 800, 860, 959, 960, 1100, 1188, 1440, 1668, 2200]
const HEIGHTS = [560, 833, 1100]
const BODY: Record<Shape, number> = { tower: 96, laptop: 62, display: 58, mini: 48 }
const SHAPES: Shape[] = ['laptop', 'display', 'mini', 'laptop', 'display', 'laptop']

const picture = (name: string, shape: Shape, { x, y, k }: Spot): Box => ({ name, left: x - BODY[shape] * k, right: x + BODY[shape] * k, top: y - reachOf(shape, k), bottom: y + 48 * k })
const words = (name: string, { x, y }: Spot, drop: number, width: number, height: number): Box => ({ name: `the words of ${name}`, left: x - width / 2, right: x + width / 2, top: y + drop, bottom: y + drop + height })
const meet = (a: Box, b: Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
const inside = ({ x, y }: Spot, slab: Slab) => x > slab.left && x < slab.right && y > slab.top && y < slab.bottom

function apart(boxes: Box[], width: number, height: number, at: string) {
  for (const [i, box] of boxes.entries()) {
    if (box.left < 0 || box.right > width || box.top < 0 || box.bottom > height) assert.fail(`${at}: ${box.name} leaves the page: ${JSON.stringify(box)} in ${width} × ${height}`)
    for (let next = i + 1; next < boxes.length; next++) if (meet(box, boxes[next]!)) assert.fail(`${at}: ${box.name} is on ${boxes[next]!.name}: ${JSON.stringify([box, boxes[next]])}`)
  }
}

function everyAsk(): [string, TableAsk][] {
  const list: [string, TableAsk][] = []
  for (const width of WIDTHS) for (const height of HEIGHTS) for (const hub of ['tower', 'laptop', 'mini'] as const) for (const reasons of [false, true]) for (const news of [false, true]) {
    for (let joined = 0; joined <= 6; joined++) for (let waiting = 0; joined + waiting <= 6; waiting++) for (const tiles of [1, 2, 3, 4, 6]) {
      list.push([`${width} × ${height}, hub ${hub}, ${joined} joined, ${waiting} waiting, ${tiles} accounts${news ? ', news' : ''}${reasons ? ', reasons' : ''}`, { room: { width, height }, hub, joined, waiting, tiles, news, reasons }])
    }
  }
  return list
}

const ASKS = everyAsk()

test('no computer, account or line of text covers another, at any width and any number of each', () => {
  for (const [at, ask] of ASKS) {
    const { hub, computers, drop, label, line, hubDrop, hubLabel, height, small, tight, tiles, tileLabel, slab, caption } = tableLayout(ask)
    const under = (i: number) => i >= ask.joined && ask.reasons ? 70 : 46
    assert.ok(hubLabel >= 110, `${at}: ${hubLabel} px is too little for the name of the hub`)
    assert.ok(label >= 80, `${at}: ${label} px is too little for a name`)
    apart([
      picture('the hub', ask.hub, { ...hub, k: hub.k }),
      words('the hub', hub, hubDrop, hubLabel, small ? 24 : 40),
      ...computers.flatMap((spot, i) => [picture(`computer ${i}`, SHAPES[i]!, spot), words(`computer ${i}`, spot, drop, line, under(i))]),
      ...tiles.map((spot, i): Box => small
        ? { name: `account ${i}`, left: spot.x - tileLabel / 2, right: spot.x + tileLabel / 2, top: spot.y - 66, bottom: spot.y + 16 }
        : { name: `account ${i}`, left: spot.x - 33 * spot.k, right: spot.x + tileLabel + (tight ? 40 : 62), top: spot.y - 29, bottom: spot.y + 32 }),
      { name: 'the name of the network', left: slab.left + 14, right: slab.left + 194, top: caption, bottom: caption + 16 },
    ], ask.room.width, height, at)
  }
})

test('the table holds the hub and the computers that joined, and nobody who is still waiting', () => {
  for (const [at, ask] of ASKS) {
    const { hub, computers, slab } = tableLayout(ask)
    assert.ok(inside(hub, slab), at)
    computers.forEach((spot, i) => assert.equal(inside(spot, slab), i < ask.joined, `${at}: computer ${i}`))
  }
})

test('on a wide page the words at the top end before the hub, and with news before the computers too', () => {
  for (const [at, ask] of ASKS) {
    const { hub, computers, small, intro } = tableLayout(ask)
    if (small) continue
    assert.ok(32 + intro <= hub.x - BODY[ask.hub] * hub.k, at)
    const highest = Math.min(...computers.map((spot, i) => spot.y - reachOf(SHAPES[i]!, spot.k)))
    assert.ok(highest >= (ask.news ? 205 : 100), `${at}: ${highest}`)
  }
})

test('accounts stand beside the table, never on it', () => {
  for (const [at, ask] of ASKS) {
    const { small, slab, tiles } = tableLayout(ask)
    for (const tile of tiles) assert.ok(small ? tile.y + 16 < slab.top : tile.x - 33 * tile.k > slab.right, at)
  }
})

test('the agreed place of three computers and three accounts at the agreed size', () => {
  const { hub, computers, tiles, slab } = tableLayout({ room: { width: 1188, height: 833 }, hub: 'tower', joined: 3, waiting: 0, tiles: 3, news: false, reasons: false })
  assert.deepEqual([hub.x, ...computers.map(({ x }) => x)], [654, 456, 284, 114])
  assert.deepEqual(tiles.map(({ x, y }) => [x, y - tiles[0]!.y]), [[892, 0], [892, 114], [892, 228]])
  assert.deepEqual([slab.left, slab.right], [24, 810])
})

test('a line starts at its computer and ends at the hub, or starts at the hub and ends at its account', () => {
  const close = (a: number, b: number) => Math.abs(a - b) < 0.6
  for (const [at, ask] of ASKS) {
    if (ask.room.height !== HEIGHTS[0]) continue
    const table = tableLayout(ask)
    const ends = (d: string) => {
      const [, x, y] = /^M(\S+) ([\d.-]+)/.exec(d)!
      let [px, py] = [Number(x), Number(y)]
      const start = [px, py]
      for (const [, kind, rest] of d.slice(1).matchAll(/([HVq])([^HVq]*)/g)) {
        const numbers = rest!.trim().split(/ /).map(Number)
        if (!numbers.every(Number.isFinite)) assert.fail(d)
        if (kind === 'H') px = numbers[0]!
        else if (kind === 'V') py = numbers[0]!
        else [px, py] = [px + numbers[2]!, py + numbers[3]!]
      }
      return { start, end: [px, py] }
    }
    for (let i = 0; i < ask.joined; i++) {
      const { start, end } = ends(computerLine(table, i, ask.joined))
      const { x, y } = table.computers[i]!
      assert.ok(close(start[0]!, x) && close(start[1]!, y) && close(end[0]!, table.hub.x) && close(end[1]!, table.hub.y), at)
    }
    table.tiles.forEach((tile, i) => {
      const { start, end } = ends(accountLine(table, i))
      assert.ok(close(start[0]!, table.hub.x) && close(start[1]!, table.hub.y), at)
      assert.ok(table.small ? close(end[0]!, tile.x) && close(end[1]!, tile.y) : close(end[0]!, tile.x - 31 * tile.k) && Math.abs(end[1]! - tile.y) < 24, at)
    })
  }
})

test('to choose from one to six computers, each has its own place and the chosen one its stand', () => {
  for (const width of WIDTHS) for (const height of HEIGHTS) for (let n = 1; n <= 6; n++) for (let chosen = 0; chosen < n; chosen++) {
    const shapes = (['tower', ...SHAPES] as Shape[]).slice(0, n)
    const at = `${width} × ${height}, ${n} computers, ${chosen} chosen`
    const { spots, drop, label, height: high, slab } = choiceLayout({ width, height }, shapes, chosen)
    assert.ok(label >= 100, `${at}: ${label}`)
    apart(spots.flatMap((spot, i) => [picture(`computer ${i}`, shapes[i]!, spot), words(`computer ${i}`, spot, drop, label, 66)]), width, high, at)
    spots.forEach((spot, i) => assert.equal(inside(spot, slab!), i === chosen, `${at}: ${i}`))
  }
  assert.equal(choiceLayout({ width: 1188, height: 833 }, ['laptop'], -1).slab, null)
})

test('while signing in, the hub stands on its place whatever computer it is', () => {
  for (const width of WIDTHS) for (const shape of ['tower', 'laptop', 'display', 'mini'] as const) {
    const { hub, slab, height, caption, drop } = signInLayout({ width, height: 833 }, shape)
    assert.ok(inside(hub, slab) && hub.y - reachOf(shape, hub.k) > 0 && slab.bottom < height && caption < height, `${width} ${shape}`)
    assert.ok(hub.y + drop + 24 < slab.bottom, `${width} ${shape}`)
  }
  assert.equal(hubScale('tower'), 1)
})

test('on a narrow screen a hub button stays inside the slab and clears the first row of computers', () => {
  for (const width of WIDTHS.filter(w => w < 800)) for (const joined of [0, 1, 3]) {
    const { hub, hubDrop, slab, computers } = tableLayout({ room: { width, height: 833 }, hub: 'tower', joined, waiting: 0, tiles: 2, news: false, reasons: false, action: 34 })
    const buttonBottom = hub.y + hubDrop + 74
    assert.ok(buttonBottom <= slab.bottom, `${width}, ${joined} joined: button bottom ${buttonBottom} leaves slab ${slab.bottom}`)
    if (joined > 0) assert.ok(buttonBottom + 10 <= computers[0]!.y - 76, `${width}, ${joined} joined: button ${buttonBottom} crowds groove bus ${computers[0]!.y - 76}`)
  }
})
