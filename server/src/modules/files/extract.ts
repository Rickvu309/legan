import { Worker } from 'node:worker_threads'
import type { Extracted, FileKind, TextStatus } from './text.ts'

export const EXTRACT_LIMITS = { ms: 30_000, heapMb: 512, concurrent: 2 }

const IDLE_MS = 30_000
const READABLE = new Set<FileKind>(['txt', 'md', 'csv', 'docx', 'pptx', 'xlsx', 'pdf'])
const UNSUPPORTED = new Set<FileKind>(['doc', 'xls', 'ppt', 'other'])
const STATUSES: ReadonlySet<unknown> = new Set(Object.keys({ ok: true, none: true, unsupported: true, failed: true } satisfies Record<TextStatus, true>))

export function needsBytes(kind: FileKind): boolean {
  return READABLE.has(kind)
}

type QueuedExtract = { kind: FileKind; bytes: Uint8Array; ms: number; resolve: (result: Extracted) => void }
type PoolWorker = {
  worker: Worker
  idleTimer: NodeJS.Timeout | undefined
  active: { timer: NodeJS.Timeout; resolve: (result: Extracted) => void } | null
  dead: boolean
}

const idle: PoolWorker[] = []
const queue: QueuedExtract[] = []
let totalWorkers = 0

function isExtracted(message: unknown): message is Extracted {
  return typeof message === 'object' && message !== null
    && 'status' in message && STATUSES.has(message.status)
    && 'lines' in message && Array.isArray(message.lines)
    && 'truncated' in message && typeof message.truncated === 'boolean'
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

function finishJob(entry: PoolWorker, result: Extracted, keepAlive: boolean) {
  const active = entry.active
  if (!active) return
  entry.active = null
  clearTimeout(active.timer)
  active.resolve(result)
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
  const worker = new Worker(new URL('./extract-worker.ts', import.meta.url), {
    resourceLimits: { maxOldGenerationSizeMb: EXTRACT_LIMITS.heapMb },
  })
  totalWorkers++
  const entry: PoolWorker = { worker, idleTimer: undefined, active: null, dead: false }
  worker.on('message', (message: unknown) => {
    if (isExtracted(message)) finishJob(entry, message, true)
  })
  worker.on('error', error => {
    if (entry.active) finishJob(entry, { status: 'failed', lines: [], truncated: false, reason: error.message.slice(0, 200) }, false)
    else destroyWorker(entry)
  })
  worker.on('exit', code => {
    if (entry.active) finishJob(entry, { status: 'failed', lines: [], truncated: false, reason: `exit_${code}` }, false)
    else destroyWorker(entry)
  })
  return entry
}

function dispatch(entry: PoolWorker, item: QueuedExtract) {
  clearTimeout(entry.idleTimer)
  entry.idleTimer = undefined
  entry.worker.ref()
  const timer = setTimeout(() => finishJob(entry, { status: 'failed', lines: [], truncated: false, reason: 'timeout' }, false), item.ms)
  entry.active = { timer, resolve: item.resolve }
  const copy = new Uint8Array(item.bytes)
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  entry.worker.postMessage({ kind: item.kind, bytes: copy }, [copy.buffer])
}

function pump() {
  while (queue.length > 0) {
    const reusable = idle.pop()
    if (reusable) {
      const next = queue.shift()
      if (next) dispatch(reusable, next)
      continue
    }
    if (totalWorkers >= EXTRACT_LIMITS.concurrent) return
    const next = queue.shift()
    if (next) dispatch(spawnWorker(), next)
  }
}

function inWorker(kind: FileKind, bytes: Uint8Array, ms: number): Promise<Extracted> {
  return new Promise(resolve => {
    queue.push({ kind, bytes, ms, resolve })
    pump()
  })
}

export function extract(kind: FileKind, bytes: Uint8Array, ms: number = EXTRACT_LIMITS.ms): Promise<Extracted> {
  if (kind === 'img' || kind === 'video') return Promise.resolve({ status: 'none', lines: [], truncated: false })
  if (UNSUPPORTED.has(kind) || !READABLE.has(kind)) return Promise.resolve({ status: 'unsupported', lines: [], truncated: false })
  return inWorker(kind, bytes, ms)
}
