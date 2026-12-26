import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import { systemClock } from './clock.ts'
import { loadConfig } from './config.ts'
import { createDb } from './db.ts'
import { intervals } from './every.ts'
import { diskFileStore, s3FileStore } from './files.ts'
import { createApp } from './http.ts'
import { createLog } from './log.ts'
import { configuredMail, unconfiguredMail } from './mail.ts'
import { migrate } from './migrate.ts'
import type { Module, Platform } from './module.ts'
import { createOutbox } from './outbox.ts'

export type RunningServer = { port: number; stop(signal: string): Promise<void> }

const DRAIN_MS = 25_000

export async function runServer(modules: readonly Module[], env: Record<string, string | undefined>): Promise<RunningServer> {
  const config = loadConfig(env)
  const log = createLog({ level: config.logLevel })
  const db = createDb(config.databaseUrl, log)
  const outbox = createOutbox({ db, clock: systemClock, log })
  const shutdown = new AbortController()
  const mail = configuredMail(config)
  if (mail === unconfiguredMail) log.warn('mail.unconfigured', { message: 'RESEND_API_KEY and MAIL_FROM are not set, so every email fails and sign-in answers mail_failed.' })
  const platform: Platform = {
    config,
    db,
    log,
    clock: systemClock,
    outbox,
    files: config.s3 ? s3FileStore(config.s3) : diskFileStore(config.filesDir),
    mail,
    shutdown: shutdown.signal,
    every: intervals(shutdown.signal, log),
  }

  log.info('server.migrated', { applied: await migrate(db, modules) })
  const app = createApp(modules, platform)
  outbox.start()
  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host })
  await once(server, 'listening')
  const { address: host, port } = server.address() as AddressInfo
  log.info('server.listening', { host, port, version: config.version })

  let stopping: Promise<void> | null = null
  const stop = (signal: string) =>
    (stopping ??= (async () => {
      log.info('server.stopping', { signal, drainMs: DRAIN_MS })
      shutdown.abort()
      const sent = outbox.stop()
      const closed = new Promise<boolean>(resolve => server.close(() => resolve(true)))
      if ('closeIdleConnections' in server) server.closeIdleConnections()
      const drain = new AbortController()
      const drained = await Promise.race([closed, sleep(DRAIN_MS, false, { signal: drain.signal }).catch(() => false)])
      drain.abort()
      if (!drained) {
        log.warn('server.drain_timeout', { drainMs: DRAIN_MS })
        if ('closeAllConnections' in server) server.closeAllConnections()
      }
      await sent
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
