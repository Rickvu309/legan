type Bytes = Uint8Array<ArrayBuffer>

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const label = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))

function requireBytes(ok: boolean) {
  if (!ok) throw new RangeError('Incomplete picture')
}

function turned(bytes: Uint8Array): boolean {
  const view = viewOf(bytes)
  const little = label(bytes, 0, 2) === 'II'
  if ((!little && label(bytes, 0, 2) !== 'MM') || bytes.length < 8 || view.getUint16(2, little) !== 42) return false
  const table = view.getUint32(4, little)
  if (table + 2 > bytes.length) return false
  for (let left = view.getUint16(table, little), entry = table + 2; left && entry + 12 <= bytes.length; left--, entry += 12) {
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little) > 1
  }
  return false
}

function scanEnd(bytes: Uint8Array, start: number) {
  let at = start
  while (at < bytes.length) {
    if (bytes[at++] !== 255) continue
    const marker = at - 1
    while (bytes[at] === 255) at++
    const code = bytes[at++]!
    if (code !== 0 && !(code >= 0xd0 && code <= 0xd7)) return marker
  }
  return at
}

function* segments(bytes: Uint8Array) {
  const view = viewOf(bytes)
  let at = 2
  while (at < bytes.length) {
    const start = at
    requireBytes(bytes[at++] === 255)
    while (bytes[at] === 255) at++
    const code = view.getUint8(at++)
    if (code === 0xd9) {
      yield { code, start, at, end: at }
      return
    }
    requireBytes(code >= 0xc0 && code < 0xff && !(code >= 0xd0 && code <= 0xd8))
    const length = view.getUint16(at)
    const end = code === 0xda ? scanEnd(bytes, at + length) : at + length
    requireBytes(length >= 2 && end <= bytes.length)
    yield { code, start, at: at + 2, end }
    at = end
  }
}

function turnedApp(bytes: Uint8Array) {
  return label(bytes, 0, 6) === 'Exif\0\0' && turned(bytes.subarray(6))
}

export function turnedJpeg(bytes: Uint8Array): boolean {
  try {
    for (const { code, at, end } of segments(bytes)) {
      if (code === 0xe1 && turnedApp(bytes.subarray(at, end))) return true
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  return false
}

function jpeg(bytes: Bytes) {
  let to = 2
  let rotate = false
  let frame = false
  let scanned = false
  for (const { code, start, at, end } of segments(bytes)) {
    const data = bytes.subarray(at, end)
    if (code === 0xe1 && turnedApp(data)) rotate = true
    if (code >= 0xc0 && code <= 0xcf && code !== 0xc4 && code !== 0xc8 && code !== 0xcc) frame = true
    if (code === 0xda) {
      requireBytes(frame)
      scanned = true
    }
    if (code === 0xe0 && data.length >= 14 && label(data, 0, 5) === 'JFIF\0') {
      viewOf(bytes).setUint16(at - 2, 16)
      bytes.fill(0, at + 12, at + 14)
      bytes.copyWithin(to, start, at + 14)
      to += at + 14 - start
      continue
    }
    if (code >= 0xe0 || code === 0xc8) {
      const profile = code === 0xe2 && data.length >= 14 && label(data, 0, 12) === 'ICC_PROFILE\0'
      const adobe = code === 0xee && data.length === 12 && label(data, 0, 5) === 'Adobe'
      if (!profile && !adobe) continue
    }
    bytes.copyWithin(to, start, end)
    to += end - start
    if (code === 0xd9 && scanned) return { data: bytes.subarray(0, to), rotate }
  }
  throw new RangeError('Incomplete JPEG')
}

const pngChunks = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'bKGD', 'sBIT', 'pHYs', 'iCCP', 'sRGB', 'gAMA', 'cHRM', 'cICP', 'mDCV', 'cLLI', 'acTL', 'fcTL', 'fdAT'])

function png(bytes: Bytes) {
  const view = viewOf(bytes)
  requireBytes(view.getUint32(4) === 0x0d0a1a0a)
  let to = 8
  let rotate = false
  let pixels = false
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at)
    const end = at + 12 + length
    const name = label(bytes, at + 4, 4)
    requireBytes(end <= bytes.length && (at === 8 ? name === 'IHDR' && length === 13 : name !== 'IHDR'))
    if (name === 'eXIf' && turned(bytes.subarray(at + 8, end - 4))) rotate = true
    if (name === 'IDAT') pixels = true
    if (pngChunks.has(name)) {
      bytes.copyWithin(to, at, end)
      to += end - at
    } else requireBytes(/^[a-z][A-Za-z]{3}$/.test(name))
    if (name === 'IEND') {
      requireBytes(pixels && length === 0)
      return { data: bytes.subarray(0, to), rotate }
    }
    at = end
  }
  throw new RangeError('Incomplete PNG')
}

const paletteSize = (flags: number) => flags & 128 ? 3 << ((flags & 7) + 1) : 0

function gif(bytes: Bytes) {
  requireBytes(/^GIF8[79]a$/.test(label(bytes, 0, 6)))
  const view = viewOf(bytes)
  let at = 13 + paletteSize(view.getUint8(10))
  let to = at
  let frame = false
  while (at <= bytes.length) {
    const start = at
    const block = bytes[at++]
    if (frame && block !== 0x2c && block !== 0x21) {
      const data = to < bytes.length ? bytes.subarray(0, to + 1) : new Uint8Array(to + 1)
      if (to === bytes.length) data.set(bytes)
      data[to] = 0x3b
      return { data, rotate: false }
    }
    let keep = true
    let loopEnd = 0
    if (block === 0x2c) {
      frame = true
      at += 10 + paletteSize(view.getUint8(at + 8))
    } else {
      requireBytes(block === 0x21)
      const extension = view.getUint8(at++)
      if (extension === 0xf9) requireBytes(bytes[at] === 4 && bytes[at + 5] === 0)
      keep = extension === 0xf9
      if (extension === 0xff && bytes[at] === 11) {
        const name = label(bytes, at + 1, 11)
        keep = name === 'ICCRGBG1012'
        if ((name === 'NETSCAPE2.0' || name === 'ANIMEXTS1.0') && bytes[at + 12] === 3 && bytes[at + 13] === 1) loopEnd = at + 16
      }
    }
    while (view.getUint8(at)) at += 1 + bytes[at]!
    at++
    if (keep || loopEnd) {
      const end = loopEnd ? loopEnd + 1 : at
      if (loopEnd) bytes[loopEnd] = 0
      bytes.copyWithin(to, start, end)
      to += end - start
    }
  }
  throw new RangeError('Incomplete GIF')
}

export const pictureData = { jpg: jpeg, png, gif }
