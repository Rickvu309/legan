import { spawn, type ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import type { Socket } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REPLY_FD, REPLY_HEAD_BYTES, REQUEST_HEAD_BYTES } from './frame.ts'

type PoolLimits = { ms: number; memoryMb: number; replyBytes: number; dataMb?: number; spareMs?: number }
type Program<T> = { args: readonly string[]; home: { cwd: string; env: Record<string, string> }; limits: PoolLimits; read: (body: Buffer) => T | null; stays: () => void }
type End<T> = { answer: T } | { ended: string; lastMb: number }
export type Ran<T> = End<T> & { exited?: Promise<void> }
type Run<T> = (kind: string, bytes: Uint8Array, ms?: number) => Promise<Ran<T>>

const MEMORY_CHECK_MS = 200
const EXIT_MS = 5_000
const THREADS_OF_NODE = 4
const MAX_JOB = 2 ** 32
const GONE_BEFORE_ITS_JOB: ReadonlySet<string> = new Set(['not_started', 'exit_SIGKILL'])
const HERE = import.meta.dirname

type Job<T> = { kind: string; bytes: Uint8Array; ms: number; resolve: (ran: Ran<T>) => void }
type Worker<T> = {
  process: ChildProcess
  exited: Promise<void>
  input: Socket
  output: Socket
  active: { job: number; timer: NodeJS.Timeout; resolve: (ran: Ran<T>) => void; chunks: Buffer[]; held: number } | null
  lastMb: number
  dead: boolean
}

export function confined(program: string, installed: string, heapMb: number): string[] {
  const own = dirname(program)
  const found = realpathSync(fileURLToPath(installed))
  const modules = found.slice(0, found.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length)
  const mayRead = [own, HERE, resolve(HERE, '../whole.ts'), modules, join(dirname(modules), 'package.json')]
  return ['--permission', '--no-experimental-sqlite', `--max-old-space-size=${heapMb}`, ...mayRead.map(path => `--allow-fs-read=${path}`), program]
}

async function memoryMb(pid: number): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  return Number(/RssAnon:\s+(\d+)/.exec(status)?.[1] ?? 0) / 1024
}

const UNDER_LIMIT = 'ulimit -d "$0" && ulimit -S -t "$1" && ulimit -H -t "$(($1 + 1))" && { /usr/bin/prlimit --pid $$ --core=1:1 || [ "$(ulimit -H -c)" = 0 ]; } || exit 126; shift; unset PWD OLDPWD SHLVL _; exec "$@"'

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

export function createPool<T>({ args, home, limits, read, stays }: Program<T>): Run<T> {
  let jobs = 0
  let spare: Worker<T> | null = null
  let spareTimer: NodeJS.Timeout | undefined

  function keepSpare() {
    if (!limits.spareMs || spare) return
    const worker = startWorker()
    if (!worker) return
    spare = worker
    hold(worker, false)
    spareTimer = setTimeout(() => retire(worker), limits.spareMs)
    spareTimer.unref()
  }

  function takeSpare(): Worker<T> | null {
    const worker = spare
    if (!worker) return null
    leaveSpare()
    hold(worker, true)
    return worker
  }

  function leaveSpare() {
    spare = null
    clearTimeout(spareTimer)
  }

  function retire(worker: Worker<T>) {
    if (worker.dead) return
    worker.dead = true
    if (worker === spare) leaveSpare()
    worker.process.kill('SIGKILL')
  }

  function end(worker: Worker<T>, reason: string) {
    finish(worker, { ended: reason, lastMb: worker.lastMb })
    retire(worker)
  }

  function finish(worker: Worker<T>, ran: End<T>) {
    const active = worker.active
    if (!active) return
    worker.active = null
    clearTimeout(active.timer)
    retire(worker)
    const { exited } = worker
    if ('answer' in ran) void exited.then(keepSpare)
    const answer = () => active.resolve({ ...ran, exited })
    const late = setTimeout(() => {
      stays()
      answer()
    }, EXIT_MS)
    void exited.then(() => clearTimeout(late)).then(answer)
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
    finish(worker, answer === null ? { ended: 'unreadable_reply', lastMb: worker.lastMb } : { answer })
  }

  function start(): ChildProcess | null {
    try {
      const [command, given] = commandOf(args, limits.dataMb, Math.ceil(limits.ms / 1000) * THREADS_OF_NODE)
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
    const input = child.stdin as Socket
    const output = child.stdio[REPLY_FD] as Socket
    const { promise: exited, resolve: exit } = Promise.withResolvers<void>()
    const worker: Worker<T> = { process: child, exited, input, output, active: null, lastMb: 0, dead: false }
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
      exit()
    })
    return worker
  }

  const runIn = (worker: Worker<T>, job: Omit<Job<T>, 'resolve'>) => new Promise<Ran<T>>(done => dispatch(worker, { ...job, resolve: done }))

  function dispatch(worker: Worker<T>, { kind, bytes, ms, resolve: done }: Job<T>) {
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

  return async (kind, bytes, ms = limits.ms) => {
    const job = { kind, bytes, ms }
    const waiting = takeSpare()
    const ran = waiting && (await runIn(waiting, job))
    if (ran && !('ended' in ran && GONE_BEFORE_ITS_JOB.has(ran.ended))) return ran
    const worker = startWorker()
    return worker ? runIn(worker, job) : { ended: 'not_started', lastMb: 0 }
  }
}
