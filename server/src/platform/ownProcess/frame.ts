export const REPLY_FD = 3
export const REQUEST_HEAD_BYTES = 12
export const REPLY_HEAD_BYTES = 8

export function requestHead(job: number, kind: string, size: number): Buffer {
  const length = Buffer.byteLength(kind)
  const head = Buffer.alloc(REQUEST_HEAD_BYTES + length)
  head.writeUInt32LE(job, 0)
  head.writeUInt32LE(length, 4)
  head.writeUInt32LE(size, 8)
  head.write(kind, REQUEST_HEAD_BYTES)
  return head
}

export function readRequest(chunks: readonly Buffer[], held: number, from: number) {
  const head = Buffer.concat(chunks, from)
  const bytes = new Uint8Array(held - from)
  if (bytes.length) {
    let offset = -from
    for (const chunk of chunks) {
      if (offset >= 0) bytes.set(chunk, offset)
      else if (offset + chunk.length > 0) bytes.set(chunk.subarray(-offset))
      offset += chunk.length
    }
  }
  return { job: head.readUInt32LE(0), kind: head.toString('utf8', REQUEST_HEAD_BYTES), bytes }
}
