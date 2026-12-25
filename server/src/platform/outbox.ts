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
  let timer: NodeJS.Timeout | undefined
  let clearedAt = -Infinity

  const at = (ms: number) => new Date(clock.now().getTime() + ms)

  async function deliverDue(): Promise<number> {
    const topics = [...handlers.keys()]
    if (!topics.length) return 0
    let delivered = 0
    for (;;) {
      const { rows } = await db.query<Claimed>(
        `update platform_outbox set attempts = attempts + 1, next_attempt_at = $2
         where id in (
           select id from platform_outbox
           where delivered_at is null and next_attempt_at <= $1 and topic = any($3)
           order by id limit 20 for update skip locked)
         returning id, topic, key, payload, attempts`,
        [clock.now(), at(leaseMs), topics],
      )
      if (!rows.length) return delivered
      rows.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0))
      for (const row of rows) {
        const handler = handlers.get(row.topic)
        if (!handler) continue
        try {
          await handler({ topic: row.topic, key: row.key, payload: row.payload, attempt: row.attempts })
          await db.query('update platform_outbox set delivered_at = $2, last_error = null where id = $1', [row.id, clock.now()])
          delivered++
        } catch (error) {
          const retryMs = toldToWait(error) ?? Math.min(1000 * 2 ** row.attempts, 10 * 60_000)
          const message = error instanceof Error ? error.message : String(error)
          await db.query('update platform_outbox set next_attempt_at = $2, last_error = $3 where id = $1', [row.id, at(retryMs), message])
          log.warn('outbox.handler_failed', { topic: row.topic, outboxId: row.id, outboxKey: named(row.key), attempt: row.attempts, retryMs, error })
        }
      }
    }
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
    } while (again)
    await clearDelivered().catch((error: unknown) => log.warn('outbox.clear_failed', { error }))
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
      await running?.catch(() => 0)
    },
  }
}
