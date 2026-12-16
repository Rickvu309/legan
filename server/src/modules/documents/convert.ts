import { Worker } from 'node:worker_threads'
import type { ExportedFile } from './files.ts'
import { CONVERT_LIMITS } from './limits.ts'
import type { DocumentBody, Result, Slide } from './model.ts'

export type ConvertJob =
  | { op: 'readReport'; text: string; previous: DocumentBody; by: string }
  | { op: 'writeReport'; body: DocumentBody }
  | { op: 'docx'; title: string; body: DocumentBody; at: string }
  | { op: 'pptx'; title: string; slides: Slide[]; at: string }

export type ConvertReply =
  | { op: 'readReport'; result: Result<DocumentBody> }
  | { op: 'writeReport'; text: string }
  | { op: 'file'; file: ExportedFile }
  | { op: 'failed'; reason: string }

export class ConvertError extends Error {
  readonly reason: string
  constructor(reason: string) {
    super(`Conversion failed: ${reason}`)
    this.name = 'ConvertError'
    this.reason = reason
  }
}

let running = 0
const waiting: Array<() => void> = []

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= CONVERT_LIMITS.concurrent) await new Promise<void>(resolve => waiting.push(resolve))
  running++
  try {
    return await fn()
  } finally {
    running--
    waiting.shift()?.()
  }
}

function inWorker(job: ConvertJob, ms: number): Promise<ConvertReply> {
  return new Promise(resolve => {
    const worker = new Worker(new URL('./convert-worker.ts', import.meta.url), {
      workerData: job,
      resourceLimits: { maxOldGenerationSizeMb: CONVERT_LIMITS.heapMb },
      stdout: true,
      stderr: true,
    })
    worker.stdout.resume()
    worker.stderr.resume()
    let settled = false
    const settle = (reply: ConvertReply) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(reply)
      void worker.terminate()
    }
    const timer = setTimeout(() => settle({ op: 'failed', reason: 'timeout' }), ms)
    worker.on('message', (reply: ConvertReply) => settle(reply))
    worker.on('error', error => settle({ op: 'failed', reason: error.message.slice(0, 200) }))
    worker.on('exit', code => settle({ op: 'failed', reason: `exit_${code}` }))
  })
}

async function convert(job: ConvertJob): Promise<ConvertReply> {
  const reply = await slot(() => inWorker(job, CONVERT_LIMITS.ms))
  if (reply.op === 'failed') throw new ConvertError(reply.reason)
  return reply
}

export async function readReport(text: string, previous: DocumentBody, by: string): Promise<Result<DocumentBody>> {
  const reply = await convert({ op: 'readReport', text, previous, by })
  if (reply.op !== 'readReport') throw new ConvertError('unexpected_reply')
  return reply.result
}

export async function writeReport(body: DocumentBody): Promise<string> {
  const reply = await convert({ op: 'writeReport', body })
  if (reply.op !== 'writeReport') throw new ConvertError('unexpected_reply')
  return reply.text
}

export async function exportFile(job: Extract<ConvertJob, { op: 'docx' | 'pptx' }>): Promise<ExportedFile> {
  const reply = await convert(job)
  if (reply.op !== 'file') throw new ConvertError('unexpected_reply')
  return { ...reply.file, bytes: new Uint8Array(reply.file.bytes) }
}
