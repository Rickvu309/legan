import { LIMITS } from './limits.ts'

export type Unmeasured = 'more' | 'broken' | 'large' | null
export type Measured = { type: 'png' | 'jpg' | 'gif'; width: number; height: number }

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const NOT_A_FRAME = new Set([0xc4, 0xc8, 0xcc])

const sized = (type: Measured['type'], width: number, height: number): Measured | 'broken' | 'large' =>
  width < 1 || height < 1 ? 'broken' : Math.max(width, height) > LIMITS.pictureSide ? 'large' : { type, width, height }

function jpeg(bytes: Buffer): Measured | 'more' | 'broken' | 'large' {
  let at = 2
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return 'broken'
    const marker = bytes[at + 1] ?? 0
    if (marker === 0xff) {
      at++
      continue
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) return 'broken'
    if (marker >= 0xc0 && marker <= 0xcf && !NOT_A_FRAME.has(marker)) return at + 9 <= bytes.length ? sized('jpg', bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)) : 'more'
    const length = bytes.readUInt16BE(at + 2)
    if (length < 2) return 'broken'
    at += 2 + length
  }
  return 'more'
}

export function measure(given: Uint8Array): Measured | Unmeasured {
  const bytes = Buffer.from(given.buffer, given.byteOffset, given.byteLength)
  if (bytes.length < 8) return 'more'
  const isPng = bytes.subarray(0, 8).equals(PNG)
  const isGif = /^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))
  if ((isPng || isGif) && bytes.length < 24) return 'more'
  if (isPng) return bytes.toString('latin1', 12, 16) === 'IHDR' ? sized('png', bytes.readUInt32BE(16), bytes.readUInt32BE(20)) : 'broken'
  if (isGif) return sized('gif', bytes.readUInt16LE(6), bytes.readUInt16LE(8))
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? jpeg(bytes) : null
}
