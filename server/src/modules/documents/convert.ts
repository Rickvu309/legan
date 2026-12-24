import { Worker } from 'node:worker_threads'
import type { ExportedFile } from './files.ts'
import { CONVERT_LIMITS } from './limits.ts'
import type { DocumentBody, Result, Slide } from './model.ts'
import type { DocxTemplate } from './docxLayout.ts'

export type ConvertJob =
  | { op: 'readReport'; text: string; previous: DocumentBody; by: string | null }
  | { op: 'writeReport'; body: DocumentBody }
  | { op: 'docx'; title: string; project?: string | null; body: DocumentBody; template: DocxTemplate | null; at: string }
  | { op: 'pdf'; title: string; project?: string | null; body: DocumentBody; template: DocxTemplate | null; at: string }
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

const IDLE_MS = 30_000
const REPLIES: ReadonlySet<unknown> = new Set(Object.keys({ readReport: true, writeReport: true, file: true, failed: true } satisfies Record<ConvertReply['op'], true>))

type QueuedJob = { job: ConvertJob; ms: number; resolve: (reply: ConvertReply) => void }
type PoolWorker = {
  worker: Worker
  idleTimer: NodeJS.Timeout | undefined
  active: { timer: NodeJS.Timeout; resolve: (reply: ConvertReply) => void } | null
  dead: boolean
}

const idle: PoolWorker[] = []
const queue: QueuedJob[] = []
let totalWorkers = 0

function isReply(message: unknown): message is ConvertReply {
  return typeof message === 'object' && message !== null && 'op' in message && REPLIES.has(message.op)
}

function destroyWorker(entry: PoolWorker) {
  if (entry.dead) return
  entry.dead = true
  clearTimeout(entry.idleTimer)
  const idx = idle.indexOf(entry)
  if (idx >= 0) idle.splice(idx, 1)
  totalWorkers--
  void entry.worker.terminate()
}

function finishJob(entry: PoolWorker, reply: ConvertReply, keepAlive: boolean) {
  const active = entry.active
  if (!active) return
  entry.active = null
  clearTimeout(active.timer)
  active.resolve(reply)
  if (!keepAlive || entry.dead) {
    destroyWorker(entry)
    pump()
    return
  }
  const next = queue.shift()
  if (next) {
    dispatch(entry, next)
    return
  }
  entry.worker.unref()
  entry.idleTimer = setTimeout(() => destroyWorker(entry), IDLE_MS)
  entry.idleTimer.unref()
  idle.push(entry)
}

function spawnWorker(): PoolWorker {
  const worker = new Worker(new URL('./convert-worker.ts', import.meta.url), {
    resourceLimits: { maxOldGenerationSizeMb: CONVERT_LIMITS.heapMb },
  })
  totalWorkers++
  const entry: PoolWorker = { worker, idleTimer: undefined, active: null, dead: false }
  worker.on('message', (message: unknown) => {
    if (isReply(message)) finishJob(entry, message, true)
  })
  worker.on('error', error => {
    if (entry.active) finishJob(entry, { op: 'failed', reason: error.message.slice(0, 200) }, false)
    else destroyWorker(entry)
  })
  worker.on('exit', code => {
    if (entry.active) finishJob(entry, { op: 'failed', reason: `exit_${code}` }, false)
    else destroyWorker(entry)
  })
  return entry
}

function dispatch(entry: PoolWorker, item: QueuedJob) {
  clearTimeout(entry.idleTimer)
  entry.idleTimer = undefined
  entry.worker.ref()
  const timer = setTimeout(() => finishJob(entry, { op: 'failed', reason: 'timeout' }, false), item.ms)
  entry.active = { timer, resolve: item.resolve }
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  entry.worker.postMessage(item.job)
}

function pump() {
  while (queue.length > 0) {
    const reusable = idle.pop()
    if (reusable) {
      const next = queue.shift()
      if (next) dispatch(reusable, next)
      continue
    }
    if (totalWorkers >= CONVERT_LIMITS.concurrent) return
    const next = queue.shift()
    if (next) dispatch(spawnWorker(), next)
  }
}

function inWorker(job: ConvertJob, ms: number): Promise<ConvertReply> {
  return new Promise(resolve => {
    queue.push({ job, ms, resolve })
    pump()
  })
}

async function convert(job: ConvertJob): Promise<ConvertReply> {
  const reply = await inWorker(job, CONVERT_LIMITS.ms)
  if (reply.op === 'failed') throw new ConvertError(reply.reason)
  return reply
}

export async function readReport(text: string, previous: DocumentBody, by: string | null): Promise<Result<DocumentBody>> {
  const reply = await convert({ op: 'readReport', text, previous, by })
  if (reply.op !== 'readReport') throw new ConvertError('unexpected_reply')
  return reply.result
}

export async function writeReport(body: DocumentBody): Promise<string> {
  const reply = await convert({ op: 'writeReport', body })
  if (reply.op !== 'writeReport') throw new ConvertError('unexpected_reply')
  return reply.text
}

export async function exportFile(job: Extract<ConvertJob, { op: 'docx' | 'pdf' | 'pptx' }>): Promise<ExportedFile> {
  const reply = await convert(job)
  if (reply.op !== 'file') throw new ConvertError('unexpected_reply')
  return { ...reply.file, bytes: new Uint8Array(reply.file.bytes) }
}
