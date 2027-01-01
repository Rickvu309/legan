export const CHANNEL_FD = 3
export const MOST_BYTES = 20_000_000
export const MAX_DECK_BYTES = 800_000
export const MOST_TEXT = 8_000_000
export const MOST_PAINTED = 16_000_000
export const HEAD_BYTES = 9
const NO_BYTES = 255
const PLACES: readonly (readonly string[])[] = [[], ['bytes'], ['reply', 'bytes'], ['reply', 'body'], ['job', 'request', 'body']]

export function overLimit([size, text]: readonly [size: number, text: number], mostText = MOST_TEXT): string | null {
  if (text > mostText) return `over_text_${text}`
  return size > MOST_BYTES ? `over_message_${size}` : null
}

const at = (value: unknown, path: readonly string[]): unknown => path.reduce((inner, name) => (typeof inner === 'object' && inner !== null ? (inner as Record<string, unknown>)[name] : undefined), value)

function placed(value: unknown, [name, ...inner]: readonly string[], bytes: Uint8Array | null): unknown {
  if (name === undefined) return bytes
  if (typeof value !== 'object' || value === null) throw new TypeError('No place for these bytes.')
  return { ...value, [name]: placed((value as Record<string, unknown>)[name], inner, bytes) }
}

export const sizesOf = (frame: Buffer): [size: number, text: number] => [frame.readUInt32LE(0), frame.readUInt32LE(4)]

export function framed(message: unknown): Buffer {
  const place = PLACES.findIndex(path => at(message, path) instanceof Uint8Array)
  const path = PLACES[place]
  const bytes = path ? (at(message, path) as Uint8Array) : new Uint8Array()
  const text = JSON.stringify(path ? placed(message, path, null) : message)
  const size = Buffer.byteLength(text)
  const frame = Buffer.allocUnsafeSlow(HEAD_BYTES + size + bytes.byteLength)
  frame.writeUInt32LE(size + bytes.byteLength, 0)
  frame.writeUInt32LE(size, 4)
  frame.writeUInt8(path ? place : NO_BYTES, 8)
  frame.write(text, HEAD_BYTES)
  frame.set(bytes, HEAD_BYTES + size)
  return frame
}

function readBody(head: Buffer, body: Buffer): { message: unknown } | null {
  const size = head.readUInt32LE(4)
  const place = head.readUInt8(8)
  const path = PLACES[place]
  if (!path && (place !== NO_BYTES || size !== body.length)) return null
  try {
    const message: unknown = JSON.parse(body.toString('utf8', 0, size))
    return { message: path ? placed(message, path, new Uint8Array(body.buffer, body.byteOffset + size, body.length - size)) : message }
  } catch {
    return null
  }
}

export function createReader(heard: (message: unknown, text: number) => void, broken: (reason: string) => void, tooMuch: (text: number) => string | null = () => null, mostText: () => number = () => MOST_TEXT): { take: (chunk: Buffer) => void; held: () => number } {
  const head = Buffer.alloc(HEAD_BYTES)
  let body: Buffer | null = null
  let held = 0
  let isBroken = false

  const stop = (reason = 'broken_message') => {
    isBroken = true
    body = null
    broken(reason)
  }

  const take = (chunk: Buffer) => {
    let from = 0
    while (from < chunk.length) {
      if (isBroken) return
      const into = body ?? head
      const copied = chunk.copy(into, held, from)
      from += copied
      held += copied
      if (held < into.length) return
      held = 0
      if (!body) {
        const [size, text] = sizesOf(head)
        if (!text || text > size) return stop()
        const over = overLimit([size, text], mostText()) ?? tooMuch(text)
        if (over) return stop(over)
        body = Buffer.allocUnsafeSlow(size)
        continue
      }
      const read = readBody(head, body)
      body = null
      if (!read) return stop()
      heard(read.message, sizesOf(head)[1])
    }
  }

  return { take, held: () => body?.length ?? 0 }
}
