import { spawn, type ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import type { Socket } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REPLY_FD, isExtracted, type Extracted, type FileKind } from './text.ts'

export const EXTRACT_LIMITS = { ms: 15_000, memoryMb: 1_024, replyBytes: 24 * 1024 * 1024, concurrent: 2 }

const IDLE_MS = 30_000
const MEMORY_CHECK_MS = 200
const READABLE = new Set<FileKind>(['txt', 'md', 'csv', 'docx', 'pptx', 'xlsx', 'pdf'])
const UNSUPPORTED = new Set<FileKind>(['doc', 'xls', 'ppt', 'other'])

const HERE = import.meta.dirname
const PACKAGE = realpathSync(fileURLToPath(import.meta.resolve('unpdf')))
const MODULES = PACKAGE.slice(0, PACKAGE.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length)
const MAY_READ = [HERE, resolve(HERE, '../../platform/whole.ts'), MODULES, join(dirname(MODULES), 'package.json')]
export const READER_ARGS: readonly string[] = ['--permission', '--allow-worker', ...MAY_READ.map(path => `--allow-fs-read=${path}`), join(HERE, 'extract-process.ts')]

export function needsBytes(kind: FileKind): boolean {
  return READABLE.has(kind)
}

type QueuedExtract = { kind: FileKind; bytes: Uint8Array; ms: number; resolve: (result: Extracted) => void }
type Reader = {
  process: ChildProcess
  input: Socket
  output: Socket
  idleTimer: NodeJS.Timeout | undefined
  active: { timer: NodeJS.Timeout; resolve: (result: Extracted) => void; chunks: Buffer[]; held: number } | null
  dead: boolean
}

const idle: Reader[] = []
const queue: QueuedExtract[] = []
let total = 0

const failed = (reason: string): Extracted => ({ status: 'failed', lines: [], truncated: false, reason: reason.slice(0, 200) })

async function memoryMb(pid: number): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  return Number(/RssAnon:\s+(\d+)/.exec(status)?.[1] ?? 0) / 1024
}

function endReader(reader: Reader, reason: string) {
  if (reader.active) finishJob(reader, failed(reason), false)
  if (reader.dead) return
  reader.dead = true
  clearTimeout(reader.idleTimer)
  const at = idle.indexOf(reader)
  if (at >= 0) idle.splice(at, 1)
  reader.process.kill('SIGKILL')
}

function finishJob(reader: Reader, result: Extracted, keep: boolean) {
  const active = reader.active
  if (!active) return
  reader.active = null
  clearTimeout(active.timer)
  active.resolve(result)
  if (!keep) {
    endReader(reader, '')
    return
  }
  const next = queue.shift()
  if (next) {
    dispatch(reader, next)
    return
  }
  hold(reader, false)
  reader.idleTimer = setTimeout(() => endReader(reader, 'idle'), IDLE_MS)
  reader.idleTimer.unref()
  idle.push(reader)
}

function hold({ process: child, input, output }: Reader, awake: boolean) {
  for (const each of [child, input, output]) {
    if (awake) each.ref()
    else each.unref()
  }
}

function take(reader: Reader, chunk: Buffer) {
  const active = reader.active
  if (!active) return endReader(reader, 'unasked')
  active.chunks.push(chunk)
  active.held += chunk.length
  if (active.held < 4) return
  if ((active.chunks[0]?.length ?? 0) < 4) active.chunks = [Buffer.concat(active.chunks)]
  const size = active.chunks[0]?.readUInt32LE(0) ?? 0
  if (size > EXTRACT_LIMITS.replyBytes) return endReader(reader, 'too_long')
  if (active.held < 4 + size) return
  const result = replyIn(Buffer.concat(active.chunks).subarray(4))
  finishJob(reader, result ?? failed('unreadable_reply'), result !== null)
}

function replyIn(body: Buffer): Extracted | null {
  try {
    const reply: unknown = JSON.parse(body.toString('utf8'))
    return isExtracted(reply) ? reply : null
  } catch {
    return null
  }
}

function startReader(): Reader {
  const child = spawn(process.execPath, READER_ARGS, { env: {}, stdio: ['pipe', 'ignore', 'ignore', 'pipe'] })
  total++
  const input = child.stdin as Socket
  const output = child.stdio[REPLY_FD] as Socket
  const reader: Reader = { process: child, input, output, idleTimer: undefined, active: null, dead: false }
  let gone = false
  const left = (reason: string) => {
    endReader(reader, reason)
    if (gone) return
    gone = true
    clearInterval(watch)
    total--
    pump()
  }
  const watch = setInterval(() => {
    if (child.pid) void memoryMb(child.pid).then(mb => mb > EXTRACT_LIMITS.memoryMb && endReader(reader, 'memory'))
  }, MEMORY_CHECK_MS)
  watch.unref()
  if (child.pid) writeFile(`/proc/${child.pid}/oom_score_adj`, '1000').catch(() => null)
  input.on('error', () => endReader(reader, 'gone'))
  output.on('error', () => endReader(reader, 'gone'))
  output.on('data', (chunk: Buffer) => take(reader, chunk))
  child.on('error', error => left(error.message))
  child.on('exit', (code, signal) => left(`exit_${code ?? signal}`))
  return reader
}

function dispatch(reader: Reader, { kind, bytes, ms, resolve: done }: QueuedExtract) {
  clearTimeout(reader.idleTimer)
  hold(reader, true)
  reader.active = { timer: setTimeout(() => endReader(reader, 'timeout'), ms), resolve: done, chunks: [], held: 0 }
  const head = Buffer.alloc(8)
  head.writeUInt32LE(kind.length, 0)
  head.writeUInt32LE(bytes.byteLength, 4)
  reader.input.write(Buffer.concat([head, Buffer.from(kind)]))
  reader.input.write(bytes)
}

function pump() {
  while (queue.length > 0) {
    const reader = idle.pop() ?? (total < EXTRACT_LIMITS.concurrent ? startReader() : null)
    const next = reader && queue.shift()
    if (!reader || !next) return
    dispatch(reader, next)
  }
}

export function extract(kind: FileKind, bytes: Uint8Array, ms: number = EXTRACT_LIMITS.ms): Promise<Extracted> {
  if (kind === 'img' || kind === 'video') return Promise.resolve({ status: 'none', lines: [], truncated: false })
  if (UNSUPPORTED.has(kind) || !READABLE.has(kind)) return Promise.resolve({ status: 'unsupported', lines: [], truncated: false })
  return new Promise(done => {
    queue.push({ kind, bytes, ms, resolve: done })
    pump()
  })
}
