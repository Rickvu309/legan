import pg from 'pg'
import type { Secret } from './config.ts'
import type { Log } from './log.ts'
import { createSlowQueries } from './slowQueries.ts'

export type Row = Record<string, unknown>
export type QueryResult<R extends Row> = { rows: R[]; rowCount: number }
export type Queryable = { query<R extends Row = Row>(sql: string, params?: readonly unknown[]): Promise<QueryResult<R>> }

export type Tx = Queryable & { afterCommit(fn: () => void): void }

export type Db = Queryable & {
  tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>
  listen(channel: string, onNotify: (payload: string | null) => void): Promise<() => Promise<void>>
  ping(): Promise<boolean>
  close(): Promise<void>
}

async function run<R extends Row>(client: pg.Pool | pg.PoolClient, sql: string, params?: readonly unknown[]): Promise<QueryResult<R>> {
  const result = await client.query<R>(sql, params ? [...params] : undefined)
  return { rows: result.rows, rowCount: result.rowCount ?? 0 }
}

const DEFAULT_POOL_MAX = 20
const MIN_POOL_MAX = 1
const MAX_POOL_MAX = 200
const LISTEN_CHECK_MS = 5000
const LISTEN_ANSWER_MS = 3000
const CONNECT_MS = 3000

function resolvePoolMax(explicit: number | undefined): number {
  const raw = explicit ?? (process.env['LEGAN_PG_POOL_MAX']?.trim() ? Number(process.env['LEGAN_PG_POOL_MAX']) : DEFAULT_POOL_MAX)
  if (!Number.isFinite(raw)) return DEFAULT_POOL_MAX
  return Math.min(MAX_POOL_MAX, Math.max(MIN_POOL_MAX, Math.trunc(raw)))
}

export function createDb(url: Secret<string>, log: Log, options: { max?: number; connectMs?: number; listenCheckMs?: number; listenAnswerMs?: number; slowMs?: number } = {}): Db {
  const connectionTimeoutMillis = options.connectMs ?? CONNECT_MS
  const pool = new pg.Pool({ connectionString: url.reveal(), max: resolvePoolMax(options.max), connectionTimeoutMillis })
  pool.on('error', error => log.warn('db.idle_client_error', { error: error.message }))
  const slow = createSlowQueries(log, options.slowMs)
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

  return {
    query: (sql, params) => timed(sql, () => run(pool, sql, params)),
    listen,
    async tx(fn) {
      const client = await pool.connect()
      const hooks: Array<() => void> = []
      let unusable: Error | undefined
      let failed: unknown
      const query: Queryable['query'] = async (sql, params) => {
        try {
          return await timed(sql, () => run(client, sql, params))
        } catch (error) {
          failed ??= error
          throw error
        }
      }
      try {
        await client.query('begin')
        const result = await fn({ query, afterCommit: hook => void hooks.push(hook) })
        const gone = lostClients.get(client)
        if (gone) throw gone
        const { command } = await timed('commit', () => client.query('commit'))
        if (command !== 'COMMIT') throw new Error(`Nothing was saved, because a query in the transaction failed: ${failed instanceof Error ? failed.message : String(failed)}`, { cause: failed })
        for (const hook of hooks) {
          try {
            hook()
          } catch (error) {
            log.error('db.after_commit_failed', { error })
          }
        }
        return result
      } catch (error) {
        try {
          await client.query('rollback')
        } catch (rollbackError) {
          unusable = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError))
        }
        throw error
      } finally {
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
}
