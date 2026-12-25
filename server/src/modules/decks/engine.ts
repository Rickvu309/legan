import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { DeckFile, DeckOutline, EditOutcome, PaintedDeck, SlideEdit } from 'legan-deck-engine'
import type { Log } from '../../platform/index.ts'
import { createPainters, isForPainter } from './painter.ts'
import { memoryMb as memoryNow, startConfined } from './sandbox.ts'

export type { DeckFile, DeckOutline, EditOutcome, PaintedDeck, SlideEdit }

export type EngineRequest = { url: string; method: string; headers: [string, string][]; body: Uint8Array }

export type EngineJob =
  | { op: 'start'; title: string }
  | { op: 'check'; deck: unknown }
  | { op: 'outline' | 'paint' | 'pptx' | 'pdf'; deck: DeckFile }
  | { op: 'edit'; deck: DeckFile; edit: SlideEdit }
  | { op: 'request'; id: string; request: EngineRequest; deck: DeckFile | null }

export type EngineReply =
  | { op: 'deck'; deck: DeckFile | null }
  | { op: 'outline'; outline: DeckOutline }
  | { op: 'painted'; painted: PaintedDeck }
  | { op: 'edited'; outcome: EditOutcome }
  | { op: 'file'; bytes: Uint8Array }
  | { op: 'response'; status: number; headers: [string, string][]; body: Uint8Array; changed: DeckFile | null }
  | { op: 'unopened' }
  | { op: 'failed'; reason: string }

export class DeckEngineError extends Error {
  readonly reason: string
  constructor(reason: string) {
    super(`The deck engine failed: ${reason}`)
    this.name = 'DeckEngineError'
    this.reason = reason
  }
}

const NO_PICTURE = /No screenshot of .{1,200}?: (?!it is no longer)([^"\\]{1,200})/

export const missedPicture = (body: Uint8Array): string | null => NO_PICTURE.exec(new TextDecoder().decode(body))?.[1] ?? null

const RUN_HEAP_MB = 384
const PAINTERS_PER_CALL = 12
const SHARED_HEAP_MB = 600
const RUN_CALL_MS = 45_000
const SHARED_JOB_MS = 60_000
const RUN_IDLE_MS = 20_000
const SHARED_IDLE_MS = 5 * 60_000
const SLOT_WAIT_MS = 90_000
const LONG_WAIT_MS = 2_000
const MEMORY_CHECK_MS = 500

export type EngineCall = {
  runId: string
  request: EngineRequest
  rev: number
  deck: () => Promise<DeckFile>
  open: () => Promise<boolean>
  signal?: AbortSignal | undefined
}

export type Engine = {
  start(title: string): Promise<DeckFile>
  check(deck: unknown): Promise<DeckFile | null>
  outline(deck: DeckFile): Promise<DeckOutline>
  paint(deck: DeckFile): Promise<PaintedDeck>
  edit(deck: DeckFile, edit: SlideEdit): Promise<EditOutcome>
  file(kind: 'pptx' | 'pdf', deck: DeckFile): Promise<Uint8Array>
  request(call: EngineCall): Promise<Extract<EngineReply, { op: 'response' }>>
  saved(runId: string, rev: number): void
  warm(runId: string): void
  waiting(runId: string): boolean
  close(runId: string): void
  end(): void
}

const ENGINE = fileURLToPath(new URL('./engine-worker.ts', import.meta.url))

type Limits = { heapMb: number; memoryMb: number; painters: number; jobMs: number; idleMs: number }
type Lane = { rev: number | null; ask(job: EngineJob): Promise<EngineReply>; busy(): boolean; end(reason: string): void }
type Waiting = { resolve: (reply: EngineReply) => void; timer: NodeJS.Timeout }

function createLane({ heapMb, memoryMb, painters: perJob, jobMs, idleMs }: Limits, on: { rest: () => void; gone: (reason: string, peakMb: number) => void }): Lane {
  const waiting = new Map<number, Waiting>()
  const worker = startConfined(ENGINE, [], { heapMb, threads: true })
  const painters = createPainters(worker, perJob, reason => end(reason))
  if (worker.pid) writeFile(`/proc/${worker.pid}/oom_score_adj`, '1000').catch(() => null)
  let count = 0
  let ended = false
  let idle: NodeJS.Timeout | undefined
  let peakMb = 0

  const checkMemory = async () => {
    const mb = await memoryNow([worker.pid, painters.pid()])
    peakMb = Math.max(peakMb, mb)
    if (mb > memoryMb) end('memory')
  }
  const watch = setInterval(() => void checkMemory(), MEMORY_CHECK_MS)
  watch.unref()

  const settle = (n: number, reply: EngineReply) => {
    const job = waiting.get(n)
    if (!job) return
    waiting.delete(n)
    clearTimeout(job.timer)
    job.resolve(reply)
    if (waiting.size || ended) return
    worker.unref()
    worker.channel?.unref()
    idle = setTimeout(() => end('idle'), idleMs)
    idle.unref()
    on.rest()
  }

  const end = (reason: string) => {
    if (ended) return
    ended = true
    clearTimeout(idle)
    clearInterval(watch)
    on.gone(reason, peakMb)
    for (const n of waiting.keys()) settle(n, { op: 'failed', reason })
    painters.end()
    worker.kill('SIGKILL')
  }

  worker.on('message', message => {
    if (isForPainter(message)) return ended ? undefined : painters.heard(message)
    if ((message as { limit?: unknown } | null)?.limit) return end('limit')
    const { n, reply } = (message ?? {}) as { n: number; reply: EngineReply }
    settle(n, reply)
  })
  worker.on('error', error => end(error.message.slice(0, 300)))
  worker.on('exit', code => end(`exit_${code}`))

  return {
    rev: null,
    ask(job) {
      clearTimeout(idle)
      painters.renew()
      worker.ref()
      worker.channel?.ref()
      const n = ++count
      return new Promise(resolve => {
        waiting.set(n, { resolve, timer: setTimeout(() => end('timeout'), jobMs) })
        worker.send({ n, job }, error => {
          if (error) end('gone')
        })
      })
    },
    busy: () => waiting.size > 0,
    end,
  }
}

const SHARED = 'shared'

export type EngineLimits = { working: number; awake: number; memoryMb: number }

type Turn = { key: string; since: number; go: () => void; drop: (reason: string) => void }

export function createEngine({ working, awake, memoryMb }: EngineLimits, log: Pick<Log, 'info' | 'warn'>): Engine {
  const lanes = new Map<string, Lane>()
  const line: Turn[] = []
  let busy = 0

  let ended = false

  const turn = (key: string, signal?: AbortSignal): Promise<void> => {
    if (ended) return Promise.reject(new DeckEngineError('stopped'))
    if (busy < working) {
      busy++
      return Promise.resolve()
    }
    return new Promise((resolve, reject) => {
      const leave = () => {
        const at = line.indexOf(next)
        if (at >= 0) line.splice(at, 1)
        clearTimeout(timer)
        signal?.removeEventListener('abort', left)
      }
      const next: Turn = {
        key,
        since: performance.now(),
        go() {
          leave()
          resolve()
        },
        drop(reason) {
          leave()
          reject(new DeckEngineError(reason))
        },
      }
      const left = () => next.drop('left')
      const timer = setTimeout(() => {
        log.warn('decks.no_slot', { runId: key, waiting: line.length, working: busy })
        next.drop('no_slot')
      }, SLOT_WAIT_MS)
      signal?.addEventListener('abort', left, { once: true })
      line.push(next)
      log.info('decks.waiting', { runId: key, waiting: line.length, working: busy })
    })
  }

  const over = () => {
    const next = line[0]
    if (next) next.go()
    else busy--
  }

  const sleepExtra = () => {
    const resting = [...lanes.values()].filter(each => !each.busy())
    for (const each of resting.slice(0, Math.max(0, resting.length - awake))) each.end('asleep')
  }

  const lane = (key: string): Lane => {
    if (ended) throw new DeckEngineError('stopped')
    const held = lanes.get(key)
    if (held) {
      lanes.delete(key)
      lanes.set(key, held)
      return held
    }
    const limits = key === SHARED ? { memoryMb, heapMb: SHARED_HEAP_MB, painters: 0, jobMs: SHARED_JOB_MS, idleMs: SHARED_IDLE_MS } : { memoryMb, heapMb: RUN_HEAP_MB, painters: PAINTERS_PER_CALL, jobMs: RUN_CALL_MS, idleMs: RUN_IDLE_MS }
    const made: Lane = createLane(limits, {
      rest: sleepExtra,
      gone(reason, peakMb) {
        log[['memory', 'unread', 'painter_name', 'limit'].includes(reason) || reason.startsWith('exit') ? 'warn' : 'info']('decks.process_ended', { runId: key, reason, peakMb, processes: lanes.size - 1 })
        if (lanes.get(key) === made) lanes.delete(key)
      },
    })
    lanes.set(key, made)
    return made
  }

  const inSlot = async <T>(key: string, work: () => Promise<T>, { open, signal }: { open?: () => Promise<boolean>; signal?: AbortSignal | undefined } = {}): Promise<T> => {
    await turn(key, signal)
    try {
      if (open && !(await open())) throw new DeckEngineError('closed')
      return await work()
    } finally {
      over()
    }
  }

  const expect = async <O extends EngineReply['op']>(op: O, job: EngineJob, key = SHARED): Promise<Extract<EngineReply, { op: O }>> => {
    const reply = await inSlot(key, () => lane(key).ask(job))
    if (reply.op === 'failed') throw new DeckEngineError(reply.reason)
    if (reply.op !== op) throw new DeckEngineError('unexpected_reply')
    return reply as Extract<EngineReply, { op: O }>
  }

  return {
    async start(title) {
      const reply = await lane(SHARED).ask({ op: 'start', title })
      const deck = reply.op === 'deck' ? reply.deck : null
      if (!deck) throw new DeckEngineError('no_deck')
      return deck
    },
    check: async deck => (await expect('deck', { op: 'check', deck })).deck,
    outline: async deck => (await expect('outline', { op: 'outline', deck })).outline,
    paint: async deck => (await expect('painted', { op: 'paint', deck })).painted,
    edit: async (deck, edit) => (await expect('edited', { op: 'edit', deck, edit })).outcome,
    file: async (kind, deck) => (await expect('file', { op: kind, deck })).bytes,
    request({ runId, request, rev, deck, open, signal }) {
      return inSlot(runId, async () => {
        const held = lanes.get(runId)?.rev ?? null
        if (held !== null && held !== rev) lanes.get(runId)?.end('behind')
        const asked = (from: DeckFile | null) => lane(runId).ask({ op: 'request', id: runId, request, deck: from })
        const first = await asked(held === rev ? null : await deck())
        const reply = first.op === 'unopened' ? await asked(await deck()) : first
        if (reply.op === 'failed') throw new DeckEngineError(reply.reason)
        if (reply.op !== 'response') throw new DeckEngineError('unexpected_reply')
        const mine = lanes.get(runId)
        if (mine) mine.rev = rev
        return reply
      }, { open, signal })
    },
    saved(runId, rev) {
      const held = lanes.get(runId)
      if (held) held.rev = rev
    },
    warm(runId) {
      if (lanes.size >= working + awake) return
      expect('unopened', { op: 'request', id: runId, request: { url: '', method: 'GET', headers: [], body: new Uint8Array() }, deck: null }, runId).catch(() => null)
    },
    waiting: runId => line.some(({ key, since }) => key === runId && performance.now() - since > LONG_WAIT_MS),
    close(runId) {
      for (const each of line.filter(({ key }) => key === runId)) each.drop('closed')
      lanes.get(runId)?.end('closed')
    },
    end() {
      ended = true
      while (line[0]) line[0].drop('stopped')
      for (const each of lanes.values()) each.end('stopped')
    },
  }
}
