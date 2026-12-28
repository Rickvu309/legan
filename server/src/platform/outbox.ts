import type { Clock } from './clock.ts'
import days from './days.json' with { type: 'json' }
import { DatabaseTimeout, type Db, type Tx } from './db.ts'
import type { Log } from './log.ts'

export type OutboxMessage<T = unknown> = { topic: string; key: string; payload: T; attempt: number; waits: number }
type OrderedBy = { accountId: string; address?: never; order?: never } | { address: string; accountId?: never; order?: never } | { order: 'none'; accountId?: never; address?: never }
type OutboxPayload = OrderedBy & Record<string, unknown>
export type OutboxHandler<T = unknown> = (message: OutboxMessage<T>) => Promise<void>
export type Need = 'converter' | 'chat' | 'line'
type Needs<T> = (payload: T) => readonly Need[]

export type Outbox = {
  add(tx: Tx, topic: string, key: string, payload: OutboxPayload): Promise<void>
  addAll(tx: Tx, topic: string, messages: ReadonlyArray<{ key: string; payload: OutboxPayload }>): Promise<void>
  on<T>(topic: string, handler: OutboxHandler<T>, needs?: Needs<T>): void
  atMost(need: Need, places: number): void
  waiting<T>(topics: readonly string[]): Promise<T[]>
  tries(topic: string, key: string): Promise<{ failures: number; waits: number } | null>
  forget(topic: string, before: Date): Promise<number>
  drain(): Promise<number>
  start(): void
  stop(): Promise<void>
}

export type OutboxOptions = { db: Db; clock: Clock; log: Log; leaseMs?: number; pollMs?: number }

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const CLEAR_BATCH = 500
const PLACES = 4
const PLACES_FOR_NEEDS = PLACES - 1
const LOOK_AHEAD = 1000
const LOOK_AHEAD_PER_GROUP = 100
const SEARCH_AGAIN_MS = 1000
const RENEWALS_PER_LEASE = 3
const LONG_IN_HAND_MS = 5 * 60_000
const LEAST_NOT_DUE_MS = 1000
const CLAIM_LIMITS = { work: 'claiming a message', lockMs: 1000 }

const GROUP = "coalesce(payload->>'accountId', payload->>'address', id::text)"
const IN_HAND = 'delivered_at is null and attempts > 0 and last_error is null'

type Due = { id: string; group: string; topic: string; payload: unknown; unordered: boolean }
type Queued = Pick<Due, 'id' | 'group' | 'topic'> & { needed: readonly Need[]; round: string; seenAt: number }
type Claimed = { id: string; topic: string; key: string; payload: unknown; attempts: number; claims: number; waits: number }

const claimOf = (row: Claimed) => [row.id, row.attempts, row.claims]

const named = (key: string): string => (/^[\w.:-]+$/.test(key) ? key : '[hidden]')

function toldToWait(error: unknown): number | null {
  const ms = error instanceof Error && 'retryAfterMs' in error ? error.retryAfterMs : null
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : null
}

function notDueFor(error: unknown): number | null {
  const ms = error instanceof Error && 'notDueMs' in error ? error.notDueMs : null
  return typeof ms === 'number' && Number.isFinite(ms) ? Math.max(ms, LEAST_NOT_DUE_MS) : null
}

export function createOutbox({ db, clock, log, leaseMs = 60_000, pollMs = 15_000 }: OutboxOptions): Outbox {
  const handlers = new Map<string, OutboxHandler>()
  const needs = new Map<string, Needs<unknown>>()
  const most = new Map<Need, number>()
  const inHand = new Map<string, Promise<void>>()
  let running: Promise<number> | null = null
  let wake: (() => void) | null = null
  let again = false
  let started = false
  let stopping = false
  let timer: NodeJS.Timeout | undefined
  let clearedAt = -Infinity

  const isOpen = () => !stopping
  const isAsked = () => again

  const at = (ms: number) => new Date(clock.now().getTime() + ms)

  const mine = 'id = $1 and attempts = $2 and claims = $3 and delivered_at is null'

  function keep(row: Claimed): () => Promise<void> {
    const since = clock.now().getTime()
    let isLong = false
    let renewing: Promise<void> = Promise.resolve()
    const renew = async () => {
      try {
        await db.query(`update platform_outbox set next_attempt_at = $4 where ${mine}`, [...claimOf(row), at(leaseMs)])
      } catch (error) {
        log.warn('outbox.renew_failed', { topic: row.topic, outboxId: row.id, error })
      }
    }
    const renewal = setInterval(() => {
      const heldMs = clock.now().getTime() - since
      if (!isLong && heldMs >= LONG_IN_HAND_MS) {
        isLong = true
        log.warn('outbox.long_in_hand', { topic: row.topic, outboxId: row.id, heldMs })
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
      await handler({ topic: row.topic, key: row.key, payload: row.payload, attempt: row.attempts, waits: row.waits })
    } catch (error) {
      failed = { error }
    }
    await letGo()
    if (!failed) {
      const { rowCount } = await db.query(`update platform_outbox set delivered_at = $4, last_error = null where ${mine}`, [...claimOf(row), clock.now()])
      return rowCount === 1
    }
    const { error } = failed
    const message = error instanceof Error ? error.message : String(error)
    const notDueMs = notDueFor(error)
    if (notDueMs !== null) {
      await db.query(`update platform_outbox set attempts = attempts - 1, next_attempt_at = $4, last_error = $5 where ${mine}`, [...claimOf(row), at(notDueMs), message])
      return false
    }
    const waitMs = toldToWait(error)
    const retryMs = waitMs ?? Math.min(1000 * 2 ** row.attempts, 10 * 60_000)
    await db.query(`update platform_outbox set attempts = attempts - $6, waits = waits + $6, next_attempt_at = $4, last_error = $5 where ${mine}`, [...claimOf(row), at(retryMs), message, waitMs === null ? 0 : 1])
    log.warn('outbox.handler_failed', { topic: row.topic, outboxId: row.id, outboxKey: named(row.key), attempt: row.attempts, waits: row.waits, isWait: waitMs !== null, retryMs, error })
    return false
  }

  async function look(topics: string[]): Promise<Due[]> {
    const { rows } = await db.query<Due>(
      `select id, "group", topic, payload, unordered from (
         select id, "group", topic, payload, unordered,
                row_number() over (partition by unordered, case when unordered then topic else "group" end order by id) as place
         from (
           select id, ${GROUP} as "group", topic, case when topic = any($5) then payload end as payload,
                  payload->>'accountId' is null and payload->>'address' is null as unordered
           from platform_outbox
           where delivered_at is null and next_attempt_at <= $1 and topic = any($2)) waiting) due
       where (unordered or place <= $3) and "group" not in (select ${GROUP} from platform_outbox where ${IN_HAND} and next_attempt_at > $1)
       order by place, id limit $4`,
      [clock.now(), topics, LOOK_AHEAD_PER_GROUP, LOOK_AHEAD, [...needs.keys()]],
    )
    return rows
  }

  function claim({ id, group }: Pick<Due, 'id' | 'group'>): Promise<Claimed | undefined> {
    return db.tx(async tx => {
      await tx.query("select pg_advisory_xact_lock(hashtextextended('outbox:' || $1, 0))", [group])
      const { rows } = await tx.query<Claimed>(
        `update platform_outbox set attempts = attempts + 1, claims = claims + 1, next_attempt_at = $3, last_error = null
         where id = $1 and delivered_at is null and next_attempt_at <= $2
           and not exists (select 1 from platform_outbox where ${IN_HAND} and next_attempt_at > $2 and ${GROUP} = $4)
         returning id, topic, key, payload, attempts, claims, waits`,
        [id, clock.now(), at(leaseMs), group],
      )
      return rows[0]
    }, CLAIM_LIMITS)
  }

  async function deliverDue(): Promise<number> {
    const topics = [...handlers.keys()]
    let failed: { error: unknown } | null = null
    let delivered = 0
    let due: Queued[] = []
    const taken = new Map<string, Queued>()
    const turns = new Map<string, number>()
    let turn = 0
    let lookedAt = -Infinity
    let isSearched = false
    let isWoken = false
    let claimsFailed = 0
    const heldUntil = new Map<string, number>()
    let woken = Promise.withResolvers<void>()

    again = false
    wake = () => {
      isWoken = true
      woken.resolve()
    }

    const fail = (error: unknown, others: number) => {
      failed ??= { error }
      if (others) log.warn('outbox.step_failed', { inHand: others, error })
    }

    const take = (row: Claimed, one: Queued) => {
      const { group } = one
      const handler = handlers.get(row.topic)
      const work = (handler ? deliver(row, handler) : Promise.resolve(false))
        .then(isDelivered => void (delivered += Number(isDelivered)), (error: unknown) => fail(error, inHand.size - 1))
        .finally(() => {
          inHand.delete(group)
          taken.delete(group)
          if (!due.some(other => other.group === group)) isSearched = false
          wake?.()
        })
      inHand.set(group, work)
      turn++
      for (const other of [one, ...due]) if (other.group === group && (other.round === one.round || !isFull(other.needed))) turns.set(other.round, turn)
      taken.set(group, one)
    }

    const isFull = (needed: readonly Need[]) => {
      if (!needed.length) return false
      const others = [...taken.values()].map(one => one.needed).filter(each => each.length)
      return others.length >= PLACES_FOR_NEEDS || needed.some(need => others.filter(each => each.includes(need)).length >= (most.get(need) ?? PLACES_FOR_NEEDS))
    }
    const turnOf = ({ round }: Queued) => turns.get(round) ?? 0
    const free = () => {
      const seen = new Set<string>()
      const waiting = new Set<string>()
      let next: Queued | undefined
      for (const one of due) {
        const line = `${one.topic} ${one.group}`
        if (seen.has(one.group) || waiting.has(line) || inHand.has(one.group)) continue
        if (isFull(one.needed)) {
          waiting.add(line)
          continue
        }
        seen.add(one.group)
        if (!next || turnOf(one) < turnOf(next)) next = one
      }
      return next
    }

    async function search(failedNow: ReadonlySet<string>): Promise<void> {
      const held = new Set(inHand.keys())
      const seenAt = clock.now().getTime()
      again = false
      isSearched = true
      lookedAt = seenAt
      const found = (await look(topics)).filter(({ group }) => !failedNow.has(group) && (heldUntil.get(group) ?? -Infinity) <= seenAt)
      const groups = new Set(found.map(({ group }) => group))
      due = [...due.filter(({ group }) => held.has(group) && !groups.has(group)), ...found.map(({ id, group, topic, payload, unordered }) => {
        const needed = needs.get(topic)?.(payload) ?? []
        const round = unordered ? `topic ${topic}` : `group ${needed.join()} ${group}`
        return { id, group, topic, needed, round, seenAt }
      })]
      const listed = new Set(due.map(({ round }) => round))
      const kept = new Set([...listed, ...[...taken.values()].map(({ round }) => round)])
      for (const round of turns.keys()) if (!kept.has(round)) turns.delete(round)
      for (const round of listed) if (!turns.has(round)) turns.set(round, ++turn)
    }

    async function fill(): Promise<void> {
      const failedNow = new Set<string>()
      while (inHand.size < PLACES && isOpen()) {
        const now = clock.now().getTime()
        const fresh = due.filter(({ seenAt }) => now - seenAt < leaseMs / 2)
        if (fresh.length < due.length) isSearched = false
        due = fresh
        if (again ? !free() || now - lookedAt >= SEARCH_AGAIN_MS : !free() && !isSearched) await search(failedNow)
        const next = free()
        if (!next) return
        const { id, group } = next
        let row: Claimed | undefined
        try {
          row = await claim(next)
          claimsFailed = 0
        } catch (error) {
          const isHeld = error instanceof DatabaseTimeout && error.kind === 'lock'
          if (isHeld) heldUntil.set(group, clock.now().getTime() + pollMs)
          else if (++claimsFailed > 1) throw error
          log.warn('outbox.step_failed', { inHand: inHand.size, topic: next.topic, outboxId: id, error })
          failedNow.add(group)
          due = due.filter(one => one.group !== group)
          continue
        }
        due = due.filter(one => (row ? one.id !== id : one.group !== group))
        if (row) take(row, next)
        else isSearched = false
      }
    }

    while (topics.length) {
      isWoken = false
      woken = Promise.withResolvers<void>()
      await fill().catch((error: unknown) => {
        isSearched = false
        fail(error, inHand.size)
      })
      if (isWoken) continue
      if (!inHand.size) break
      await woken.promise
    }
    if (failed) throw (failed as { error: unknown }).error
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
    do total += await deliverDue()
    while (isAsked() && isOpen())
    if (isOpen()) await clearDelivered().catch((error: unknown) => log.warn('outbox.clear_failed', { error }))
    return total
  }

  function drain(): Promise<number> {
    if (running) {
      again = true
      wake?.()
      return running
    }
    running = loop().finally(() => {
      running = null
      if (isAsked()) kick()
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
        [topic, key, JSON.stringify(payload), clock.now()],
      )
      tx.afterCommit(kick)
    },
    async addAll(tx, topic, messages) {
      if (!messages.length) return
      await tx.query(
        `insert into platform_outbox (topic, key, payload, created_at, next_attempt_at)
         select $1, key, payload, $4, $4 from unnest($2::text[], $3::jsonb[]) with ordinality as message(key, payload, place) order by place on conflict (topic, key) do nothing`,
        [topic, messages.map(({ key }) => key), messages.map(({ payload }) => JSON.stringify(payload)), clock.now()],
      )
      tx.afterCommit(kick)
    },
    on(topic, handler, needed) {
      if (handlers.has(topic)) throw new Error(`The outbox topic ${topic} already has a handler.`)
      handlers.set(topic, handler as OutboxHandler)
      if (needed) needs.set(topic, needed as Needs<unknown>)
    },
    atMost(need, places) {
      most.set(need, places)
    },
    async waiting<T>(topics: readonly string[]) {
      const { rows } = await db.query<{ payload: T }>('select payload from platform_outbox where delivered_at is null and topic = any($1)', [topics])
      return rows.map(row => row.payload)
    },
    async tries(topic, key) {
      const { rows } = await db.query<{ failures: number; waits: number }>('select attempts as failures, waits from platform_outbox where topic = $1 and key = $2 and delivered_at is null', [topic, key])
      return rows[0] ?? null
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
