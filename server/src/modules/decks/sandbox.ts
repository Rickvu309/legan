import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import type { Socket } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHANNEL_FD, createReader, framed, overLimit, sizesOf } from './wire.ts'

const HERE = import.meta.dirname
const PACKAGE = realpathSync(resolve(dirname(fileURLToPath(import.meta.resolve('legan-deck-engine'))), '../..'))
const MODULES = PACKAGE.slice(0, PACKAGE.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length)
const READABLE = [HERE, PACKAGE, join(MODULES, '@napi-rs'), join(dirname(MODULES), 'package.json')]
export const PAINTER = join(PACKAGE, 'dist/server/picture-child.js')
const CONFINED = new URL('./confined.ts', import.meta.url).href
const V8_THREADS = 2
const IO_THREADS = 2
const MOST_WAITING = 24_000_000
const MOST_IN_A_SECOND = 1_000
const MOST_TEXT_IN_A_SECOND = 16_000_000
const SECOND_MS = 1_000
const CLOSED_MS = 1_000

export type Allowed = { heapMb: number; threads: boolean; first?: string; mostText?: () => number }
export type IsKnown = (message: unknown, text: number) => boolean

const sandboxFlags = ({ heapMb, threads, first }: Allowed): string[] => [
  `--max-old-space-size=${heapMb}`,
  `--v8-pool-size=${V8_THREADS}`,
  '--permission',
  ...READABLE.map(path => `--allow-fs-read=${path}`),
  ...(threads ? ['--allow-worker'] : []),
  '--allow-addons',
  '--no-experimental-sqlite',
  `--import=${CONFINED}`,
  ...(first ? [`--import=${first}`] : []),
]

type Heard = { message: [message: unknown]; error: [error: Error]; exit: [code: number | null, signal: NodeJS.Signals | null] }
type Sent = (error?: Error | null) => void

const systemKind = ({ code }: NodeJS.ErrnoException): string => (code && /^E[A-Z0-9]{2,20}$/.test(code) ? `system_${code}` : 'system_ERROR')

export class Helper extends EventEmitter<Heard> {
  readonly #process
  readonly #input: Socket | null
  readonly #output: Socket | null
  readonly #reads: ReturnType<typeof createReader>
  #isOver = false
  #resting: NodeJS.Timeout | null = null

  constructor(file: string, args: readonly string[], allowed: Allowed, isKnown: IsKnown) {
    super()
    this.#process = spawn(process.execPath, [...sandboxFlags(allowed), file, ...args], { cwd: HERE, detached: true, env: { UV_THREADPOOL_SIZE: String(IO_THREADS) }, stdio: ['pipe', 'ignore', 'ignore', 'pipe'] })
    this.#input = (this.#process.stdin as Socket | null | undefined) ?? null
    this.#output = (this.#process.stdio?.[CHANNEL_FD] as Socket | null | undefined) ?? null
    this.on('error', () => {})
    this.#process.on('error', (error: NodeJS.ErrnoException) => this.#fail(systemKind(error)))
    this.#process.on('exit', (code, signal) => {
      this.#over()
      this.emit('exit', code, signal)
    })
    this.#input?.on('error', () => {})
    this.#output?.on('error', () => {})
    this.#output?.on('close', () => setTimeout(() => this.#fail('broken_message'), CLOSED_MS).unref())
    this.#reads = this.#reader(isKnown, allowed.mostText)
    this.#output?.on('data', chunk => {
      if (this.#isOver) return
      try {
        this.#reads.take(chunk)
      } catch {
        this.#fail('unexpected')
      }
    })
  }

  get pid(): number | undefined {
    return this.#process.pid
  }

  held(): number {
    return this.#isOver ? 0 : (this.#input?.writableLength ?? 0) + this.#reads.held()
  }

  send(message: unknown, sent: Sent): void {
    const input = this.#input
    if (!input?.writable) return process.nextTick(sent, new Error('gone'))
    const frame = framed(message)
    const tooLarge = overLimit(sizesOf(frame))
    if (tooLarge) return process.nextTick(sent, new Error(tooLarge))
    const waiting = input.writableLength + frame.length
    if (waiting > MOST_WAITING) {
      this.#fail(`over_waiting_${waiting}`)
      return process.nextTick(sent, new Error('gone'))
    }
    input.write(frame, sent)
  }

  kill(signal?: NodeJS.Signals): boolean {
    return this.#process.kill(signal)
  }

  stopped(): Promise<void> {
    const child = this.#process
    return new Promise(done => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return done()
      child.once('exit', () => done())
      child.kill('SIGKILL')
    })
  }

  letGo(): void {
    this.#over()
    this.#input?.destroy()
    this.#output?.destroy()
  }

  ref(): void {
    for (const each of [this.#process, this.#input, this.#output]) each?.ref()
  }

  unref(): void {
    for (const each of [this.#process, this.#input, this.#output]) each?.unref()
  }

  #reader(isKnown: IsKnown, mostText: Allowed['mostText']) {
    let since = performance.now()
    let count = 0
    let texts = 0
    let after = { count: 0, texts: 0 }
    return createReader((message, size) => {
      if (this.#isOver) return
      if (!isKnown(message, size)) return this.#fail('broken_message')
      this.emit('message', message)
    }, reason => this.#fail(reason), text => {
      const now = performance.now()
      if (!this.#resting && now - since > SECOND_MS) [since, count, texts] = [now, 0, 0]
      if (++count > MOST_IN_A_SECOND) return 'too_fast'
      texts += text
      if (texts <= MOST_TEXT_IN_A_SECOND) return null
      if (!this.#resting) {
        after = { count: 0, texts: 0 }
        this.#rest(since + SECOND_MS - now, () => {
          since = performance.now()
          count = after.count
          texts = after.texts
        })
      }
      after.count++
      after.texts += text
      return null
    }, mostText)
  }

  #rest(ms: number, rested: () => void) {
    this.#output?.pause()
    this.#resting = setTimeout(() => {
      this.#resting = null
      rested()
      this.#output?.resume()
    }, ms).unref()
  }

  #over() {
    this.#isOver = true
    if (this.#resting) clearTimeout(this.#resting)
  }

  #fail(reason: string) {
    if (this.#isOver) return
    this.#process.kill('SIGKILL')
    this.letGo()
    this.emit('error', new Error(reason))
  }
}

export const startConfined = (file: string, args: readonly string[], allowed: Allowed, isKnown: IsKnown): Helper => new Helper(file, args, allowed, isKnown)

async function memoryOf(pid: number): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  const kb = (name: string) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(status)?.[1] ?? 0)
  return kb('RssAnon') + kb('RssShmem')
}

export async function memoryMb(pids: readonly (number | undefined)[]): Promise<number> {
  const each = await Promise.all(pids.map(pid => (pid ? memoryOf(pid) : 0)))
  return Math.round(each.reduce((sum, kb) => sum + kb, 0) / 1024)
}

