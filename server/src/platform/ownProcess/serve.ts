import './offline.ts'
import { createWriteStream } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { REPLY_FD, REPLY_HEAD_BYTES, REQUEST_HEAD_BYTES } from './frame.ts'

type Served<T> = { thread: URL; heapMb: number; isAnswer: (message: unknown) => message is T; failed: (reason: string, code: string | null) => T; write: (answer: T) => Buffer }

export function serve<T>({ thread, heapMb, isAnswer, failed, write }: Served<T>): void {
  const reply = createWriteStream('', { fd: REPLY_FD })
  let worker: Worker | null = null
  let job: number | null = null
  let chunks: Buffer[] = []
  let held = 0

  function send(answer: T) {
    if (job === null) return
    const body = write(answer)
    const head = Buffer.alloc(REPLY_HEAD_BYTES)
    head.writeUInt32LE(job, 0)
    head.writeUInt32LE(body.length, 4)
    job = null
    reply.write(head)
    reply.write(body)
  }

  function started(): Worker {
    if (worker) return worker
    const made = new Worker(thread, { resourceLimits: { maxOldGenerationSizeMb: heapMb } })
    const end = (reason: string, code: string | null = null) => {
      if (worker !== made) return
      worker = null
      send(failed(reason.slice(0, 200), code))
    }
    made.on('message', (message: unknown) => {
      if (isAnswer(message)) send(message)
    })
    made.on('error', error => end(error.message, 'code' in error && typeof error.code === 'string' ? error.code : null))
    made.on('exit', code => end(`exit_${code}`))
    worker = made
    return made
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
    job = all.readUInt32LE(0)
    const bytes = new Uint8Array(all.subarray(from))
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    started().postMessage({ kind: all.toString('utf8', REQUEST_HEAD_BYTES, from), bytes }, [bytes.buffer])
  })
  process.stdin.on('close', () => process.kill(process.pid, 'SIGKILL'))
}
