import { writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type { DeckFile, DeckOutline, EditOutcome, PaintedDeck, SlideEdit } from 'legan-deck-engine'
import type { Log } from '../../platform/index.ts'
import { createTurns } from '../../platform/turns/turns.ts'
import type { OldSlides } from './legacyReader.ts'
import { createPainters, isForPainter } from './painter.ts'
import { isFromEngine } from './messages.ts'
import { memoryMb as memoryNow, startConfined } from './sandbox.ts'
import { MOST_PAINTED, MOST_TEXT } from './wire.ts'

export type { DeckFile, DeckOutline, EditOutcome, PaintedDeck, SlideEdit }

export type EngineRequest = { url: string; method: string; headers: [string, string][]; body: Uint8Array }

export type EngineJob =
  | { op: 'start'; title: string }
  | { op: 'check'; deck: unknown }
  | { op: 'slides'; old: OldSlides }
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

const REASONS: ReadonlySet<string> = new Set(['asleep', 'behind', 'broken_message', 'closed', 'gone', 'idle', 'left', 'limit', 'memory', 'memory_shared', 'no_deck', 'no_slot', 'not_ended', 'painter_name', 'room', 'stopped', 'timeout', 'too_fast', 'unexpected', 'unexpected_reply'])
const WARNED: ReadonlySet<string> = new Set(['gone', 'memory', 'painter_name', 'limit', 'broken_message', 'too_fast', 'unexpected'])
const OVER = /^(over_(?:message|text|waiting|idle|to_painter|from_painter))_(\d{1,10})$/

type Kind = { reason: string; length?: number; size?: number }

function kindOf(said: string): Kind {
  const [, over, size] = OVER.exec(said) ?? []
  if (over) return { reason: over, size: Number(size) }
  return REASONS.has(said) || /^(exit_(null|\d{1,3})|system_E[A-Z0-9]{2,20})$/.test(said) ? { reason: said } : { reason: 'engine_error', length: said.length }
}

export class DeckEngineError extends Error {
  readonly kind: Kind
  constructor(said: string) {
    const kind = kindOf(said)
    super(`The deck engine failed: ${kind.reason}`)
    this.name = 'DeckEngineError'
    this.kind = kind
  }
  get reason(): string {
    return this.kind.reason
  }
}

const NO_PICTURE = /No screenshot of .{1,200}?: (?!it is no longer)([^"\\]{1,200})/
const PICTURE_KINDS = [['too_heavy', 'it is too heavy to paint '], ['busy', 'the server is painting other slides'], ['not_painted', 'the server could not paint it']] as const

export type MissedPicture = { why: (typeof PICTURE_KINDS)[number][0] | 'other'; length: number }

export function missedPicture(body: Uint8Array): MissedPicture | null {
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  const prefix = 'No screenshot of '
  let from = 0
  for (let hit = 0; hit < 20; hit++) {
    const at = bytes.indexOf(prefix, from)
    if (at < 0) break
    from = at + prefix.length
    const match = NO_PICTURE.exec(new TextDecoder().decode(bytes.subarray(at, at + 1280)))
    if (match?.index !== 0) continue
    const said = match[1]!
    return { why: PICTURE_KINDS.find(([, start]) => said.startsWith(start))?.[0] ?? 'other', length: said.length }
  }
  return null
}

const RUN_HEAP_MB = 384
const PAINTERS_PER_CALL = 12
const SHARED_HEAP_MB = 600
const RUN_CALL_MS = 45_000
const SHARED_JOB_MS = 60_000
const RUN_IDLE_MS = 20_000
const READ_JOB_MS = 20_000
const READ_WAIT_MS = 4_000
const SHARED_IDLE_MS = 5 * 60_000
const SLOT_WAIT_MS = 90_000
const LONG_WAIT_MS = 2_000
const MEMORY_CHECK_MS = 500
const EXIT_WAIT_MS = 5_000
const GONE_WAIT_MS = 500
const MOST_HELD_IDLE = 1_000_000
const CHECKS_HELD_IDLE = 2
const MEMORY = 'memory'
const MEMORY_SHARED = 'memory_shared'
const MEMORY_USED = 'memory_used'

export type EngineCall = {
  account: string
  runId: string
  request: EngineRequest
  rev: number
  deck: (start: (title: string) => Promise<DeckFile>) => Promise<DeckFile>
  open: () => Promise<boolean>
  signal?: AbortSignal | undefined
}

export type Engine = {
  check(account: string, deck: unknown): Promise<DeckFile | null>
  fromSlides(account: string, old: OldSlides): Promise<DeckFile | null>
  outline(account: string, deck: DeckFile): Promise<DeckOutline>
  paint(account: string, deck: DeckFile): Promise<PaintedDeck>
  edit(account: string, deck: DeckFile, edit: SlideEdit): Promise<EditOutcome>
  file(account: string, kind: 'pptx' | 'pdf', deck: DeckFile): Promise<Uint8Array>
  request(call: EngineCall): Promise<Extract<EngineReply, { op: 'response' }>>
  saved(runId: string, rev: number): void
  warm(account: string, runId: string): void
  waiting(runId: string): boolean
  close(runId: string): void
  end(): void
}

const ENGINE = fileURLToPath(new URL('./engine-worker.ts', import.meta.url))

type Told = (reason: string, jobs: { now: number; ever: number }) => string
type Limits = { heapMb: number; memoryMb: number; painters: number; jobMs: number; idleMs: number; told: Told }
type Lane = { rev: number | null; ask(job: EngineJob): Promise<EngineReply>; mb(): number; end(reason: string): Promise<void> }
type Waiting = { op: EngineJob['op']; resolve: (reply: EngineReply) => void; timer: NodeJS.Timeout }

function createLane({ heapMb, memoryMb, painters: perJob, jobMs, idleMs, told }: Limits, on: { rest: () => void; measured: () => void; gone: (reason: string, peakMb: number) => void; painterBroke: (reason: string) => void; exited: () => void }): Lane {
  const waiting = new Map<number, Waiting>()
  const isPainting = () => [...waiting.values()].some(({ op }) => op === 'paint')
  const answersPaint = (message: unknown) => {
    const { n, reply } = message as { n?: number; reply?: EngineReply }
    return n !== undefined && reply?.op === 'painted' && waiting.get(n)?.op === 'paint'
  }
  const worker = startConfined(ENGINE, [], { heapMb, threads: true, mostText: () => (isPainting() ? MOST_PAINTED : MOST_TEXT) }, (message, text) => isFromEngine(message) && (text <= MOST_TEXT || answersPaint(message)))
  const painters = createPainters(worker, perJob, reason => end(reason), on.painterBroke)
  if (worker.pid) writeFile(`/proc/${worker.pid}/oom_score_adj`, '1000').catch(() => null)
  let count = 0
  let exit: Promise<void> | null = null
  let idle: NodeJS.Timeout | undefined
  let peakMb = 0
  let restingMb: number | null = null
  let heldChecks = 0

  const checkMemory = async () => {
    const restingAt = waiting.size ? null : count
    const each = await Promise.all([worker.pid, painters.pid()].flatMap(pid => (pid ? [memoryNow([pid])] : [])))
    if (exit) return
    const mb = each.reduce((sum, one) => sum + one, 0)
    peakMb = Math.max(peakMb, mb)
    if (mb > memoryMb) return void end(MEMORY)
    if (restingAt !== count) return
    restingMb = each.every(Boolean) ? mb : null
    on.measured()
  }
  const checkHeld = () => {
    const held = waiting.size ? 0 : worker.held() + painters.held()
    heldChecks = held > MOST_HELD_IDLE ? heldChecks + 1 : 0
    if (heldChecks >= CHECKS_HELD_IDLE) void end(`over_idle_${held}`)
  }
  const watch = setInterval(() => {
    checkHeld()
    void checkMemory()
  }, MEMORY_CHECK_MS)
  watch.unref()

  const settle = (n: number, reply: EngineReply) => {
    const accept = () => {
      const job = waiting.get(n)
      if (!job) return
      waiting.delete(n)
      clearTimeout(job.timer)
      job.resolve(reply)
      if (waiting.size || exit) return
      worker.unref()
      idle = setTimeout(() => end('idle'), idleMs)
      idle.unref()
      void checkMemory()
      on.rest()
    }
    if (!waiting.has(n)) return void end('broken_message')
    if (reply.op === 'failed') return accept()
    void checkMemory().then(accept)
  }

  const end = (reason: string): Promise<void> => {
    if (exit) return exit
    exit = Promise.all([painters.end(), worker.stopped()]).then(on.exited)
    clearTimeout(idle)
    clearInterval(watch)
    on.gone(reason, peakMb)
    const why = told(reason, { now: waiting.size, ever: count })
    for (const n of waiting.keys()) settle(n, { op: 'failed', reason: why })
    return exit
  }

  worker.on('message', message => {
    if (isForPainter(message)) return exit ? undefined : painters.heard(message)
    if ((message as { limit?: unknown }).limit) return void end('limit')
    const { n, reply } = message as { n: number; reply: EngineReply }
    settle(n, reply)
  })
  worker.on('error', error => end(error.message.slice(0, 300)))
  worker.on('exit', code => end(`exit_${code}`))

  return {
    rev: null,
    ask(job) {
      clearTimeout(idle)
      restingMb = null
      painters.renew()
      worker.ref()
      const n = ++count
      return new Promise(resolve => {
        waiting.set(n, { op: job.op, resolve, timer: setTimeout(() => end('timeout'), jobMs) })
        worker.send({ n, job }, error => {
          if (!error) return
          if (OVER.test(error.message)) settle(n, { op: 'failed', reason: error.message })
          else setTimeout(() => void end('gone'), GONE_WAIT_MS).unref()
        })
      })
    },
    mb: () => restingMb ?? memoryMb,
    end,
  }
}

const SHARED = 'shared'
const READING = 'reading'

const inOwn: Told = reason => reason
const inShared: Told = (reason, { now, ever }) => {
  if (reason === MEMORY) return now > 1 ? MEMORY_SHARED : ever > 1 ? MEMORY_USED : MEMORY
  return now > 1 && OVER.test(reason) ? 'gone' : reason
}

const wasUsed = (reply: EngineReply) => reply.op === 'failed' && reply.reason === MEMORY_USED

export type EngineLimits = { working: number; awake: number; memoryMb: number; togetherMb: number; readMs?: number; readWaitMs?: number }

type Asked = { key: string; since: number; waits: boolean; ended: string | null; end: (reason: string) => void }

export function createEngine({ working, awake, memoryMb, togetherMb, readMs = READ_JOB_MS, readWaitMs = READ_WAIT_MS }: EngineLimits, log: Pick<Log, 'info' | 'warn'>): Engine {
  const lanes = new Map<string, Lane>()
  const leaving = new Map<string, Lane>()
  const calls = new Map<string, number>()
  const asked = new Set<Asked>()
  let ended = false

  const turns = createTurns<'decks'>(() => ({ atOnce: working, lines: { decks: { waitMs: SLOT_WAIT_MS } } }), why => new DeckEngineError(why === 'waited' ? 'no_slot' : why))

  const sum = (each: Iterable<Lane>) => [...each].reduce((mb, one) => mb + one.mb(), 0)

  const uncalled = (from: Map<string, Lane>, but?: string) => [...from].flatMap(([key, each]) => (key === but || calls.has(key) ? [] : [each]))

  const spareMb = (but?: string) => togetherMb - calls.size * memoryMb - sum(uncalled(lanes, but)) - sum(uncalled(leaving, but))

  const endLongestIdle = (neededMb: number, but?: string) => {
    let missing = neededMb - spareMb(but) - sum(uncalled(leaving, but))
    const idle = uncalled(lanes, but)
    if (missing > sum(idle)) return
    for (const each of idle) {
      if (missing <= 0) return
      missing -= each.mb()
      void each.end('room')
    }
  }

  const hasRoom = (key: string) => calls.has(key) || spareMb(key) >= memoryMb

  const release = (key: string) => {
    const left = (calls.get(key) ?? 1) - 1
    if (left) calls.set(key, left)
    else calls.delete(key)
    sleepExtra()
  }

  const sleepExtra = () => {
    const idle = uncalled(lanes)
    for (const each of idle.slice(0, Math.max(0, idle.length - awake))) void each.end('asleep')
  }

  const lane = (key: string): Lane => {
    if (ended) throw new DeckEngineError('stopped')
    const held = lanes.get(key)
    if (held) {
      lanes.delete(key)
      lanes.set(key, held)
      return held
    }
    const limits = key === SHARED ? { memoryMb, heapMb: SHARED_HEAP_MB, painters: 0, jobMs: SHARED_JOB_MS, idleMs: SHARED_IDLE_MS, told: inShared } : { memoryMb, heapMb: RUN_HEAP_MB, painters: PAINTERS_PER_CALL, jobMs: key === READING ? readMs : RUN_CALL_MS, idleMs: RUN_IDLE_MS, told: inOwn }
    const made: Lane = createLane(limits, {
      rest() {
        if (lanes.get(key) !== made) return
        lanes.delete(key)
        lanes.set(key, made)
      },
      measured() {
        if (spareMb() < 0) endLongestIdle(0)
        turns.lookAgain()
      },
      gone(reason, peakMb) {
        log[WARNED.has(reason) || /^(exit|over)_/.test(reason) ? 'warn' : 'info']('decks.process_ended', { runId: key, ...kindOf(reason), peakMb, processes: lanes.size - 1 })
        if (lanes.get(key) === made) lanes.delete(key)
        leaving.set(key, made)
      },
      painterBroke(reason) {
        log.warn('decks.painter_ended', { runId: key, ...kindOf(reason) })
      },
      exited() {
        leaving.delete(key)
        turns.lookAgain()
      },
    })
    lanes.set(key, made)
    return made
  }

  const ask = async (call: Asked, job: EngineJob): Promise<EngineReply> => {
    const last = leaving.get(call.key)?.end('gone')
    if (last) await Promise.race([last, wait(EXIT_WAIT_MS, null, { ref: false })])
    if (call.ended) throw new DeckEngineError(call.ended)
    if (leaving.has(call.key)) throw new DeckEngineError('not_ended')
    return lane(call.key).ask(job)
  }

  const inWorking = () => [...calls.values()].reduce((count, each) => count + each, 0)
  const inLine = () => [...asked].filter(({ waits }) => waits).length

  const roomFor = (call: Asked) => ({
    isThere: () => !ended && hasRoom(call.key),
    take() {
      call.waits = false
      calls.set(call.key, (calls.get(call.key) ?? 0) + 1)
    },
    ask() {
      if (!ended) endLongestIdle(memoryMb, call.key)
    },
  })

  const inSlot = async <T>(account: string, key: string, work: (call: Asked) => Promise<T>, { open, signal, waitMs }: { open?: () => Promise<boolean>; signal?: AbortSignal | undefined; waitMs?: number | undefined } = {}): Promise<T> => {
    if (ended) throw new DeckEngineError('stopped')
    const leave = new AbortController()
    const call: Asked = {
      key,
      since: performance.now(),
      waits: true,
      ended: null,
      end(reason) {
        call.ended ??= reason
        leave.abort()
      },
    }
    asked.add(call)
    const turn = turns(async () => {
      try {
        if (open && !(await open())) throw new DeckEngineError('closed')
        return await work(call)
      } finally {
        release(key)
      }
    }, { line: 'decks', account, signal: signal ? AbortSignal.any([signal, leave.signal]) : leave.signal, room: roomFor(call), ...(waitMs !== undefined && { until: call.since + waitMs }) })
    if (call.waits) log.info('decks.waiting', { runId: key, waiting: inLine(), working: inWorking() })
    try {
      return await turn
    } catch (error) {
      if (call.waits && call.ended) throw new DeckEngineError(call.ended)
      if (call.waits && error instanceof DeckEngineError && error.reason === 'no_slot') log.warn('decks.no_slot', { runId: key, waiting: inLine(), working: inWorking() })
      throw error
    } finally {
      asked.delete(call)
    }
  }

  const expect = async <O extends EngineReply['op']>(account: string, op: O, job: EngineJob, key = SHARED): Promise<Extract<EngineReply, { op: O }>> => {
    const reply = await inSlot(account, key, async call => {
      const first = await ask(call, job)
      return key === SHARED && wasUsed(first) ? ask(call, job) : first
    }, { waitMs: key === READING ? readWaitMs : undefined })
    if (reply.op === 'failed') {
      const error = new DeckEngineError(wasUsed(reply) ? MEMORY_SHARED : reply.reason)
      if (OVER.test(reply.reason)) log.warn('decks.job_failed', { job: job.op, ...error.kind })
      throw error
    }
    if (reply.op !== op) throw new DeckEngineError('unexpected_reply')
    return reply as Extract<EngineReply, { op: O }>
  }

  return {
    check: async (account, deck) => (await expect(account, 'deck', { op: 'check', deck })).deck,
    fromSlides: async (account, old) => (await expect(account, 'deck', { op: 'slides', old }, READING)).deck,
    outline: async (account, deck) => (await expect(account, 'outline', { op: 'outline', deck })).outline,
    paint: async (account, deck) => (await expect(account, 'painted', { op: 'paint', deck })).painted,
    edit: async (account, deck, edit) => (await expect(account, 'edited', { op: 'edit', deck, edit })).outcome,
    file: async (account, kind, deck) => (await expect(account, 'file', { op: kind, deck })).bytes,
    request({ account, runId, request, rev, deck, open, signal }) {
      return inSlot(account, runId, async call => {
        const held = lanes.get(runId)?.rev ?? null
        if (held !== null && held !== rev) void lanes.get(runId)?.end('behind')
        const start = async (title: string) => {
          const reply = await ask(call, { op: 'start', title })
          if (reply.op === 'failed') throw new DeckEngineError(reply.reason)
          if (reply.op !== 'deck' || !reply.deck) throw new DeckEngineError('no_deck')
          return reply.deck
        }
        const send = (from: DeckFile | null) => ask(call, { op: 'request', id: runId, request, deck: from })
        const first = await send(held === rev ? null : await deck(start))
        const reply = first.op === 'unopened' ? await send(await deck(start)) : first
        if (reply.op === 'failed') {
          if (OVER.test(reply.reason)) void lanes.get(runId)?.end('behind')
          throw new DeckEngineError(reply.reason)
        }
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
    warm(account, runId) {
      if (ended || inLine() || inWorking() >= working || lanes.size >= working + awake || !hasRoom(runId)) return
      expect(account, 'unopened', { op: 'request', id: runId, request: { url: '', method: 'GET', headers: [], body: new Uint8Array() }, deck: null }, runId).catch(() => null)
    },
    waiting: runId => [...asked].some(({ key, since, waits }) => waits && key === runId && performance.now() - since > LONG_WAIT_MS),
    close(runId) {
      for (const each of asked) if (each.key === runId) each.end('closed')
      void lanes.get(runId)?.end('closed')
    },
    end() {
      ended = true
      for (const each of asked) each.end('stopped')
      for (const each of lanes.values()) void each.end('stopped')
    },
  }
}
