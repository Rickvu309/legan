import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { DECODE_LIMITS, type DecodeLimits } from './limits.ts'
import type { DocumentBody } from './model.ts'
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

const asBytes = (buffer: Buffer): Uint8Array => new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)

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
    for (let n = 0; n < step; n++) {
      let [left, corner] = [raw[at + n] ?? 0, raw[up + n] ?? 0]
      for (let i = at + step + n, u = up + step + n; i < end; i += step, u += step) {
        const over = raw[u] ?? 0
        const a = Math.abs(over - corner)
        const b = Math.abs(left - corner)
        const c = Math.abs(left + over - 2 * corner)
        left = ((raw[i] ?? 0) + (a <= b && a <= c ? left : b <= c ? over : corner)) & 255
        raw[i] = left
        corner = over
      }
    }
  }
}

type Row = { raw: Buffer; from: number; across: number; rgb: Uint8Array; to: number; gap: number }

function tableRow({ raw, from, across, rgb, to, gap }: Row, bits: number, table: Uint8Array) {
  const most = 2 ** bits - 1
  for (let c = 0, o = to; c < across; c++, o += gap) {
    const at = (((raw[from + ((c * bits) >> 3)] ?? 0) >> (8 - bits - ((c * bits) & 7))) & most) * 3
    rgb[o] = table[at] ?? 0
    rgb[o + 1] = table[at + 1] ?? 0
    rgb[o + 2] = table[at + 2] ?? 0
  }
}

function sampleRow({ raw, from, across, rgb, to, gap }: Row, count: number, wide: number, key: Buffer | null) {
  const step = count * wide
  const [green, blue, clear] = [count > 2 ? wide : 0, count > 2 ? wide * 2 : 0, count % 2 ? -1 : step - wide]
  const isKey = (i: number) => {
    if (!key) return false
    for (let n = 0; n < count; n++) if (raw[i + n * wide] !== key[n * 2 + 2 - wide] || (wide === 2 && raw[i + n * 2 + 1] !== key[n * 2 + 1])) return false
    return true
  }
  for (let c = 0, i = from, o = to; c < across; c++, i += step, o += gap) {
    const alpha = clear >= 0 ? raw[i + clear] ?? 0 : isKey(i) ? 0 : 255
    const white = 255 * (255 - alpha) + 128
    const r = (raw[i] ?? 0) * alpha + white
    const g = (raw[i + green] ?? 0) * alpha + white
    const b = (raw[i + blue] ?? 0) * alpha + white
    rgb[o] = (r + (r >> 8)) >> 8
    rgb[o + 1] = (g + (g >> 8)) >> 8
    rgb[o + 2] = (b + (b >> 8)) >> 8
  }
}

function tableOf({ bits, kind, palette, clear }: PngParts): Uint8Array {
  const most = 2 ** bits - 1
  const key = kind === 0 && clear && clear.length >= 2 ? clear.readUInt16BE(0) & most : -1
  return Uint8Array.from({ length: (most + 1) * 3 }, (_, at) => {
    const n = Math.floor(at / 3)
    return kind === 3 ? onWhite(palette?.[at] ?? 0, clear?.[n] ?? 255) : onWhite((n * 255) / most, n === key ? 0 : 255)
  })
}

function pngPixels({ width, height, bits, kind, woven, data }: PngParts) {
  const count = SAMPLES[kind]?.count ?? 1
  const passes = (woven ? WOVEN : WHOLE).map(([x, y, dx, dy]) => ({ x, y, dx, dy, across: Math.ceil((width - x) / dx), down: Math.ceil((height - y) / dy) })).filter(({ across, down }) => across > 0 && down > 0)
  const lengthOf = (across: number) => Math.ceil((across * count * bits) / 8)
  const whole = passes.reduce((size, { across, down }) => size + down * (lengthOf(across) + 1), 0)
  const raw = inflateSync(Buffer.concat(data), { chunkSize: whole + SPARE, maxOutputLength: whole + SPARE })
  if (raw.length < whole) throw damaged()
  return { count, passes, lengthOf, raw }
}

function flatPng(parts: PngParts): Flat {
  const { width, height, bits, kind, clear } = parts
  const { count, passes, lengthOf, raw } = pngPixels(parts)
  const rgb = new Uint8Array(width * height * 3)
  const step = Math.max(1, (count * bits) / 8)
  const table = count === 1 && bits <= 8 ? tableOf(parts) : null
  const key = !table && kind < 3 && clear && clear.length >= count * 2 ? clear : null
  let from = 1
  for (const { x, y, dx, dy, across, down } of passes) {
    const length = lengthOf(across)
    for (let r = 0; r < down; r++, from += length + 1) {
      unfilter(raw, from, length, step, r ? from - length - 1 : 0)
      const row = { raw, from, across, rgb, to: ((y + r * dy) * width + x) * 3, gap: dx * 3 }
      if (table) tableRow(row, bits, table)
      else sampleRow(row, count, bits / 8, key)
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
    const from = at
    let length = 0
    for (let size = bytes.readUInt8(at++); size; size = bytes.readUInt8(at++)) {
      length += size
      at += size
    }
    const joined = Buffer.alloc(length)
    for (let next = from, to = 0; to < length;) {
      const size = bytes.readUInt8(next++)
      to += bytes.copy(joined, to, next, next + size)
      next += size
    }
    return joined
  }
  for (;;) {
    const mark = bytes.readUInt8(at++)
    if (mark === 0x21) {
      const label = bytes.readUInt8(at++)
      const body = blocks()
      if (label === 0xf9 && body.length >= 4) clear = (body[0] ?? 0) & 1 ? body[3] ?? -1 : -1
      continue
    }
    if (mark !== 0x2c) throw damaged()
    const [left, top, across, down, flags] = [bytes.readUInt16LE(at), bytes.readUInt16LE(at + 2), bytes.readUInt16LE(at + 4), bytes.readUInt16LE(at + 6), bytes.readUInt8(at + 8)]
    if (across * down > width * height) throw damaged()
    const own = tableAt(flags, at + 9)
    const table = own.length ? own : shared
    at += 9 + own.length
    const least = bytes.readUInt8(at++)
    const pixels = gifPixels(blocks(), least, across * down)
    const rows = flags & 0x40 ? WOVEN_ROWS.flatMap(([from, step]) => Array.from({ length: Math.max(0, Math.ceil((down - from) / step)) }, (_, i) => from + i * step)) : null
    for (let r = 0; r < down; r++) {
      const y = top + (rows ? rows[r] ?? 0 : r)
      if (y >= height) continue
      for (let x = left, i = r * across, to = (y * width + left) * 3; x < Math.min(width, left + across); x++, i++, to += 3) {
        const color = pixels[i] ?? 0
        if (color === clear) continue
        rgb[to] = table[color * 3] ?? 0
        rgb[to + 1] = table[color * 3 + 1] ?? 0
        rgb[to + 2] = table[color * 3 + 2] ?? 0
      }
    }
    return { width, height, rgb }
  }
}

function plainJpeg(bytes: Buffer): Buffer {
  const plain = Buffer.alloc(bytes.length)
  let to = bytes.copy(plain, 0, 0, 2)
  let at = to
  while (at + 4 <= bytes.length) {
    const marker = bytes[at + 1] ?? 0
    if (marker === 0xff) at++
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2
    else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) break
    else {
      const end = at + 2 + bytes.readUInt16BE(at + 2)
      to += bytes.copy(plain, to, at, end)
      at = end
    }
  }
  if (at === to) return bytes
  return plain.subarray(0, to + bytes.copy(plain, to, at))
}

const chunk = (name: string, data: Buffer): Buffer[] => {
  const said = Buffer.from(name, 'latin1')
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  sum.writeUInt32BE(crc32(data, crc32(said)))
  return [length, said, data, sum]
}

function pngOf({ width, height, rgb }: Flat, most: number): Uint8Array {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2], 8)
  const size = width * 3
  const rows = Buffer.alloc((size + 1) * height)
  for (let y = 0, from = 0, to = 0; y < height; y++) {
    rows[to++] = y ? 2 : 0
    for (const end = from + size; from < end; from++) rows[to++] = (rgb[from] ?? 0) - (y ? rgb[from - size] ?? 0 : 0)
  }
  return asBytes(Buffer.concat([PNG_HEAD, ...chunk('IHDR', head), ...chunk('IDAT', deflateSync(rows, { level: 1, maxOutputLength: most })), ...chunk('IEND', Buffer.alloc(0))]))
}

type Image = NonNullable<DrawnPicture['image']>
type Ready = Image | 'limit' | 'damaged'
type Readier = (picture: DrawnPicture, image: Image) => Ready

const bufferOf = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

const withPictures = (body: DocumentBody, ready: Readier): DocumentBody => body.map(block => {
  if (block.type !== 'picture') return block
  const { image, ...rest }: DrawnPicture = block
  if (!image) return block
  try {
    const made = ready(block, image)
    return (typeof made === 'string' ? { ...rest, left: made } : { ...rest, image: made }) as DrawnPicture
  } catch {
    return { ...rest, left: 'damaged' } as DrawnPicture
  }
})

const workOf = ({ width, height }: DrawnPicture, { type, bytes }: Image): number =>
  width * height * Math.max(1, type === 'png' ? ((SAMPLES[bytes[25] ?? 0]?.count ?? 1) * (bytes[24] ?? 0)) / 32 : 1)

const isPlain = ({ woven, clear, kind }: PngParts) => !woven && !clear && kind < 4

const goesAsItIs = ({ type, bytes }: Image): boolean => {
  try {
    return type === 'jpg' || (type === 'png' && isPlain(pngParts(bufferOf(bytes))))
  } catch {
    return false
  }
}

function fitting(body: DocumentBody, most: number, isCounted: (image: Image) => boolean): { fits: ReadonlySet<Uint8Array>; left: number } {
  const fits = new Set<Uint8Array>()
  let left = most
  withPictures(body, (_picture, image) => {
    if (!fits.has(image.bytes) && image.bytes.length <= left && isCounted(image)) {
      fits.add(image.bytes)
      left -= image.bytes.length
    }
    return image
  })
  return { fits, left }
}

const isWhole = ({ type, bytes }: Image): boolean => {
  try {
    if (type === 'gif') flatGif(bufferOf(bytes))
    else pngPixels(pngParts(bufferOf(bytes)))
    return true
  } catch {
    return false
  }
}

export function forWord(body: DocumentBody, limits: Pick<DecodeLimits, 'each' | 'all' | 'bytes'> = DECODE_LIMITS): DocumentBody {
  const { fits } = fitting(body, limits.bytes, () => true)
  const known = new Map<Uint8Array, boolean>()
  let checked = 0
  return withPictures(body, (picture, image) => {
    const { bytes } = image
    if (!fits.has(bytes)) return 'limit'
    if (!known.has(bytes)) {
      const work = workOf(picture, image)
      const isChecked = image.type !== 'jpg' && work <= limits.each && checked + work <= limits.all
      if (isChecked) checked += work
      known.set(bytes, !isChecked || isWhole(image))
    }
    return known.get(bytes) ? image : 'damaged'
  })
}

function within<T>(make: () => T): T | null {
  try {
    return make()
  } catch (error) {
    if (error instanceof RangeError && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE') return null
    throw error
  }
}

type PdfOptions = { limits: DecodeLimits; spent: () => number; opens: (jpg: Uint8Array) => boolean }

export function forPdf(body: DocumentBody, { limits, spent, opens }: PdfOptions): DocumentBody {
  const made = new Map<Uint8Array, Ready>()
  const asTheyAre = fitting(body, limits.bytes, goesAsItIs)
  let [pixels, checked, left] = [0, 0, asTheyAre.left]
  return withPictures(body, (picture, image) => {
    const known = made.get(image.bytes)
    if (known) return known
    made.set(image.bytes, 'damaged')
    const from = bufferOf(image.bytes)
    if (image.type === 'jpg') {
      const plain: Image = { type: 'jpg', bytes: asBytes(plainJpeg(from)) }
      const ready = !asTheyAre.fits.has(image.bytes) ? 'limit' : opens(plain.bytes) ? plain : 'damaged'
      made.set(image.bytes, ready)
      return ready
    }
    const parts = image.type === 'png' ? pngParts(from) : null
    const work = workOf(picture, image)
    const hasRoom = work <= limits.each && spent() + work / limits.pixelsPerMs < limits.ms
    let ready: Ready = 'limit'
    if (parts && isPlain(parts)) {
      if (asTheyAre.fits.has(image.bytes)) ready = image
      if (ready === image && hasRoom && checked + work <= limits.all) {
        checked += work
        pngPixels(parts)
      }
    } else if (hasRoom && pixels + work <= limits.all && left > 0) {
      pixels += work
      const flat = parts ? flatPng(parts) : flatGif(from)
      const bytes = within(() => pngOf(flat, left))
      left -= bytes?.length ?? left
      if (bytes) ready = { type: 'png', bytes }
    }
    made.set(image.bytes, ready)
    return ready
  })
}
