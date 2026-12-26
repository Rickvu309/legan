import type { ChildProcess } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { PAINTER, startConfined, stopped } from './sandbox.ts'

export type ToPainter = { painter: number; ask: 'start' | 'end' } | { painter: number; bytes: Uint8Array }
export type FromPainter = { painter: number; bytes: Uint8Array } | { painter: number; gone: NodeJS.Signals | null }

export const SETUP: string = new URL('./painter-setup.ts', import.meta.url).href
const HEAP_MB = 384
const MOST_MB = 512
const MOST_ON_THE_WAY = 32_000_000
const EACH_MESSAGE = 1_000
const MOST_NAMES = 1_000_000

export const isForPainter = (message: unknown): message is ToPainter => typeof message === 'object' && message !== null && 'painter' in message

type Painter = { id: number; process: ChildProcess; onTheWay: number }

export type Painters = { heard(message: ToPainter): void; renew(): void; pid(): number | undefined; end(): Promise<void> }

function started(): ChildProcess | null {
  try {
    return startConfined(PAINTER, [String(MOST_MB)], { heapMb: HEAP_MB, threads: false, first: SETUP })
  } catch {
    return null
  }
}

export function createPainters(run: ChildProcess, perJob: number, endRun: (reason: string) => void): Painters {
  let held: Painter | null = null
  let left = 0
  let unread = 0

  const tell = (message: FromPainter) => {
    const size = EACH_MESSAGE + ('bytes' in message ? message.bytes.byteLength : 0)
    unread += size
    if (unread > MOST_ON_THE_WAY) return endRun('unread')
    run.send(message, () => {
      unread -= size
    })
  }

  const end = () => {
    const last = held?.process
    held = null
    return last ? stopped(last) : Promise.resolve()
  }

  const pass = (painter: Painter, bytes: Uint8Array) => {
    const size = EACH_MESSAGE + bytes.byteLength
    painter.onTheWay += size
    if (painter.onTheWay > MOST_ON_THE_WAY) return void painter.process.kill('SIGKILL')
    painter.process.send(bytes, () => {
      painter.onTheWay -= size
    })
  }

  const start = (id: number) => {
    if (held || !left) return tell({ painter: id, gone: null })
    left--
    const child = started()
    if (!child) return tell({ painter: id, gone: null })
    const painter: Painter = { id, process: child, onTheWay: 0 }
    held = painter
    if (child.pid) writeFile(`/proc/${child.pid}/oom_score_adj`, '1000').catch(() => null)
    child.unref()
    child.channel?.unref()
    const gone = (signal: NodeJS.Signals | null) => {
      if (held !== painter) return
      held = null
      tell({ painter: id, gone: signal })
    }
    child.on('message', bytes => {
      if (held === painter && bytes instanceof Uint8Array) tell({ painter: id, bytes })
    })
    child.on('error', () => gone(null))
    child.on('exit', (_code, signal) => gone(signal))
  }

  return {
    heard(message) {
      if (!Number.isInteger(message.painter) || message.painter < 1 || message.painter > MOST_NAMES) return endRun('painter_name')
      if ('ask' in message && message.ask === 'start') return start(message.painter)
      const painter = held
      if (painter?.id !== message.painter) return
      if ('ask' in message) return void end()
      const { bytes } = message
      if (bytes instanceof Uint8Array) pass(painter, bytes)
    },
    renew() {
      left = perJob
    },
    pid: () => held?.process.pid,
    end,
  }
}
