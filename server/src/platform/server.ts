import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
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

function safeError(error: unknown): Error {
  const safe = new Error('Server error')
  safe.stack = safe.toString()
  try {
    if (error instanceof Error) {
      if (['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'DatabaseTimeout'].includes(error.name)) safe.name = error.name
      if (error.message.startsWith('Invalid environment.')) safe.message = 'Invalid environment'
      if (error.message.startsWith('Migration ')) safe.message = 'Migration failed'
      if (error.message.includes('ECONNREFUSED')) safe.message = 'Connection refused'
      const code = 'code' in error ? error.code : undefined
      if (typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code)) safe.message += ' ' + code
      const frames = error.stack?.split('\n', 12).slice(1) ?? []
      const locations = frames.flatMap(line => line.match(/(\/src\/[\w./-]{1,160}\.ts:\d+:\d+)\)?$/)?.[1] ?? [])
      safe.stack = [safe.toString(), ...locations.map(frame => '    at ' + frame)].join('\n')
    }
  } catch {
    safe.stack = safe.toString()
  }
  return safe
}

export async function runServer(source: readonly Module[] | Promise<readonly Module[]>, env: Record<string, string | undefined>): Promise<RunningServer> {
  const final = createLog({
    write(line) {
      try {
        writeFileSync(1, line + '\n')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EAGAIN') writeFileSync(2, line + '\n')
      }
    },
  })
  let listening = false
  let drainTimeout = false
  let reason = 'exit'
  let failure: unknown
  process.once('uncaughtExceptionMonitor', (error, origin) => {
    reason = !listening ? 'start_failed' : origin === 'unhandledRejection' ? 'rejection' : 'uncaught'
    failure = error
  })
  process.once('exit', exitStatus => {
    const fields = { reason, exitStatus, uptimeMs: Math.round(process.uptime() * 1000), drainTimeout }
    try {
      if (reason === 'SIGINT' || reason === 'SIGTERM') final.info('server.stopped', fields)
      else final.error('server.exited', { ...fields, error: reason === 'exit' ? undefined : safeError(failure) })
    } catch {
      return
    }
  })

  const modules = await source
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
  listening = true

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
        drainTimeout = true
        log.warn('server.drain_timeout', { drainMs: DRAIN_MS })
        if ('closeAllConnections' in server) server.closeAllConnections()
      }
      await sent
      await db.close()
      reason = signal
    })())

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      stop(signal).then(
        () => process.exit(0),
        error => {
          log.error('server.stop_failed', { error })
          reason = 'stop_failed'
          failure = error
          process.exit(1)
        },
      )
    })
  }
  log.info('server.listening', { host, port, version: config.version })
  return { port, stop }
}
