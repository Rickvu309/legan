import pg from 'pg'
import type { Secret } from './config.ts'
import type { Log } from './log.ts'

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

function resolvePoolMax(explicit: number | undefined): number {
  const raw = explicit ?? (process.env['LEGAN_PG_POOL_MAX']?.trim() ? Number(process.env['LEGAN_PG_POOL_MAX']) : DEFAULT_POOL_MAX)
  if (!Number.isFinite(raw)) return DEFAULT_POOL_MAX
  return Math.min(MAX_POOL_MAX, Math.max(MIN_POOL_MAX, Math.trunc(raw)))
}

export function createDb(url: Secret<string>, log: Log, options: { max?: number } = {}): Db {
  const pool = new pg.Pool({ connectionString: url.reveal(), max: resolvePoolMax(options.max), connectionTimeoutMillis: 3000 })
  pool.on('error', error => log.warn('db.idle_client_error', { error: error.message }))

  const listeners = new Set<() => Promise<void>>()

  async function listen(channel: string, onNotify: (payload: string | null) => void): Promise<() => Promise<void>> {
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(channel)) throw new Error(`Invalid channel name ${JSON.stringify(channel)}`)
    let client: pg.Client | null = null
    let stopped = false
    let retry: NodeJS.Timeout | undefined

    const connect = async (): Promise<void> => {
      const next = new pg.Client({ connectionString: url.reveal(), connectionTimeoutMillis: 3000 })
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
        await next.query(`listen ${channel}`)
      } catch (error) {
        next.removeAllListeners('end')
        await next.end().catch(() => {})
        throw error
      }
      if (stopped) await next.end().catch(() => {})
      else client = next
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
      lost.removeAllListeners('end')
      void lost.end().catch(() => {})
      schedule(250)
    }

    await connect()
    const stop = async () => {
      stopped = true
      clearTimeout(retry)
      listeners.delete(stop)
      const current = client
      client = null
      current?.removeAllListeners('end')
      await current?.end().catch(() => {})
    }
    listeners.add(stop)
    return stop
  }

  return {
    query: (sql, params) => run(pool, sql, params),
    listen,
    async tx(fn) {
      const client = await pool.connect()
      const hooks: Array<() => void> = []
      let broken: unknown
      try {
        await client.query('begin')
        const result = await fn({ query: (sql, params) => run(client, sql, params), afterCommit: hook => void hooks.push(hook) })
        await client.query('commit')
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
          broken = rollbackError
        }
        throw error
      } finally {
        client.release(broken instanceof Error ? broken : undefined)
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
      await Promise.all([...listeners].map(stop => stop()))
      await pool.end()
    },
  }
}
