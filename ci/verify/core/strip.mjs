import { writeFileSync } from 'node:fs'
import { encode } from '../../proof/png.mjs'

const GLYPHS = {
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  m: ['.....', '.....', '##.#.', '#.#.#', '#.#.#', '#.#.#', '#.#.#'],
  s: ['.....', '.....', '.####', '#....', '.###.', '....#', '####.'],
  b: ['#....', '#....', '####.', '#...#', '#...#', '#...#', '####.'],
  e: ['.....', '.....', '.###.', '#...#', '#####', '#....', '.###.'],
  f: ['..##.', '.#...', '.#...', '###..', '.#...', '.#...', '.#...'],
  o: ['.....', '.....', '.###.', '#...#', '#...#', '#...#', '.###.'],
  r: ['.....', '.....', '#.##.', '##...', '#....', '#....', '#....'],
  a: ['.....', '.....', '.###.', '....#', '.####', '#...#', '.####'],
  t: ['.#...', '.#...', '###..', '.#...', '.#...', '.#..#', '..##.'],
}

export const STRIP = { maxWidth: 2400, wideCell: 300, columns: 4, gap: 8, scale: 2 }
const INK = [72, 72, 72]
const EDGE = [214, 214, 214]
const PAPER = [255, 255, 255]
const LABEL_HEIGHT = 7 * STRIP.scale + 12

export function crop(image, { x, y, width, height }) {
  const left = Math.max(0, Math.min(image.width, Math.round(x)))
  const top = Math.max(0, Math.min(image.height, Math.round(y)))
  const w = Math.max(1, Math.min(image.width - left, Math.round(width)))
  const h = Math.max(1, Math.min(image.height - top, Math.round(height)))
  const data = Buffer.alloc(w * h * 4)
  for (let row = 0; row < h; row++) image.data.copy(data, row * w * 4, ((top + row) * image.width + left) * 4, ((top + row) * image.width + left + w) * 4)
  return { width: w, height: h, data }
}

function shrink(image, factor) {
  if (factor <= 1) return image
  const width = Math.max(1, Math.floor(image.width / factor))
  const height = Math.max(1, Math.floor(image.height / factor))
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0, 0]
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const at = ((y * factor + dy) * image.width + x * factor + dx) * 4
          for (let c = 0; c < 4; c++) sum[c] += image.data[at + c]
        }
      }
      for (let c = 0; c < 4; c++) data[(y * width + x) * 4 + c] = Math.round(sum[c] / (factor * factor))
    }
  }
  return { width, height, data }
}

const textWidth = text => text.length * 6 * STRIP.scale - STRIP.scale

export function layout({ count, width, height }) {
  const columns = width > STRIP.wideCell ? Math.min(STRIP.columns, count) : count
  const rows = Math.ceil(count / columns)
  const room = STRIP.maxWidth - (columns + 1) * STRIP.gap
  const factor = Math.max(1, Math.ceil((columns * width) / room))
  const cell = { width: Math.max(1, Math.floor(width / factor)), height: Math.max(1, Math.floor(height / factor)) }
  const pitch = Math.max(cell.width, textWidth('before'))
  return {
    columns, rows, factor, cell, pitch,
    width: columns * pitch + (columns + 1) * STRIP.gap,
    height: rows * (cell.height + LABEL_HEIGHT) + (rows + 1) * STRIP.gap,
  }
}

export function composeStrip(frames) {
  if (!frames.length) throw new Error('a strip needs at least one frame')
  const { width, height } = frames[0].image
  const plan = layout({ count: frames.length, width, height })
  const data = Buffer.alloc(plan.width * plan.height * 4)
  const paint = (x, y, [r, g, b]) => {
    if (x < 0 || y < 0 || x >= plan.width || y >= plan.height) return
    const at = (y * plan.width + x) * 4
    data[at] = r
    data[at + 1] = g
    data[at + 2] = b
    data[at + 3] = 255
  }
  for (let y = 0; y < plan.height; y++) for (let x = 0; x < plan.width; x++) paint(x, y, PAPER)
  frames.forEach(({ label, image }, index) => {
    const cell = shrink(crop(image, { x: 0, y: 0, width, height }), plan.factor)
    const column = index % plan.columns
    const row = Math.floor(index / plan.columns)
    const left = STRIP.gap + column * (plan.pitch + STRIP.gap) + Math.floor((plan.pitch - cell.width) / 2)
    const top = STRIP.gap + row * (plan.cell.height + LABEL_HEIGHT + STRIP.gap)
    for (let y = -1; y <= cell.height; y++) for (let x = -1; x <= cell.width; x++) {
      const inside = x >= 0 && y >= 0 && x < cell.width && y < cell.height
      if (!inside) {
        paint(left + x, top + y, EDGE)
        continue
      }
      const at = (y * cell.width + x) * 4
      const alpha = cell.data[at + 3] / 255
      paint(left + x, top + y, [0, 1, 2].map(c => Math.round(cell.data[at + c] * alpha + PAPER[c] * (1 - alpha))))
    }
    const text = String(label)
    const textLeft = STRIP.gap + column * (plan.pitch + STRIP.gap) + Math.floor((plan.pitch - textWidth(text)) / 2)
    const textTop = top + cell.height + 6
    ;[...text].forEach((char, at) => {
      const glyph = GLYPHS[char]
      if (!glyph) return
      glyph.forEach((line, gy) => [...line].forEach((dot, gx) => {
        if (dot !== '#') return
        for (let sy = 0; sy < STRIP.scale; sy++) for (let sx = 0; sx < STRIP.scale; sx++) {
          paint(textLeft + (at * 6 + gx) * STRIP.scale + sx, textTop + gy * STRIP.scale + sy, INK)
        }
      }))
    })
  })
  return { width: plan.width, height: plan.height, data, plan }
}

export function writeStrip(file, frames) {
  const strip = composeStrip(frames)
  writeFileSync(file, encode(strip))
  return { width: strip.width, height: strip.height, columns: strip.plan.columns, rows: strip.plan.rows, shrunk: strip.plan.factor }
}
