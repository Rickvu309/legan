import './offline.ts'
import { createWriteStream } from 'node:fs'
import { REPLY_FD, REPLY_HEAD_BYTES, REQUEST_HEAD_BYTES } from './frame.ts'
import { loadOnly } from './limits.ts'

type Served<T> = { modules?: readonly string[]; answer: (kind: string, bytes: Uint8Array) => Promise<T>; write: (answer: T) => Buffer }

export function serve<T>({ modules, answer, write }: Served<T>): void {
  const reply = createWriteStream('', { fd: REPLY_FD })
  let chunks: Buffer[] = []
  let held = 0
  if (modules) loadOnly(modules)

  async function reach(job: number, kind: string, bytes: Uint8Array) {
    const body = write(await answer(kind, bytes))
    const head = Buffer.alloc(REPLY_HEAD_BYTES)
    head.writeUInt32LE(job, 0)
    head.writeUInt32LE(body.length, 4)
    reply.write(head)
    reply.write(body)
  }

  process.stdin.on('data', (chunk: Buffer) => {
    chunks.push(chunk)
    held += chunk.length
    if (held < REQUEST_HEAD_BYTES) return
    if ((chunks[0]?.length ?? 0) < REQUEST_HEAD_BYTES) chunks = [Buffer.concat(chunks)]
    const kindSize = chunks[0]?.readUInt32LE(4) ?? 0
    const size = chunks[0]?.readUInt32LE(8) ?? 0
    const from = REQUEST_HEAD_BYTES + kindSize
    if (held < from + size) return
    const all = Buffer.concat(chunks)
    chunks = []
    held = 0
    void reach(all.readUInt32LE(0), all.toString('utf8', REQUEST_HEAD_BYTES, from), new Uint8Array(all.subarray(from)))
  })
  process.stdin.on('close', () => process.kill(process.pid, 'SIGKILL'))
}
