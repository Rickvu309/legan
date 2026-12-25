import type { Clock } from './clock.ts'
import days from './days.json' with { type: 'json' }
import type { Db, Tx } from './db.ts'
import type { Log } from './log.ts'

export type OutboxMessage<T = unknown> = { topic: string; key: string; payload: T; attempt: number }
export type OutboxHandler<T = unknown> = (message: OutboxMessage<T>) => Promise<void>

export type Outbox = {
  add(tx: Tx, topic: string, key: string, payload: unknown): Promise<void>
  on<T>(topic: string, handler: OutboxHandler<T>): void
  waiting<T>(topics: readonly string[]): Promise<T[]>
  forget(topic: string, before: Date): Promise<number>
  drain(): Promise<number>
  start(): void
  stop(): Promise<void>
}

export type OutboxOptions = { db: Db; clock: Clock; log: Log; leaseMs?: number; pollMs?: number }

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const CLEAR_BATCH = 500
const LOOK_AHEAD = 20
const RENEWALS_PER_LEASE = 3
const LONG_IN_HAND_MS = 5 * 60_000

type Claimed = { id: string; topic: string; key: string; payload: unknown; attempts: number }

const named = (key: string): string => (/^[\w.:-]+$/.test(key) ? key : '[hidden]')

function toldToWait(error: unknown): number | null {
  const ms = error instanceof Error && 'retryAfterMs' in error ? error.retryAfterMs : null
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : null
}

export function createOutbox({ db, clock, log, leaseMs = 60_000, pollMs = 15_000 }: OutboxOptions): Outbox {
  const handlers = new Map<string, OutboxHandler>()
  let running: Promise<number> | null = null
  let again = false
  let started = false
  let stopping = false
  let timer: NodeJS.Timeout | undefined
  let clearedAt = -Infinity

  const isOpen = () => !stopping

  const at = (ms: number) => new Date(clock.now().getTime() + ms)

  const mine = 'id = $1 and attempts = $2 and delivered_at is null'

  function keep(row: Claimed): () => Promise<void> {
    const since = clock.now().getTime()
    let isLong = false
    let renewing: Promise<void> = Promise.resolve()
    const renew = async () => {
      try {
        await db.query(`update platform_outbox set next_attempt_at = $3 where ${mine}`, [row.id, row.attempts, at(leaseMs)])
      } catch (error) {
        log.warn('outbox.renew_failed', { topic: row.topic, outboxKey: row.key, error })
      }
    }
    const renewal = setInterval(() => {
      const heldMs = clock.now().getTime() - since
      if (!isLong && heldMs >= LONG_IN_HAND_MS) {
        isLong = true
        log.warn('outbox.long_in_hand', { topic: row.topic, outboxKey: row.key, heldMs })
      }
      renewing = renewing.then(renew)
    }, leaseMs / RENEWALS_PER_LEASE)
    renewal.unref()
    return () => {
      clearInterval(renewal)
      return renewing
    }
  }

  async function deliver(row: Claimed, handler: OutboxHandler): Promise<boolean> {
    const letGo = keep(row)
    let failed: { error: unknown } | null = null
    try {
      await handler({ topic: row.topic, key: row.key, payload: row.payload, attempt: row.attempts })
    } catch (error) {
      failed = { error }
    }
    await letGo()
    if (!failed) {
      const { rowCount } = await db.query(`update platform_outbox set delivered_at = $3, last_error = null where ${mine}`, [row.id, row.attempts, clock.now()])
      return rowCount === 1
    }
    const { error } = failed
    const retryMs = toldToWait(error) ?? Math.min(1000 * 2 ** row.attempts, 10 * 60_000)
    const message = error instanceof Error ? error.message : String(error)
    await db.query(`update platform_outbox set next_attempt_at = $3, last_error = $4 where ${mine}`, [row.id, row.attempts, at(retryMs), message])
    log.warn('outbox.handler_failed', { topic: row.topic, outboxId: row.id, outboxKey: named(row.key), attempt: row.attempts, retryMs, error })
    return false
  }

  async function claim(id: string): Promise<Claimed | undefined> {
    const { rows } = await db.query<Claimed>(
      `update platform_outbox set attempts = attempts + 1, next_attempt_at = $3
       where id = $1 and delivered_at is null and next_attempt_at <= $2
       returning id, topic, key, payload, attempts`,
      [id, clock.now(), at(leaseMs)],
    )
    return rows[0]
  }

  async function deliverDue(): Promise<number> {
    const topics = [...handlers.keys()]
    let delivered = 0
    while (topics.length && isOpen()) {
      const { rows: due } = await db.query<{ id: string }>(
        'select id from platform_outbox where delivered_at is null and next_attempt_at <= $1 and topic = any($2) order by id limit $3',
        [clock.now(), topics, LOOK_AHEAD],
      )
      if (!due.length) break
      for (const { id } of due) {
        const row = isOpen() ? await claim(id) : undefined
        const handler = row && handlers.get(row.topic)
        if (handler && (await deliver(row, handler))) delivered++
      }
    }
    return delivered
  }

  async function clearDelivered(): Promise<void> {
    const now = clock.now().getTime()
    if (now - clearedAt < HOUR) return
    clearedAt = now
    let cleared = 0
    for (let last = CLEAR_BATCH; last === CLEAR_BATCH; cleared += last) {
      const { rowCount } = await db.query('delete from platform_outbox where id in (select id from platform_outbox where delivered_at < $1 limit $2 for update skip locked)', [at(-days.deliveredMessageDays * DAY), CLEAR_BATCH])
      last = rowCount ?? 0
    }
    if (cleared) log.info('outbox.cleared', { messages: cleared })
    const { rows } = await db.query<{ topic: string; n: number }>('select topic, count(*)::int as n from platform_outbox where delivered_at is null and created_at < $1 group by topic order by topic', [at(-DAY)])
    for (const { topic, n } of rows) log.warn('outbox.undelivered', { topic, messages: n })
  }

  async function loop(): Promise<number> {
    let total = 0
    do {
      again = false
      total += await deliverDue()
    } while (again && isOpen())
    if (isOpen()) await clearDelivered().catch((error: unknown) => log.warn('outbox.clear_failed', { error }))
    return total
  }

  function drain(): Promise<number> {
    if (running) {
      again = true
      return running
    }
    running = loop().finally(() => {
      running = null
    })
    return running
  }

  const kick = () => {
    if (started) drain().catch(error => log.error('outbox.drain_failed', { error }))
  }

  return {
    async add(tx, topic, key, payload) {
      await tx.query(
        `insert into platform_outbox (topic, key, payload, created_at, next_attempt_at)
         values ($1, $2, $3, $4, $4) on conflict (topic, key) do nothing`,
        [topic, key, JSON.stringify(payload ?? null), clock.now()],
      )
      tx.afterCommit(kick)
    },
    on(topic, handler) {
      if (handlers.has(topic)) throw new Error(`The outbox topic ${topic} already has a handler.`)
      handlers.set(topic, handler as OutboxHandler)
    },
    async waiting<T>(topics: readonly string[]) {
      const { rows } = await db.query<{ payload: T }>('select payload from platform_outbox where delivered_at is null and topic = any($1)', [topics])
      return rows.map(row => row.payload)
    },
    async forget(topic, before) {
      const { rowCount } = await db.query('delete from platform_outbox where topic = $1 and delivered_at < $2', [topic, before])
      return rowCount
    },
    drain,
    start() {
      if (started) return
      started = true
      timer = setInterval(kick, pollMs)
      timer.unref()
      kick()
    },
    async stop() {
      started = false
      clearInterval(timer)
      stopping = true
      await running?.catch(() => 0)
      stopping = false
    },
  }
}
