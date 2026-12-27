import { crc32, deflateSync } from 'node:zlib'

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, sum])
}

export function png(width: number, height: number, extraBytes = 0): Buffer<ArrayBuffer> {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head[8] = 8
  const line = Buffer.alloc(width + 1, 0x80)
  line[0] = 0
  const rows = deflateSync(Buffer.alloc((width + 1) * height, line))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), ...(extraBytes ? [chunk('prVt', Buffer.alloc(extraBytes))] : []), chunk('IDAT', rows), chunk('IEND', Buffer.alloc(0))])
}

export function jpegHead(width: number, height: number, before: number): Buffer<ArrayBuffer> {
  const segments: Buffer[] = []
  for (let left = before; left > 0; left -= 60_000) {
    const size = Math.min(left, 60_000)
    const segment = Buffer.alloc(size + 4)
    segment.writeUInt16BE(0xffe1, 0)
    segment.writeUInt16BE(size + 2, 2)
    segments.push(segment)
  }
  const frame = Buffer.from([0xff, 0xc2, 0x00, 0x0b, 0x08, 0, 0, 0, 0, 0x01, 0x01, 0x11, 0x00])
  frame.writeUInt16BE(height, 5)
  frame.writeUInt16BE(width, 7)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments, frame, Buffer.from([0xff, 0xd9])])
}

export function gif(width: number, height: number): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(32)
  bytes.write('GIF89a', 'latin1')
  bytes.writeUInt16LE(width, 6)
  bytes.writeUInt16LE(height, 8)
  return bytes
}

export function webp(): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(40)
  bytes.write('RIFF', 0, 'latin1')
  bytes.write('WEBPVP8 ', 8, 'latin1')
  return bytes
}

export type PngLook = { bits?: number; kind?: number; filter?: number; woven?: boolean; palette?: number[]; clear?: number[]; more?: number }

export function pngOf(rows: readonly (readonly number[])[], { bits = 8, kind = 6, filter = 0, woven = false, palette, clear, more = 0 }: PngLook = {}): Buffer<ArrayBuffer> {
  const count = [1, 0, 3, 1, 2, 0, 4][kind] ?? 1
  const height = rows.length
  const width = (rows[0]?.length ?? 0) / count
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([bits, kind, 0, 0, woven ? 1 : 0], 8)
  const step = Math.max(1, (count * bits) / 8)
  const lines: Buffer[] = []
  for (const [x, y, dx, dy] of woven ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const : [[0, 0, 1, 1]] as const) {
    let above: number[] = []
    for (let row = y; row < height; row += dy) {
      const samples: number[] = []
      for (let at = x; at < width; at += dx) samples.push(...(rows[row] ?? []).slice(at * count, (at + 1) * count))
      if (!samples.length) continue
      const packed = samples.map(value => value.toString(2).padStart(bits, '0')).join('')
      const line = Array.from({ length: Math.ceil(packed.length / 8) }, (_, at) => parseInt(packed.slice(at * 8, at * 8 + 8).padEnd(8, '0'), 2))
      const guess = (at: number): number => {
        const [left, up, corner] = [line[at - step] ?? 0, above[at] ?? 0, above[at - step] ?? 0]
        const [near] = [left, up, corner].toSorted((a, b) => Math.abs(left + up - corner - a) - Math.abs(left + up - corner - b))
        return [0, left, up, Math.floor((left + up) / 2), near ?? 0][filter] ?? 0
      }
      lines.push(Buffer.from([filter, ...line.map((value, at) => value - guess(at) & 255)]))
      above = line
    }
  }
  const extra = [...(palette ? [chunk('PLTE', Buffer.from(palette))] : []), ...(clear ? [chunk('tRNS', Buffer.from(clear))] : [])]
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(Buffer.concat([...lines, Buffer.alloc(more)]))), chunk('IEND', Buffer.alloc(0))])
}

export function gifOf(rows: readonly (readonly number[])[], palette: readonly number[], { clear = -1, woven = false, left = 0, top = 0, width = 0, height = 0 } = {}): Buffer<ArrayBuffer> {
  const [across, down] = [rows[0]?.length ?? 0, rows.length]
  const order = woven ? [[0, 8], [4, 8], [2, 4], [1, 2]].flatMap(([from = 0, step = 1]) => rows.filter((_, y) => y >= from && (y - from) % step === 0)) : rows
  const [table, head, place] = [Buffer.alloc(768), Buffer.alloc(13), Buffer.alloc(10)]
  table.set(palette)
  head.write('GIF89a', 'latin1')
  head.writeUInt16LE(width || across, 6)
  head.writeUInt16LE(height || down, 8)
  head[10] = 0xf7
  place[0] = 0x2c
  ;[left, top, across, down].forEach((value, at) => place.writeUInt16LE(value, 1 + at * 2))
  place[9] = woven ? 0x40 : 0
  let bits = ''
  let [size, next, known, word] = [9, 258, new Map<string, number>(), '']
  const put = (code: number) => { bits = code.toString(2).padStart(size, '0') + bits }
  const bytes: number[] = []
  const flush = (least: number) => { for (; bits.length >= least; bits = bits.slice(0, -8)) bytes.push(parseInt(bits.slice(-8), 2)) }
  const codeOf = (one: string) => (one.length === 1 ? one.charCodeAt(0) : known.get(one) ?? 0)
  put(256)
  for (const color of order.flat()) {
    const longer = word + String.fromCharCode(color)
    if (longer.length === 1 || known.has(longer)) {
      word = longer
      continue
    }
    put(codeOf(word))
    if (next === 4096) {
      put(256)
      ;[size, next, known] = [9, 258, new Map()]
    } else {
      if (next === 1 << size) size++
      known.set(longer, next++)
    }
    word = String.fromCharCode(color)
    flush(8)
  }
  put(codeOf(word))
  put(257)
  flush(1)
  const blocks = Array.from({ length: Math.ceil(bytes.length / 255) }, (_, at) => bytes.slice(at * 255, at * 255 + 255)).flatMap(block => [block.length, ...block])
  return Buffer.concat([head, table, Buffer.from([0x21, 0xf9, 4, clear < 0 ? 0 : 1, 0, 0, clear < 0 ? 0 : clear, 0]), place, Buffer.from([8, ...blocks, 0, 0x3b])])
}

export function screenshot(width: number, height: number, color: number): Buffer<ArrayBuffer> {
  const line = Buffer.from([0, ...Array.from({ length: width }, (_, x) => [x & 255, color, (x >> 3) & 255, 255]).flat()])
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 6], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => line)))), chunk('IEND', Buffer.alloc(0))])
}

export function grainy(side: number, seed: number): Buffer<ArrayBuffer> {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(side, 0)
  head.writeUInt32BE(side, 4)
  head.set([8, 6], 8)
  const length = side * 4 + 1
  const rows = Buffer.alloc(length * side)
  for (let at = 0, bits = seed; at < rows.length; at++) {
    bits ^= bits << 13
    bits ^= bits >>> 17
    bits ^= bits << 5
    rows[at] = at % length ? bits & 1 : 1
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}
