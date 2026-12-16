import { Worker } from 'node:worker_threads'
import type { Extracted, FileKind } from './text.ts'

export const EXTRACT_LIMITS = { ms: 30_000, heapMb: 512, concurrent: 2 }

const READABLE = new Set<FileKind>(['txt', 'md', 'csv', 'docx', 'pptx', 'xlsx', 'pdf'])
const UNSUPPORTED = new Set<FileKind>(['doc', 'xls', 'ppt', 'other'])

let running = 0
const waiting: Array<() => void> = []

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= EXTRACT_LIMITS.concurrent) await new Promise<void>(resolve => waiting.push(resolve))
  running++
  try {
    return await fn()
  } finally {
    running--
    waiting.shift()?.()
  }
}

function inWorker(kind: FileKind, bytes: Uint8Array, ms: number): Promise<Extracted> {
  return new Promise(resolve => {
    const copy = new Uint8Array(bytes)
    const worker = new Worker(new URL('./extract-worker.ts', import.meta.url), {
      workerData: { kind, bytes: copy },
      transferList: [copy.buffer],
      resourceLimits: { maxOldGenerationSizeMb: EXTRACT_LIMITS.heapMb },
      stdout: true,
      stderr: true,
    })
    worker.stdout.resume()
    worker.stderr.resume()
    let settled = false
    const settle = (result: Extracted) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
      void worker.terminate()
    }
    const timer = setTimeout(() => settle({ status: 'failed', lines: [], truncated: false, reason: 'timeout' }), ms)
    worker.on('message', (result: Extracted) => settle(result))
    worker.on('error', error => settle({ status: 'failed', lines: [], truncated: false, reason: error.message.slice(0, 200) }))
    worker.on('exit', code => settle({ status: 'failed', lines: [], truncated: false, reason: `exit_${code}` }))
  })
}

export function extract(kind: FileKind, bytes: Uint8Array, ms: number = EXTRACT_LIMITS.ms): Promise<Extracted> {
  if (kind === 'img') return Promise.resolve({ status: 'none', lines: [], truncated: false })
  if (UNSUPPORTED.has(kind) || !READABLE.has(kind)) return Promise.resolve({ status: 'unsupported', lines: [], truncated: false })
  return slot(() => inWorker(kind, bytes, ms))
}
