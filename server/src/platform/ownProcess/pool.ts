import { spawn, type ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import type { Socket } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REPLY_FD, REPLY_HEAD_BYTES, REQUEST_HEAD_BYTES } from './frame.ts'

type PoolLimits = { ms: number; memoryMb: number; replyBytes: number; concurrent: number; dataMb?: number }
type Program<T> = { args: readonly string[]; home: { cwd: string; env: Record<string, string> }; limits: PoolLimits; read: (body: Buffer) => T | null; once?: boolean }
export type Ran<T> = { answer: T } | { ended: string; lastMb: number }
type Run<T> = (kind: string, bytes: Uint8Array, ms?: number) => Promise<Ran<T>>

const IDLE_MS = 30_000
const MEMORY_CHECK_MS = 200
const THREADS_OF_NODE = 4
const MAX_JOB = 2 ** 32
const HERE = import.meta.dirname

type Job<T> = { kind: string; bytes: Uint8Array; ms: number; resolve: (ran: Ran<T>) => void }
type Worker<T> = {
  process: ChildProcess
  input: Socket
  output: Socket
  idleTimer: NodeJS.Timeout | undefined
  active: { job: number; timer: NodeJS.Timeout; resolve: (ran: Ran<T>) => void; chunks: Buffer[]; held: number } | null
  lastMb: number
  dead: boolean
}

export function confined(program: string, installed: string, options: readonly string[]): string[] {
  const own = dirname(program)
  const found = realpathSync(fileURLToPath(installed))
  const modules = found.slice(0, found.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length)
  const mayRead = [own, HERE, resolve(HERE, '../whole.ts'), modules, join(dirname(modules), 'package.json')]
  return ['--permission', '--no-experimental-sqlite', ...options, ...mayRead.map(path => `--allow-fs-read=${path}`), program]
}

async function memoryMb(pid: number): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  return Number(/RssAnon:\s+(\d+)/.exec(status)?.[1] ?? 0) / 1024
}

const UNDER_LIMIT = 'ulimit -d "$0" && { [ "$1" = 0 ] || { ulimit -S -t "$1" && ulimit -H -t "$(($1 + 1))"; }; } && { /usr/bin/prlimit --pid $$ --core=1:1 || [ "$(ulimit -H -c)" = 0 ]; } || exit 126; shift; unset PWD OLDPWD SHLVL _; exec "$@"'

const NOT_FOUND_BY_SHELL: ReadonlySet<number | null> = new Set([126, 127])

function commandOf(args: readonly string[], dataMb: number | undefined, seconds: number): [string, readonly string[]] {
  if (dataMb === undefined || process.platform !== 'linux') return [process.execPath, args]
  return ['/bin/sh', ['-c', UNDER_LIMIT, String(dataMb * 1024), String(seconds), process.execPath, ...args]]
}

function hold({ process: child, input, output }: Pick<Worker<unknown>, 'process' | 'input' | 'output'>, awake: boolean) {
  for (const each of [child, input, output]) {
    if (awake) each.ref()
    else each.unref()
  }
}

export function createPool<T>({ args, home, limits, read, once = false }: Program<T>): Run<T> {
  const idle: Worker<T>[] = []
  const queue: Job<T>[] = []
  let total = 0
  let jobs = 0

  function retire(worker: Worker<T>) {
    if (worker.dead) return
    worker.dead = true
    clearTimeout(worker.idleTimer)
    const at = idle.indexOf(worker)
    if (at >= 0) idle.splice(at, 1)
    worker.process.kill('SIGKILL')
  }

  function end(worker: Worker<T>, reason: string) {
    if (worker.active) finish(worker, { ended: reason, lastMb: worker.lastMb }, false)
    retire(worker)
  }

  function finish(worker: Worker<T>, ran: Ran<T>, keep: boolean) {
    const active = worker.active
    if (!active) return
    worker.active = null
    clearTimeout(active.timer)
    active.resolve(ran)
    if (!keep || worker.dead) {
      retire(worker)
      return
    }
    const next = queue.shift()
    if (next) {
      dispatch(worker, next)
      return
    }
    hold(worker, false)
    worker.idleTimer = setTimeout(() => end(worker, 'idle'), IDLE_MS)
    worker.idleTimer.unref()
    idle.push(worker)
  }

  function take(worker: Worker<T>, chunk: Buffer) {
    const active = worker.active
    if (!active) return end(worker, 'unasked')
    active.chunks.push(chunk)
    active.held += chunk.length
    if (active.held < REPLY_HEAD_BYTES) return
    if ((active.chunks[0]?.length ?? 0) < REPLY_HEAD_BYTES) active.chunks = [Buffer.concat(active.chunks)]
    if (active.chunks[0]?.readUInt32LE(0) !== active.job) return end(worker, 'other_reply')
    const size = active.chunks[0].readUInt32LE(4)
    if (size > limits.replyBytes) return end(worker, 'too_long')
    if (active.held < REPLY_HEAD_BYTES + size) return
    const answer = active.held === REPLY_HEAD_BYTES + size ? read(Buffer.concat(active.chunks).subarray(REPLY_HEAD_BYTES)) : null
    finish(worker, answer === null ? { ended: 'unreadable_reply', lastMb: worker.lastMb } : { answer }, answer !== null && !once)
  }

  function start(): ChildProcess | null {
    try {
      const [command, given] = commandOf(args, limits.dataMb, once ? Math.ceil(limits.ms / 1000) * THREADS_OF_NODE : 0)
      const child = spawn(command, given, { ...home, stdio: ['pipe', 'ignore', 'ignore', 'pipe'] })
      child.on('error', () => null)
      if (child.pid) return child
      for (const each of child.stdio ?? []) each?.destroy()
    } catch {
      return null
    }
    return null
  }

  function startWorker(): Worker<T> | null {
    const child = start()
    if (!child) return null
    total++
    const input = child.stdin as Socket
    const output = child.stdio[REPLY_FD] as Socket
    const worker: Worker<T> = { process: child, input, output, idleTimer: undefined, active: null, lastMb: 0, dead: false }
    const look = async (pid: number) => {
      const mb = await memoryMb(pid)
      worker.lastMb = Math.max(worker.lastMb, mb)
      if (mb > limits.memoryMb) end(worker, 'memory')
    }
    const watch = setInterval(() => {
      if (child.pid) void look(child.pid)
    }, MEMORY_CHECK_MS)
    watch.unref()
    if (child.pid) writeFile(`/proc/${child.pid}/oom_score_adj`, '1000').catch(() => null)
    input.on('error', () => retire(worker))
    output.on('error', () => retire(worker))
    output.on('data', (chunk: Buffer) => take(worker, chunk))
    child.on('error', error => end(worker, error.message))
    child.on('exit', (code, signal) => {
      end(worker, NOT_FOUND_BY_SHELL.has(code) ? 'not_started' : `exit_${code ?? signal}`)
      clearInterval(watch)
      total--
      pump()
    })
    return worker
  }

  function dispatch(worker: Worker<T>, { kind, bytes, ms, resolve: done }: Job<T>) {
    clearTimeout(worker.idleTimer)
    hold(worker, true)
    worker.lastMb = 0
    const job = (jobs = (jobs + 1) % MAX_JOB)
    worker.active = { job, timer: setTimeout(() => end(worker, 'timeout'), ms), resolve: done, chunks: [], held: 0 }
    const text = Buffer.from(kind)
    const head = Buffer.alloc(REQUEST_HEAD_BYTES)
    head.writeUInt32LE(job, 0)
    head.writeUInt32LE(text.length, 4)
    head.writeUInt32LE(bytes.byteLength, 8)
    worker.input.write(Buffer.concat([head, text]))
    worker.input.write(bytes)
  }

  function pump() {
    while (queue.length > 0) {
      const rested = idle.pop()
      if (!rested && total >= limits.concurrent) return
      const worker = rested ?? startWorker()
      const next = queue.shift()
      if (!next) return
      if (worker) dispatch(worker, next)
      else next.resolve({ ended: 'not_started', lastMb: 0 })
    }
  }

  return (kind, bytes, ms = limits.ms) => new Promise(done => {
    queue.push({ kind, bytes, ms, resolve: done })
    pump()
  })
}
