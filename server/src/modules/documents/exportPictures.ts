import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { DECODED_PIXELS, PDF_PICTURE_BYTES } from './limits.ts'
import type { Block, DocumentBody } from './model.ts'
import type { DrawnPicture } from './pictures.ts'

type Flat = { width: number; height: number; rgb: Uint8Array }
type PngParts = { width: number; height: number; bits: number; kind: number; woven: boolean; palette: Buffer | null; clear: Buffer | null; data: Buffer[] }

const SAMPLES: Readonly<Record<number, { count: number; bits: readonly number[] }>> = {
  0: { count: 1, bits: [1, 2, 4, 8, 16] }, 2: { count: 3, bits: [8, 16] }, 3: { count: 1, bits: [1, 2, 4, 8] }, 4: { count: 2, bits: [8, 16] }, 6: { count: 4, bits: [8, 16] },
}
const WHOLE = [[0, 0, 1, 1]] as const
const WOVEN = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const
const WOVEN_ROWS = [[0, 8], [4, 8], [2, 4], [1, 2]] as const
const SPARE = 65_536
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const damaged = () => new Error('The picture is damaged.')
const onWhite = (color: number, alpha: number): number => {
  const sum = Math.trunc(color) * alpha + 255 * (255 - alpha) + 128
  return (sum + (sum >> 8)) >> 8
}

function pngParts(bytes: Buffer): PngParts {
  const parts: PngParts = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bits: bytes[24] ?? 0, kind: bytes[25] ?? 0, woven: bytes[28] === 1, palette: null, clear: null, data: [] }
  for (let at = 8; at + 12 <= bytes.length;) {
    const [size, name] = [bytes.readUInt32BE(at), bytes.toString('latin1', at + 4, at + 8)]
    if (size > bytes.length - at - 12) throw damaged()
    const body = bytes.subarray(at + 8, at + 8 + size)
    if (name === 'PLTE') parts.palette = body
    else if (name === 'tRNS') parts.clear = body
    else if (name === 'IDAT') parts.data.push(body)
    else if (name === 'IEND') {
      if (!parts.data.length || !SAMPLES[parts.kind]?.bits.includes(parts.bits) || (parts.kind === 3 && !parts.palette?.length)) throw damaged()
      return parts
    }
    at += size + 12
  }
  throw damaged()
}

function unfilter(raw: Buffer, at: number, length: number, step: number, above: number) {
  const filter = raw[at - 1] ?? 0
  if (filter > 4) throw damaged()
  if (!filter) return
  const up = above || at
  const end = at + length
  if (!above && filter === 2) return
  if (filter === 2) {
    for (let i = at, u = up; i < end; i++, u++) raw[i] = (raw[i] ?? 0) + (raw[u] ?? 0)
    return
  }
  for (let i = at, u = up; i < at + step && i < end; i++, u++) {
    const over = above ? raw[u] ?? 0 : 0
    raw[i] = (raw[i] ?? 0) + (filter === 1 ? 0 : filter === 3 ? over >> 1 : over)
  }
  if (filter === 1 || (filter === 4 && !above)) {
    for (let i = at + step; i < end; i++) raw[i] = (raw[i] ?? 0) + (raw[i - step] ?? 0)
  } else if (filter === 3) {
    for (let i = at + step, u = up + step; i < end; i++, u++) raw[i] = (raw[i] ?? 0) + (((raw[i - step] ?? 0) + (above ? raw[u] ?? 0 : 0)) >> 1)
  } else {
    for (let i = at + step, u = up + step; i < end; i++, u++) {
      const left = raw[i - step] ?? 0
      const over = raw[u] ?? 0
      const corner = raw[u - step] ?? 0
      const a = Math.abs(over - corner)
      const b = Math.abs(left - corner)
      const c = Math.abs(left + over - 2 * corner)
      raw[i] = (raw[i] ?? 0) + (a <= b && a <= c ? left : b <= c ? over : corner)
    }
  }
}

function flatRow(raw: Buffer, from: number, rgb: Uint8Array, to: number, across: number) {
  for (let i = from, o = to, end = from + across * 4; i < end; i += 4, o += 3) {
    const alpha = raw[i + 3] ?? 0
    const white = 255 * (255 - alpha) + 128
    const r = (raw[i] ?? 0) * alpha + white
    const g = (raw[i + 1] ?? 0) * alpha + white
    const b = (raw[i + 2] ?? 0) * alpha + white
    rgb[o] = (r + (r >> 8)) >> 8
    rgb[o + 1] = (g + (g >> 8)) >> 8
    rgb[o + 2] = (b + (b >> 8)) >> 8
  }
}

function pngPixels({ width, height, bits, kind, woven, data }: PngParts) {
  const count = SAMPLES[kind]?.count ?? 1
  const passes = (woven ? WOVEN : WHOLE).map(([x, y, dx, dy]) => ({ x, y, dx, dy, across: Math.ceil((width - x) / dx), down: Math.ceil((height - y) / dy) })).filter(({ across, down }) => across > 0 && down > 0)
  const lengthOf = (across: number) => Math.ceil((across * count * bits) / 8)
  const whole = passes.reduce((size, { across, down }) => size + down * (lengthOf(across) + 1), 0)
  const raw = inflateSync(Buffer.concat(data), { maxOutputLength: whole + SPARE })
  if (raw.length < whole) throw damaged()
  return { count, passes, lengthOf, raw }
}

function flatPng(parts: PngParts): Flat {
  const { width, height, bits, kind, palette, clear } = parts
  const { count, passes, lengthOf, raw } = pngPixels(parts)
  const rgb = new Uint8Array(width * height * 3)
  const most = 2 ** bits - 1
  const step = Math.max(1, (count * bits) / 8)
  const isEven = bits === 8
  const key = kind < 3 && clear && clear.length >= count * 2 ? Array.from({ length: count }, (_, i) => clear.readUInt16BE(i * 2) & most) : null
  const sample = (row: number, n: number) => (isEven ? raw[row + n] ?? 0 : bits === 16 ? raw.readUInt16BE(row + n * 2) : ((raw[row + ((n * bits) >> 3)] ?? 0) >> (8 - bits - ((n * bits) & 7))) & most)
  const byte = (value: number) => (isEven ? value : bits === 16 ? value >> 8 : (value * 255) / most)
  let row = 1
  for (const { x, y, dx, dy, across, down } of passes) {
    const length = lengthOf(across)
    for (let r = 0; r < down; r++, row += length + 1) {
      unfilter(raw, row, length, step, r ? row - length - 1 : 0)
      let to = ((y + r * dy) * width + x) * 3
      if (kind === 6 && isEven && dx === 1) {
        flatRow(raw, row, rgb, to, across)
        continue
      }
      for (let c = 0; c < across; c++, to += dx * 3) {
        const first = sample(row, c * count)
        if (kind === 3) {
          const alpha = clear?.[first] ?? 255
          for (let i = 0; i < 3; i++) rgb[to + i] = onWhite(palette?.[first * 3 + i] ?? 0, alpha)
          continue
        }
        const isColor = count > 2
        const [second, third] = isColor ? [sample(row, c * count + 1), sample(row, c * count + 2)] : [first, first]
        const alpha = count === 4 || count === 2 ? byte(sample(row, c * count + count - 1)) : key && first === key[0] && (!isColor || (second === key[1] && third === key[2])) ? 0 : 255
        rgb[to] = onWhite(byte(first), alpha)
        rgb[to + 1] = onWhite(byte(second), alpha)
        rgb[to + 2] = onWhite(byte(third), alpha)
      }
    }
  }
  return { width, height, rgb }
}

function gifPixels(codes: Buffer, least: number, length: number): Uint8Array {
  if (least < 1 || least > 11) throw damaged()
  const clear = 1 << least
  const [before, last, stack, out] = [new Uint16Array(4096), new Uint8Array(4096), new Uint8Array(4097), new Uint8Array(length)]
  for (let i = 0; i < clear; i++) last[i] = i
  let [size, next, previous, first, held, bits, to] = [least + 1, clear + 2, -1, 0, 0, 0, 0]
  for (const byte of codes) {
    held |= byte << bits
    bits += 8
    while (bits >= size) {
      const code = held & ((1 << size) - 1)
      held >>= size
      bits -= size
      if (code === clear) {
        [size, next, previous] = [least + 1, clear + 2, -1]
        continue
      }
      if (code === clear + 1 || to >= length) return out
      if (code > next || (code === next && previous < 0)) throw damaged()
      let [one, depth] = [code, 0]
      if (code === next) {
        stack[depth++] = first
        one = previous
      }
      for (; one >= clear; one = before[one] ?? 0) stack[depth++] = last[one] ?? 0
      first = one
      stack[depth++] = first
      while (depth && to < length) out[to++] = stack[--depth] ?? 0
      if (previous >= 0 && next < 4096) {
        before[next] = previous
        last[next++] = first
        if (next === 1 << size && size < 12) size++
      }
      previous = code
    }
  }
  return out
}

function flatGif(bytes: Buffer): Flat {
  const [width, height] = [bytes.readUInt16LE(6), bytes.readUInt16LE(8)]
  const rgb = new Uint8Array(width * height * 3).fill(255)
  const tableAt = (flags: number, at: number) => (flags & 0x80 ? bytes.subarray(at, at + 3 * 2 ** ((flags & 7) + 1)) : Buffer.alloc(0))
  const shared = tableAt(bytes[10] ?? 0, 13)
  let clear = -1
  let at = 13 + shared.length
  const blocks = () => {
    const found: Buffer[] = []
    for (let size = bytes.readUInt8(at++); size; size = bytes.readUInt8(at++)) {
      found.push(bytes.subarray(at, at + size))
      at += size
    }
    return found
  }
  for (;;) {
    const mark = bytes.readUInt8(at++)
    if (mark === 0x21) {
      const label = bytes.readUInt8(at++)
      const [body] = blocks()
      if (label === 0xf9 && body && body.length >= 4) clear = (body[0] ?? 0) & 1 ? body[3] ?? -1 : -1
      continue
    }
    if (mark !== 0x2c) throw damaged()
    const [left, top, across, down, flags] = [bytes.readUInt16LE(at), bytes.readUInt16LE(at + 2), bytes.readUInt16LE(at + 4), bytes.readUInt16LE(at + 6), bytes.readUInt8(at + 8)]
    if (across * down > DECODED_PIXELS.each) throw damaged()
    const own = tableAt(flags, at + 9)
    const table = own.length ? own : shared
    at += 9 + own.length
    const least = bytes.readUInt8(at++)
    const pixels = gifPixels(Buffer.concat(blocks()), least, across * down)
    const rows = flags & 0x40 ? WOVEN_ROWS.flatMap(([from, step]) => Array.from({ length: Math.max(0, Math.ceil((down - from) / step)) }, (_, i) => from + i * step)) : null
    for (let i = 0; i < pixels.length; i++) {
      const [x, r, color] = [left + (i % across), Math.floor(i / across), pixels[i] ?? 0]
      const y = top + (rows ? rows[r] ?? 0 : r)
      if (color === clear || x >= width || y >= height) continue
      for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = table[color * 3 + c] ?? 0
    }
    return { width, height, rgb }
  }
}

function plainJpeg(bytes: Buffer): Uint8Array {
  const kept: Buffer[] = []
  let from = 0
  let at = 2
  const skip = (length: number) => {
    kept.push(bytes.subarray(from, at))
    at += length
    from = at
  }
  while (at + 4 <= bytes.length) {
    const marker = bytes[at + 1] ?? 0
    if (marker === 0xff) skip(1)
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) skip(2)
    else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) break
    else at += 2 + bytes.readUInt16BE(at + 2)
  }
  return kept.length ? new Uint8Array(Buffer.concat([...kept, bytes.subarray(from)])) : bytes
}

const chunk = (name: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data])
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  sum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, sum])
}

function pngOf({ width, height, rgb }: Flat): Uint8Array {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2], 8)
  const size = width * 3
  const rows = Buffer.alloc((size + 1) * height)
  for (let y = 0; y < height; y++) {
    const at = y * (size + 1)
    rows[at] = y ? 2 : 0
    rows.set(rgb.subarray(y * size, (y + 1) * size), at + 1)
    if (y) for (let i = 0, from = (y - 1) * size; i < size; i++) rows[at + 1 + i] = (rows[at + 1 + i] ?? 0) - (rgb[from + i] ?? 0)
  }
  return new Uint8Array(Buffer.concat([PNG_HEAD, chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]))
}

type Ready = { type: 'png' | 'jpg' | 'gif'; bytes: Uint8Array } | 'limit'
type Readier = (picture: DrawnPicture, image: NonNullable<DrawnPicture['image']>) => Ready

const bufferOf = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

const withPictures = (body: DocumentBody, ready: Readier): DocumentBody => body.map(block => {
  if (block.type !== 'picture') return block
  const { image, ...rest }: DrawnPicture = block
  if (!image) return block
  try {
    const made = ready(block, image)
    return (made === 'limit' ? { ...rest, left: made } : { ...rest, image: made }) as DrawnPicture
  } catch {
    return { ...rest, left: 'damaged' } as DrawnPicture
  }
})

const DEEP_REDRAWN = 3
const DEEP_CHECKED = 2
const GIF_CHECKED = 5

function createChecks() {
  let pixels = 0
  return (size: number): boolean => {
    pixels += size
    return pixels <= DECODED_PIXELS.checked
  }
}

const isWhole = ({ width, height }: DrawnPicture, { type, bytes }: NonNullable<DrawnPicture['image']>, checks: ReturnType<typeof createChecks>): boolean => {
  if (type === 'jpg' || width * height > DECODED_PIXELS.each) return true
  try {
    if (type === 'gif') {
      if (checks(width * height * GIF_CHECKED)) flatGif(bufferOf(bytes))
      return true
    }
    const parts = pngParts(bufferOf(bytes))
    if (checks(width * height * (parts.bits === 16 ? DEEP_CHECKED : 1))) pngPixels(parts)
    return true
  } catch {
    return false
  }
}

export function forWord(body: DocumentBody): DocumentBody {
  const known = new Map<string, boolean>()
  const checks = createChecks()
  return withPictures(body, (picture, image) => {
    const whole = known.get(picture.file) ?? isWhole(picture, image, checks)
    known.set(picture.file, whole)
    if (!whole) throw damaged()
    return image
  })
}

export function forPdf(body: DocumentBody): DocumentBody {
  const made = new Map<string, Ready>()
  const checks = createChecks()
  let pixels = 0
  let room = PDF_PICTURE_BYTES - body.reduce((bytes, block: Block | DrawnPicture) => bytes + ('image' in block ? block.image?.bytes.length ?? 0 : 0), 0)
  const redrawn = (flat: () => Flat, size: number, cost: number, was: number): Ready => {
    room += was
    if (size > DECODED_PIXELS.each || pixels + cost > DECODED_PIXELS.all) return 'limit'
    pixels += cost
    const bytes = pngOf(flat())
    if (bytes.length > room) return 'limit'
    room -= bytes.length
    return { type: 'png', bytes }
  }
  return withPictures(body, ({ file, width, height }, image) => {
    const known = made.get(file)
    if (known) return known
    const from = bufferOf(image.bytes)
    if (image.type === 'jpg') {
      const plain: Ready = { type: 'jpg', bytes: plainJpeg(from) }
      made.set(file, plain)
      return plain
    }
    const parts = image.type === 'png' ? pngParts(from) : null
    const size = width * height
    let ready: Ready = image
    if (!parts || parts.woven || parts.clear || parts.kind >= 4) ready = redrawn(() => (parts ? flatPng(parts) : flatGif(from)), size, size * (parts?.bits === 16 ? DEEP_REDRAWN : 1), from.length)
    else if (size <= DECODED_PIXELS.each && checks(size * (parts.bits === 16 ? DEEP_CHECKED : 1))) pngPixels(parts)
    made.set(file, ready)
    return ready
  })
}
