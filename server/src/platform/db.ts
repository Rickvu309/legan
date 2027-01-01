import { AsyncLocalStorage } from 'node:async_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import type { Secret } from './config.ts'
import type { Log } from './log.ts'
import { createSlowQueries } from './slowQueries.ts'

export type Row = Record<string, unknown>
export type QueryResult<R extends Row> = { rows: R[]; rowCount: number }
export type Queryable = { query<R extends Row = Row>(sql: string, params?: readonly unknown[]): Promise<QueryResult<R>> }

export type Tx = Queryable & { afterCommit(fn: () => void): void }

export type Limits = { work?: string; queryMs?: number; lockMs?: number; endsAt?: number }

const AGAIN_MS = 30_000
const around = new AsyncLocalStorage<{ beforeCommit?: (tx: Tx) => Promise<void>; endsAt?: number; enter?: (() => Promise<() => void>) | undefined }>()
const LOCKS_AGAIN_MS = 200

export async function retryLocks<T>(attempts: number, work: () => Promise<T>, exhausted: () => Error): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work()
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && (error.code === '40P01' || error.code === 'RUN_LOCKS_CHANGED'))) throw error
      if (attempt === attempts) throw exhausted()
      if (error.code === 'RUN_LOCKS_CHANGED') await sleep(LOCKS_AGAIN_MS)
    }
  }
}

export class DatabaseTimeout extends Error {
  readonly kind: 'query' | 'lock' | 'connection'
  readonly work: string
  readonly retryAfterMs = AGAIN_MS
  constructor(kind: DatabaseTimeout['kind'], work: string, limitMs: number) {
    super(`The database took too long (${kind}, limit ${limitMs} ms, ${work}).`)
    this.name = 'DatabaseTimeout'
    this.kind = kind
    this.work = work
  }
}

export type Db = Queryable & {
  readonly connections: number
  tx<T>(fn: (tx: Tx) => Promise<T>, limits?: Limits): Promise<T>
  during<T>(beforeCommit: (tx: Tx) => Promise<void>, work: () => Promise<T>): Promise<T>
  endingAt<T>(endsAt: number, work: () => Promise<T>, enter?: () => Promise<() => void>): Promise<T>
  sooner<T>(endsAt: number, work: () => Promise<T>): Promise<T>
  apart<T>(work: () => T): T
  listen(channel: string, onNotify: (payload: string | null) => void): Promise<() => Promise<void>>
  ping(): Promise<boolean>
  close(): Promise<void>
}

type Asked = pg.QueryConfig & { query_timeout?: number }

async function run<R extends Row>(asking: Promise<pg.QueryResult<R>>): Promise<QueryResult<R>> {
  const { rows, rowCount } = await asking
  return { rows, rowCount: rowCount ?? 0 }
}

const DEFAULT_POOL_MAX = 20
const MIN_POOL_MAX = 1
const MAX_POOL_MAX = 200
const LISTEN_CHECK_MS = 5000
const LISTEN_ANSWER_MS = 3000
const CONNECT_MS = 3000
const QUERY_MS = 30_000
const LOCK_MS = 10_000
const SILENT_MS = 5000
const ORDINARY = 'ordinary work'

const NO_ANSWER = 'Query read timeout'
const NO_CONNECTION = new Set(['timeout exceeded when trying to connect', 'Connection terminated due to connection timeout'])
const STOPPED = '57014'
const LOCK_NOT_GIVEN = '55P03'

const isSilent = (error: unknown): boolean => error instanceof Error && error.message === NO_ANSWER

function resolvePoolMax(explicit: number | undefined): number {
  const raw = explicit ?? (process.env['LEGAN_PG_POOL_MAX']?.trim() ? Number(process.env['LEGAN_PG_POOL_MAX']) : DEFAULT_POOL_MAX)
  if (!Number.isFinite(raw)) return DEFAULT_POOL_MAX
  return Math.min(MAX_POOL_MAX, Math.max(MIN_POOL_MAX, Math.trunc(raw)))
}

export function createDb(url: Secret<string>, log: Log, options: { max?: number; connectMs?: number; listenCheckMs?: number; listenAnswerMs?: number; slowMs?: number; silentMs?: number } & Pick<Limits, 'work' | 'queryMs' | 'lockMs'> = {}): Db {
  const connectionTimeoutMillis = options.connectMs ?? CONNECT_MS
  const { work: usual = ORDINARY, queryMs = QUERY_MS, lockMs = LOCK_MS, silentMs = SILENT_MS } = options
  const pool = new pg.Pool({ connectionString: url.reveal(), max: resolvePoolMax(options.max), connectionTimeoutMillis, statement_timeout: queryMs, lock_timeout: lockMs, query_timeout: queryMs + silentMs })
  const told = (error: unknown, { work = usual, queryMs: query = queryMs, lockMs: lock = lockMs }: Limits = {}): unknown => {
    if (!(error instanceof Error)) return error
    const code = 'code' in error ? error.code : null
    if (code === LOCK_NOT_GIVEN) return new DatabaseTimeout('lock', work, lock)
    if (code === STOPPED || isSilent(error)) return new DatabaseTimeout('query', work, query)
    return NO_CONNECTION.has(error.message) ? new DatabaseTimeout('connection', work, connectionTimeoutMillis) : error
  }
  pool.on('error', error => log.warn('db.idle_client_error', { error: error.message }))
  const slow = createSlowQueries(log, options.slowMs)
  let inUse = 0
  pool.on('acquire', () => inUse++)
  pool.on('release', () => inUse--)
  const counts = () => ({ inUse, idle: pool.idleCount, opening: pool.totalCount - pool.idleCount - inUse, waiting: pool.waitingCount })
  const acquire = (limits: Limits = {}, started = performance.now()) => pool.connect().then(client => {
    slow.waited(performance.now() - started, counts)
    return client
  }, (error: unknown) => {
    const code = error instanceof Error && 'code' in error ? error.code : null
    const driverError = typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : null
    const full = inUse === pool.options.max && error instanceof Error && error.message === 'timeout exceeded when trying to connect'
    if (!closed) slow.failed(full ? 'all in use' : 'not opened', { driverError, limitMs: connectionTimeoutMillis, work: limits.work ?? usual, ...counts() })
    throw told(error, limits)
  })
  const timed = async <T>(sql: string, ask: () => Promise<T>): Promise<T> => {
    const askedAt = performance.now()
    try {
      return await ask()
    } finally {
      slow.ended(sql, performance.now() - askedAt)
    }
  }
  const lostClients = new WeakMap<pg.ClientBase, Error>()
  pool.on('connect', client => client.on('error', error => {
    if (!lostClients.has(client)) lostClients.set(client, error)
  }))

  const listeners = new Set<() => Promise<void>>()
  let closed = false
  const checkMs = options.listenCheckMs ?? LISTEN_CHECK_MS
  const answerMs = options.listenAnswerMs ?? LISTEN_ANSWER_MS

  async function listen(channel: string, onNotify: (payload: string | null) => void): Promise<() => Promise<void>> {
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(channel)) throw new Error(`Invalid channel name ${JSON.stringify(channel)}`)
    if (closed) throw new Error('The database is closed.')
    let client: pg.Client | null = null
    let stopped = false
    let retry: NodeJS.Timeout | undefined
    let check: NodeJS.Timeout | undefined

    const subscribe = async (asked: pg.Client): Promise<void> => {
      const { promise: silent, reject } = Promise.withResolvers<never>()
      const deadline = setTimeout(() => reject(new Error(`No answer to listen within ${answerMs} ms`)), answerMs)
      try {
        await Promise.race([asked.query(`listen ${channel}`), silent])
      } finally {
        clearTimeout(deadline)
      }
    }
    const watch = (watched: pg.Client) => {
      check = setTimeout(async () => {
        const askedAt = performance.now()
        try {
          await subscribe(watched)
        } catch (error) {
          if (stopped || client !== watched) return
          log.warn('db.listen_lost', { channel, waitedMs: Math.round(performance.now() - askedAt), error: error instanceof Error ? error.message : String(error) })
          lose(watched)
          return
        }
        if (!stopped && client === watched) watch(watched)
      }, checkMs)
    }
    const connect = async (): Promise<void> => {
      const next = new pg.Client({ connectionString: url.reveal(), connectionTimeoutMillis })
      next.on('notification', message => {
        if (message.channel === channel) onNotify(message.payload ?? '')
      })
      next.on('error', error => {
        log.warn('db.listen_lost', { channel, error: error.message })
        lose(next)
      })
      next.on('end', () => lose(next))
      try {
        await next.connect()
        await subscribe(next)
      } catch (error) {
        next.removeAllListeners('end')
        await next.end().catch(() => {})
        throw error
      }
      if (stopped) {
        await next.end().catch(() => {})
        return
      }
      client = next
      watch(next)
    }
    const schedule = (delay: number) => {
      retry = setTimeout(async () => {
        if (stopped) return
        try {
          await connect()
          if (!stopped) onNotify(null)
        } catch (error) {
          log.warn('db.listen_retry_failed', { channel, error: error instanceof Error ? error.message : String(error) })
          schedule(Math.min(delay * 2, 10_000))
        }
      }, delay)
    }
    const lose = (lost: pg.Client) => {
      if (stopped || client !== lost) return
      client = null
      clearTimeout(check)
      lost.removeAllListeners('end')
      void lost.end().catch(() => {})
      schedule(250)
    }

    const stop = async () => {
      stopped = true
      clearTimeout(retry)
      clearTimeout(check)
      listeners.delete(stop)
      const current = client
      client = null
      current?.removeAllListeners('end')
      await current?.end().catch(() => {})
    }
    listeners.add(stop)
    try {
      await connect()
    } catch (error) {
      listeners.delete(stop)
      throw error
    }
    return stop
  }

  const ordinaryQuery = async <R extends Row>(sql: string, params?: readonly unknown[]) => {
    const values = params && [...params]
    const client = await acquire()
    const { promise: lost, reject } = Promise.withResolvers<never>()
    client.once('error', reject)
    let failed: Error | undefined
    try {
      return await timed(sql, () => Promise.race([run(client.query<R>(sql, values)), lost]))
    } catch (error) {
      failed = error as Error
      throw told(error)
    } finally {
      client.off('error', reject)
      client.release(failed)
    }
  }
  const handle: Db = {
    connections: pool.options.max,
    query: (sql, params) => (around.getStore()?.endsAt === undefined ? ordinaryQuery(sql, params) : handle.tx(tx => tx.query(sql, params))),
    listen: (channel, onNotify) => handle.apart(() => listen(channel, onNotify)),
    apart: work => around.exit(work),
    during: (beforeCommit, work) => around.run({ ...around.getStore(), beforeCommit }, work),
    endingAt: (endsAt, work, enter) => around.run({ ...around.getStore(), endsAt, enter }, work),
    sooner(endsAt, work) {
      const before = around.getStore()
      return around.run({ ...before, endsAt: Math.min(endsAt, before?.endsAt ?? Infinity) }, work)
    },
    async tx(fn, limits = {}) {
      const { enter, ...entered } = around.getStore() ?? {}
      if (enter) {
        const leave = await enter()
        return around.run(entered, () => handle.tx(fn, limits)).finally(leave)
      }
      const { beforeCommit, endsAt: workEndsAt = Infinity } = entered
      const endsAt = Math.min(limits.endsAt ?? Infinity, workEndsAt)
      const leftMs = () => Math.max(1, Math.ceil(Math.min(limits.queryMs ?? queryMs, endsAt - performance.now())))
      let ended: DatabaseTimeout | undefined
      let isOver = false
      const end = () => (ended ??= new DatabaseTimeout('query', limits.work ?? usual, limits.queryMs ?? queryMs))
      const notEnded = () => {
        if (ended || performance.now() >= workEndsAt) throw end()
        if (isOver) throw new Error('The transaction is over, so this query was not asked.')
      }
      notEnded()
      const client = await acquire(limits)
      const hooks: Array<() => void> = []
      let unusable: Error | undefined
      let failed: unknown
      let timer: NodeJS.Timeout | undefined
      const untilEnd = <R>(work: Promise<R>): Promise<R> =>
        workEndsAt === Infinity ? work : Promise.race([work, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(end()), workEndsAt - performance.now())
        })])
      const ask = async <R extends Row>(sql: string, params?: readonly unknown[]): Promise<QueryResult<R>> => {
        notEnded()
        const ms = leftMs()
        try {
          if (endsAt < Infinity) await client.query({ text: `set local statement_timeout = ${ms}`, query_timeout: ms + silentMs } as Asked)
          notEnded()
          return await timed(sql, () => run(client.query<R>({ text: sql, values: params && [...params], query_timeout: ms + silentMs } as Asked)))
        } catch (error) {
          if (isSilent(error)) unusable = error as Error
          throw told(error, { ...limits, queryMs: ms })
        }
      }
      const query: Queryable['query'] = async (sql, params) => {
        try {
          return await ask(sql, params)
        } catch (error) {
          failed ??= error
          throw error
        }
      }
      const own = [...(limits.queryMs === undefined ? [] : [`statement_timeout = ${limits.queryMs}`]), ...(limits.lockMs === undefined ? [] : [`lock_timeout = ${limits.lockMs}`])]
      try {
        await client.query(['begin', ...own.map(limit => `set local ${limit}`)].join('; '))
        const tx: Tx = { query, afterCommit: hook => void hooks.push(hook) }
        const result = await untilEnd(fn(tx).then(async made => {
          await beforeCommit?.(tx)
          return made
        }))
        const gone = lostClients.get(client)
        if (gone) throw gone
        if (ended) throw ended
        isOver = true
        const { command } = await timed('commit', () => client.query({ text: 'commit', query_timeout: leftMs() + silentMs } as Asked))
        if (failed instanceof DatabaseTimeout && command !== 'COMMIT') throw failed
        if (command !== 'COMMIT') throw new Error(`Nothing was saved, because a query in the transaction failed: ${failed instanceof Error ? failed.message : String(failed)}`, { cause: failed })
        for (const hook of hooks) {
          try {
            around.exit(hook)
          } catch (error) {
            log.error('db.after_commit_failed', { error })
          }
        }
        return result
      } catch (error) {
        isOver = true
        if (isSilent(error)) unusable = error as Error
        if (!unusable) {
          try {
            await client.query({ text: 'rollback', query_timeout: silentMs } as Asked)
          } catch (rollbackError) {
            unusable = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError))
          }
        }
        throw told(error, limits)
      } finally {
        clearTimeout(timer)
        unusable = lostClients.get(client) ?? unusable
        if (unusable) log.warn('db.client_lost', { error: unusable.message })
        client.release(unusable)
      }
    },
    async ping() {
      let timer: NodeJS.Timeout | undefined
      const timeout = new Promise<boolean>(resolve => {
        timer = setTimeout(() => resolve(false), 2000)
      })
      const answer = pool.query('select 1').then(() => true, () => false)
      try {
        return await Promise.race([answer, timeout])
      } finally {
        clearTimeout(timer)
      }
    },
    async close() {
      closed = true
      await Promise.all([...listeners].map(stop => stop()))
      await pool.end()
      slow.close()
    },
  }
  return handle
}
