import './offline.ts'
import { createWriteStream } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { READER_HEAP_MB, REPLY_FD, isExtracted, type Extracted } from './text.ts'

const reply = createWriteStream('', { fd: REPLY_FD })
let worker: Worker | null = null
let chunks: Buffer[] = []
let held = 0

const failed = (reason: string): Extracted => ({ status: 'failed', lines: [], truncated: false, reason: reason.slice(0, 200) })

function send(result: Extracted) {
  const body = Buffer.from(JSON.stringify(result))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(body.length)
  reply.write(size)
  reply.write(body)
}

function reader(): Worker {
  if (worker) return worker
  const made = new Worker(new URL('./extract-worker.ts', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: READER_HEAP_MB } })
  const end = (reason: string) => {
    if (worker !== made) return
    worker = null
    send(failed(reason))
  }
  made.on('message', (message: unknown) => {
    if (isExtracted(message)) send(message)
  })
  made.on('error', error => end(error.message))
  made.on('exit', code => end(`exit_${code}`))
  worker = made
  return made
}

process.stdin.on('data', (chunk: Buffer) => {
  chunks.push(chunk)
  held += chunk.length
  if (held < 8) return
  if ((chunks[0]?.length ?? 0) < 8) chunks = [Buffer.concat(chunks)]
  const kindSize = chunks[0]?.readUInt32LE(0) ?? 0
  const size = chunks[0]?.readUInt32LE(4) ?? 0
  if (held < 8 + kindSize + size) return
  const all = Buffer.concat(chunks)
  chunks = []
  held = 0
  const bytes = new Uint8Array(all.subarray(8 + kindSize))
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  reader().postMessage({ kind: all.toString('utf8', 8, 8 + kindSize), bytes }, [bytes.buffer])
})
process.stdin.on('close', () => process.kill(process.pid, 'SIGKILL'))
