import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import type { Hono } from 'hono'
import pg from 'pg'
import { fixedClock, type FixedClock } from '../clock.ts'
import { Secret, type Config } from '../config.ts'
import { createDb } from '../db.ts'
import { diskFileStore } from '../files.ts'
import { createApp } from '../http.ts'
import { createLog } from '../log.ts'
import { memoryMail, type MemoryMail } from '../mail.ts'
import { migrate } from '../migrate.ts'
import type { Env, Module, Platform } from '../module.ts'
import { createOutbox } from '../outbox.ts'

export { fixedClock, type FixedClock } from '../clock.ts'
export { memoryMail, type MemoryMail } from '../mail.ts'

export const TEST_SITE_ORIGIN = 'https://legan.test'

export type TestPlatform = Platform & {
  clock: FixedClock
  mail: MemoryMail
  // Every log line this platform wrote, parsed.
  logs: Array<Record<string, unknown>>
  // The database this platform owns. Pass it to testPlatform({ database }) to open it again, as a restarted process would.
  database: string
  close(): Promise<void>
}

type Server = { url: (database: string) => string; admin: pg.Pool; stop: () => Promise<void> }

// One Postgres per test process, shared by every testPlatform in it. It stops shortly after the last platform closes.
let server: Promise<Server> | null = null
let open = 0
let stopTimer: NodeJS.Timeout | undefined

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port'))))
    })
  })
}

async function boot(): Promise<Server> {
  const port = await freePort()
  const dir = mkdtempSync(join(tmpdir(), 'legan-pg-'))
  const postgres = new EmbeddedPostgres({ databaseDir: dir, port, user: 'legan', password: 'legan', persistent: false, onLog: () => {} })
  await postgres.initialise()
  await postgres.start()
  const url = (database: string) => `postgres://legan:legan@127.0.0.1:${port}/${database}`
  const admin = new pg.Pool({ connectionString: url('postgres'), max: 2 })
  admin.on('error', () => {})
  return {
    url,
    admin,
    stop: async () => {
      await admin.end()
      await postgres.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

function release() {
  open--
  if (open > 0) return
  stopTimer = setTimeout(() => {
    const stopping = server
    server = null
    void stopping?.then(s => s.stop())
  }, 100)
}

export type TestPlatformOptions = { database?: string; start?: Date; edgeSecret?: string }

// A platform on a fresh database: a fixed clock, files in a temp folder, mail kept in memory, logs kept in `logs`.
// Call close() when the test file is done, or the test process never exits: after(() => platform.close()).
export async function testPlatform(options: TestPlatformOptions = {}): Promise<TestPlatform> {
  open++
  clearTimeout(stopTimer)
  server ??= boot()
  let s: Server
  try {
    s = await server
  } catch (error) {
    server = null
    release()
    throw error
  }
  const database = options.database ?? `test_${process.pid}_${Math.random().toString(36).slice(2, 10)}`
  if (!options.database) await s.admin.query(`create database ${database}`)

  const config: Config = {
    databaseUrl: new Secret(s.url(database)),
    port: 0,
    siteOrigin: TEST_SITE_ORIGIN,
    filesDir: mkdtempSync(join(tmpdir(), 'legan-files-')),
    logLevel: 'debug',
    edgeSecret: options.edgeSecret ? new Secret(options.edgeSecret) : null,
  }
  const clock = fixedClock(options.start)
  const logs: Array<Record<string, unknown>> = []
  const log = createLog({ level: 'debug', now: clock.now, write: line => void logs.push(JSON.parse(line) as Record<string, unknown>) })
  const db = createDb(config.databaseUrl, log)
  const outbox = createOutbox({ db, clock, log })
  const shutdown = new AbortController()
  let closed = false
  return {
    config,
    db,
    log,
    clock,
    outbox,
    files: diskFileStore(config.filesDir),
    mail: memoryMail(),
    shutdown: shutdown.signal,
    logs,
    database,
    async close() {
      if (closed) return
      closed = true
      shutdown.abort()
      await outbox.stop()
      await db.close()
      rmSync(config.filesDir, { recursive: true, force: true })
      release()
    },
  }
}

// A test platform with these modules migrated and their routes mounted. Send requests with app.request(path, init).
export async function testApp(modules: readonly Module[], options: TestPlatformOptions = {}): Promise<{ app: Hono<Env>; platform: TestPlatform }> {
  const platform = await testPlatform(options)
  await migrate(platform.db, modules)
  return { app: createApp(modules, platform), platform }
}
