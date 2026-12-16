import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import { systemClock } from './clock.ts'
import { loadConfig } from './config.ts'
import { createDb } from './db.ts'
import { diskFileStore } from './files.ts'
import { createApp } from './http.ts'
import { createLog } from './log.ts'
import { unconfiguredMail } from './mail.ts'
import { migrate } from './migrate.ts'
import type { Module, Platform } from './module.ts'
import { createOutbox } from './outbox.ts'

export type RunningServer = { port: number; stop(signal: string): Promise<void> }

// Railway sends SIGTERM, then SIGKILL when its drain time ends; set RAILWAY_DEPLOYMENT_DRAINING_SECONDS above this.
const DRAIN_MS = 25_000

// The backend process: load config, migrate, serve, and stop cleanly on SIGTERM or SIGINT.
// Stopping refuses new connections, ends server-sent event streams (platform.shutdown aborts), lets requests in
// flight finish for up to 25 seconds, finishes the outbox batch in hand, closes the pool, and exits 0.
export async function runServer(modules: readonly Module[], env: Record<string, string | undefined>): Promise<RunningServer> {
  const config = loadConfig(env)
  const log = createLog({ level: config.logLevel })
  const db = createDb(config.databaseUrl, log)
  const outbox = createOutbox({ db, clock: systemClock, log })
  const shutdown = new AbortController()
  const platform: Platform = {
    config,
    db,
    log,
    clock: systemClock,
    outbox,
    files: diskFileStore(config.filesDir),
    mail: unconfiguredMail,
    shutdown: shutdown.signal,
  }

  log.info('server.migrated', { applied: await migrate(db, modules) })
  const app = createApp(modules, platform)
  outbox.start()
  const server = serve({ fetch: app.fetch, port: config.port })
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  log.info('server.listening', { port })

  let stopping: Promise<void> | null = null
  const stop = (signal: string) =>
    (stopping ??= (async () => {
      log.info('server.stopping', { signal, drainMs: DRAIN_MS })
      shutdown.abort()
      const closed = new Promise<boolean>(resolve => server.close(() => resolve(true)))
      if ('closeIdleConnections' in server) server.closeIdleConnections()
      const drain = new AbortController()
      const drained = await Promise.race([closed, sleep(DRAIN_MS, false, { signal: drain.signal }).catch(() => false)])
      drain.abort()
      if (!drained) {
        log.warn('server.drain_timeout', { drainMs: DRAIN_MS })
        if ('closeAllConnections' in server) server.closeAllConnections()
      }
      await outbox.stop()
      await db.close()
      log.info('server.stopped', {})
    })())

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      stop(signal).then(
        () => process.exit(0),
        error => {
          log.error('server.stop_failed', { error })
          process.exit(1)
        },
      )
    })
  }
  return { port, stop }
}
