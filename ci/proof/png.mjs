import { deflateSync, inflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 }

const paeth = (a, b, c) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

export function decode(bytes) {
  if (!SIGNATURE.equals(bytes.subarray(0, 8))) throw new Error('not a PNG file')
  let at = 8
  let header
  const data = []
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at)
    const type = bytes.toString('latin1', at + 4, at + 8)
    const body = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] }
    else if (type === 'IDAT') data.push(body)
    else if (type === 'IEND') break
    at += 12 + length
  }
  if (!header) throw new Error('the PNG has no header')
  const channels = CHANNELS[header.color]
  if (header.depth !== 8 || !channels || header.interlace) throw new Error(`only 8-bit, non-interlaced grey, RGB or RGBA PNGs are compared, and this one is depth ${header.depth}, colour type ${header.color}`)
  const { width, height } = header
  const raw = inflateSync(Buffer.concat(data))
  const stride = width * channels
  const pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const row = y * stride
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[row + x - channels] : 0
      const up = y ? pixels[row - stride + x] : 0
      const corner = y && x >= channels ? pixels[row - stride + x - channels] : 0
      const value = line[x]
      pixels[row + x] = (filter === 0 ? value
        : filter === 1 ? value + left
        : filter === 2 ? value + up
        : filter === 3 ? value + ((left + up) >> 1)
        : value + paeth(left, up, corner)) & 0xff
    }
  }
  const rgba = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const p = i * channels
    const grey = channels <= 2
    rgba[i * 4] = pixels[p]
    rgba[i * 4 + 1] = grey ? pixels[p] : pixels[p + 1]
    rgba[i * 4 + 2] = grey ? pixels[p] : pixels[p + 2]
    rgba[i * 4 + 3] = channels === 4 ? pixels[p + 3] : channels === 2 ? pixels[p + 1] : 255
  }
  return { width, height, data: rgba }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = bytes => {
  let c = 0xffffffff
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, body) => {
  const out = Buffer.alloc(12 + body.length)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, 'latin1')
  body.copy(out, 8)
  out.writeUInt32BE(crc(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}

export function encode({ width, height, data }) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

export function compare(before, after) {
  const a = decode(before)
  const b = decode(after)
  if (a.width !== b.width || a.height !== b.height) {
    return { identical: false, sized: false, before: `${a.width}x${a.height}`, after: `${b.width}x${b.height}`, changed: null, share: 1, box: null }
  }
  let changed = 0
  let box = null
  for (let i = 0; i < a.width * a.height; i++) {
    const p = i * 4
    if (a.data[p] === b.data[p] && a.data[p + 1] === b.data[p + 1] && a.data[p + 2] === b.data[p + 2] && a.data[p + 3] === b.data[p + 3]) continue
    changed++
    const x = i % a.width
    const y = Math.floor(i / a.width)
    box = box ? { left: Math.min(box.left, x), top: Math.min(box.top, y), right: Math.max(box.right, x), bottom: Math.max(box.bottom, y) } : { left: x, top: y, right: x, bottom: y }
  }
  return { identical: changed === 0, sized: true, size: `${a.width}x${a.height}`, changed, share: changed / (a.width * a.height), box }
}

export function describeDifference(result) {
  if (result.identical) return 'identical, pixel for pixel'
  if (!result.sized) return `a different size: ${result.before} before, ${result.after} after`
  const percent = result.share * 100
  const shown = percent >= 0.01 ? `${percent.toFixed(2)}%` : 'under 0.01%'
  const { left, top, right, bottom } = result.box
  return `${shown} of pixels differ (${result.changed} of ${result.size}), inside x ${left} to ${right}, y ${top} to ${bottom}`
}
