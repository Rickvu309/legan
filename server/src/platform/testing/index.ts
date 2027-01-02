import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Hono } from 'hono'
import pg from 'pg'
import { fixedClock, type FixedClock } from '../clock.ts'
import { loadConfig, workspaceSwitch, PACKAGE_VERSION, Secret, type Config } from '../config.ts'
import { createDb } from '../db.ts'
import { diskFileStore } from '../files.ts'
import { createApp } from '../http.ts'
import { createLog } from '../log.ts'
import { memoryMail, type MemoryMail } from '../mail.ts'
import { migrate } from '../migrate.ts'
import type { Env, Module, Platform } from '../module.ts'
import { createOutbox } from '../outbox.ts'
import { recordLocks, type LockKind, type LocksTaken } from './locks.ts'
import { assertOneAtATime, watchTransactions } from './sideBySide.ts'

export type { LockKind, LocksTaken } from './locks.ts'
export { fixedClock, type FixedClock } from '../clock.ts'
export { intervals } from '../every.ts'
export { diskFileStore } from '../files.ts'
export { memoryMail, type MemoryMail } from '../mail.ts'
export { inThisOrder, untilWaiting } from './holding.ts'
export { deadlocksIn, meetAtWrite } from './meeting.ts'
export { assertLinearWork } from './work.ts'
export { countAccount, emptyRows, eraseAccount, keptTables, ownsAddress, rehearseAccount, type EraseOptions } from '../erase.ts'

export const TEST_SITE_ORIGIN = 'https://legan.test'
export const TEST_TASK_ORIGIN = 'https://task.legan.test'
export const TEST_FACTORY_ORIGIN = 'https://factory.legan.test'
export const TEST_CONNECT_MS = 30_000

export const NO_MIGRATIONS: URL = new URL('../fixtures/no-migrations/', import.meta.url)

type WaitOptions = { during?: Promise<unknown>; seen?: () => string; intervalMs?: number; timeoutMs?: number }

export function waitFor<T>(what: string, work: Promise<T>, options?: WaitOptions): Promise<T>
export function waitFor(what: string, check: () => boolean | Promise<boolean>, options?: WaitOptions): Promise<void>
export async function waitFor<T>(what: string, work: Promise<T> | (() => boolean | Promise<boolean>), { during, seen, intervalMs = 10, timeoutMs = 30_000 }: WaitOptions = {}): Promise<T | void> {
  const stop = Promise.withResolvers<never>()
  const failure = (why: string, cause?: unknown) => new Error(`${why} waiting for ${what}${seen ? `. Saw: ${seen()}` : ''}`, { cause })
  const timer = setTimeout(() => stop.reject(failure('Timed out')), timeoutMs)
  during?.then(() => stop.reject(failure('Work ended while')), error => stop.reject(failure('Work failed while', error)))
  let done = false
  const look = async (check: () => boolean | Promise<boolean>) => {
    for (;;) {
      if (done) return
      if (await check() || done) return
      await new Promise<void>(resolve => setTimeout(resolve, intervalMs))
    }
  }
  try {
    return await Promise.race([typeof work === 'function' ? look(work) : work, stop.promise])
  } finally {
    done = true
    clearTimeout(timer)
  }
}

export type TestPlatform = Platform & {
  clock: FixedClock
  mail: MemoryMail
  logs: Array<Record<string, unknown>>
  database: string
  sideBySide: readonly string[]
  mayBuild(accountId: string, may?: boolean): void
  mayTryWindows(accountId: string): void
  recordLocks(order: readonly LockKind[]): () => LocksTaken
  close(): Promise<void>
}

type Server = { suite?: boolean; url: (database: string) => string; admin: pg.Pool; templates: Map<string, Promise<string>>; made: Map<string, number>; dropping: Set<Promise<void>>; stop: (() => Promise<void>) | null }

let server: Promise<Server> | null = null
let open = 0
let stopTimer: NodeJS.Timeout | undefined

function sharedServer(): Server | null {
  const rawUrl = process.env['LEGAN_TEST_PG_URL']?.trim()
  const host = process.env['LEGAN_TEST_PG_HOST']?.trim()
  if (!rawUrl && !host) return null
  let url: (database: string) => string
  if (rawUrl) {
    url = (database: string) => {
      const parsed = new URL(rawUrl)
      parsed.pathname = `/${database}`
      return parsed.href
    }
  } else {
    const target = host as string
    const port = process.env['LEGAN_TEST_PG_PORT']?.trim() || '5432'
    const user = encodeURIComponent(process.env['LEGAN_TEST_PG_USER'] ?? 'legan')
    const password = encodeURIComponent(process.env['LEGAN_TEST_PG_PASSWORD'] ?? 'legan')
    url = target.startsWith('/')
      ? (database: string) => `postgres://${user}:${password}@/${database}?host=${encodeURIComponent(target)}&port=${port}`
      : (database: string) => `postgres://${user}:${password}@${target}:${port}/${database}`
  }
  const admin = new pg.Pool({ connectionString: url('postgres'), max: 2, allowExitOnIdle: true })
  admin.on('error', () => {})
  const suite = !rawUrl && host?.startsWith('/') && host === process.env['LEGAN_TEST_PG_SUITE']
  const shared: Server = { suite, url, admin, templates: new Map(), made: new Map(), dropping: new Set(), stop: null }
  process.once('beforeExit', () => void leaveNothing(shared))
  return shared
}

async function leaveNothing(s: Server): Promise<void> {
  const unclosed = [...s.made.values()].filter(users => users > 0).length
  if (unclosed) process.stderr.write(`${unclosed} test platform${unclosed === 1 ? ' was' : 's were'} not closed. Close each one with t.after(() => platform.close()).\n`)
  const templates = s.suite ? [] : await Promise.allSettled(s.templates.values())
  const names = [...s.made.keys(), ...templates.flatMap(template => (template.status === 'fulfilled' ? [template.value] : []))]
  await Promise.all([...s.dropping, ...names.map(name => dropDatabase(s, name))])
}

async function dropDatabase(s: Server, database: string): Promise<void> {
  s.made.delete(database)
  try {
    await s.admin.query(`drop database if exists ${database} with (force)`)
  } catch (error) {
    process.stderr.write(`The test database ${database} was not dropped: ${error instanceof Error ? error.message : String(error)}\n`)
  }
}

function dropClosed(s: Server): void {
  for (const [database, users] of s.made) {
    if (users > 0) continue
    const drop = dropDatabase(s, database).finally(() => s.dropping.delete(drop))
    s.dropping.add(drop)
  }
}

const postgresWatcher = join(import.meta.dirname, 'postgres-watcher.ts')

async function boot(): Promise<Server> {
  const shared = sharedServer()
  if (shared) return shared
  const { default: EmbeddedPostgres } = await import('embedded-postgres')
  const dir = mkdtempSync(join(tmpdir(), 'legan-pg-'))
  const watcher = spawn('sh', ['-c', '"$@" &', 'sh', process.execPath, postgresWatcher, dir], {
    cwd: '/',
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  })
  const alive = watcher.stdio[3] as Socket
  watcher.unref()
  alive.unref()
  const postgres = new EmbeddedPostgres({
    databaseDir: dir,
    port: 5432,
    user: 'legan',
    password: 'legan',
    persistent: false,
    postgresFlags: [
      '-c', 'listen_addresses=',
      '-c', `unix_socket_directories=${dir}`,
      '-c', 'fsync=off',
      '-c', 'synchronous_commit=off',
      '-c', 'full_page_writes=off',
    ],
    onLog: () => {},
  })
  await postgres.initialise()
  await postgres.start()
  const url = (database: string) => `postgres://legan:legan@/${database}?host=${encodeURIComponent(dir)}&port=5432`
  const admin = new pg.Pool({ connectionString: url('postgres'), max: 2 })
  admin.on('error', () => {})
  return {
    url,
    admin,
    templates: new Map(),
    made: new Map(),
    dropping: new Set(),
    stop: async () => {
      await admin.end()
      await postgres.stop()
      rmSync(dir, { recursive: true, force: true })
      alive.destroy()
    },
  }
}

async function createDatabase(admin: pg.Pool, database: string, template?: string): Promise<void> {
  const clause = template ? ` template ${template}` : ''
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await admin.query(`create database ${database}${clause}`)
      return
    } catch (error) {
      if ((error as { code?: string })?.code === '55006' && attempt < 4) {
        await new Promise(resolve => setTimeout(resolve, 25))
        continue
      }
      throw error
    }
  }
}

const historyGuard = readFileSync(new URL('./historyGuard.sql', import.meta.url), 'utf8')

const MIGRATION_FILE = /^\d{3}_[a-z0-9_]+\.sql$/

function migrationFingerprint(modules: readonly Module[]): string | null {
  const names = new Set(['platform'])
  const parts: string[] = [historyGuard]
  for (const mod of modules) {
    if (names.has(mod.name)) return null
    names.add(mod.name)
    let files: string[]
    try {
      files = readdirSync(mod.migrations).filter(name => !name.startsWith('.')).toSorted()
    } catch {
      return null
    }
    if (files.some(name => !MIGRATION_FILE.test(name))) return null
    if (files.length > 0) parts.push(`${mod.name}\0${mod.migrations.href}\0${files.join(',')}`)
  }
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16)
}

async function fillTemplate(s: Server, name: string, modules: readonly Module[]): Promise<void> {
  const log = createLog({ level: 'error', write: () => {} })
  const db = createDb(new Secret(s.url(name)), log, { max: 2, connectMs: TEST_CONNECT_MS })
  try {
    await migrate(db, modules)
    await db.query(historyGuard)
  } finally {
    await db.close()
  }
}

async function suiteTemplate(s: Server, fingerprint: string, modules: readonly Module[]): Promise<string> {
  const hash = createHash('sha256').update(fingerprint)
  for (const folder of [new URL('../migrations/', import.meta.url), ...modules.map(m => m.migrations)]) {
    for (const file of readdirSync(folder).filter(name => !name.startsWith('.')).toSorted()) {
      hash.update(file).update('\0').update(readFileSync(join(fileURLToPath(folder), file))).update('\0')
    }
  }
  const ready = 'suite_' + hash.digest('hex').slice(0, 40)
  const client = await s.admin.connect()
  try {
    await client.query('select pg_advisory_lock(hashtext($1))', [ready])
    const existing = await client.query('select 1 from pg_database where datname = $1', [ready])
    if (existing.rowCount) return ready
    const building = `building_${process.pid}_${fingerprint}_${Math.random().toString(36).slice(2, 8)}`
    await client.query(`create database ${building}`)
    try {
      await fillTemplate(s, building, modules)
      await client.query(`alter database ${building} allow_connections false`)
      await client.query(`alter database ${building} rename to ${ready}`)
    } catch (error) {
      await client.query(`drop database if exists ${building} with (force)`).catch(() => {})
      throw error
    }
    return ready
  } finally {
    client.release(true)
  }
}

function getTemplate(s: Server, fingerprint: string, modules: readonly Module[]): Promise<string> {
  const cached = s.templates.get(fingerprint)
  if (cached) return cached
  const building = (async () => {
    if (s.suite) return suiteTemplate(s, fingerprint, modules)
    const name = `tpl_${process.pid}_${fingerprint}_${Math.random().toString(36).slice(2, 6)}`
    await createDatabase(s.admin, name)
    await fillTemplate(s, name, modules)
    return name
  })().catch(error => {
    s.templates.delete(fingerprint)
    throw error
  })
  s.templates.set(fingerprint, building)
  return building
}

function release() {
  open--
  if (open > 0) return
  stopTimer = setTimeout(async () => {
    const stopping = server
    const stop = (await stopping)?.stop
    if (!stop || open > 0 || server !== stopping) return
    server = null
    await stop()
  }, 100)
}

const PLAIN_KEY = /^(?:[\w.:-]|<legan\.[0-9a-f]{32}@in\.legan\.app>)+$/

const checkKey = (topic: string, key: string) => assert.match(key, PLAIN_KEY, `A key of ${topic} is made of something else than ids, numbers and days`)

export { workspaceSwitch }

export type TestPlatformOptions = { loopbackProxies?: boolean; database?: string; start?: Date; every?: Platform['every']; edgeSecret?: string; taskOrigin?: string; factoryOrigin?: string; officeOrigin?: string; addresses?: Pick<Config, 'taskOrigin' | 'apps' | 'ownOrigins'>; channels?: Partial<Config['channels']>; decks?: Partial<Config['decks']>; bot?: Partial<Config['bot']>; router?: boolean; messagesNow?: boolean; runnerHost?: Config['runnerHost']; grokBuild?: 'open'; codexOutside?: 'open'; ownSourcesFor?: Partial<Config['ownSourcesFor']>; hub?: Partial<Config['hub']>; mcp?: Partial<Config['mcp']>; subagents?: Partial<Pick<Config['subagents'], 'mode' | 'accounts'>>; limitHold?: ReadonlySet<string> }

async function openPlatform(options: TestPlatformOptions, template?: string): Promise<TestPlatform> {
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
  if (!options.database) {
    try {
      await createDatabase(s.admin, database, template)
    } catch (error) {
      release()
      throw error
    }
    dropClosed(s)
    s.made.set(database, 1)
  } else if (s.made.has(database)) s.made.set(database, (s.made.get(database) ?? 0) + 1)

  const apps = Object.fromEntries(Object.entries({ task: options.taskOrigin, factory: options.factoryOrigin, office: options.officeOrigin }).filter((one): one is [string, string] => one[1] !== undefined))
  const builders = new Set<string>()
  const windowsTries = new Set<string>()
  const config: Config = {
    databaseUrl: new Secret(s.url(database)),
    port: 0,
    host: '127.0.0.1',
    siteOrigin: TEST_SITE_ORIGIN,
    taskOrigin: options.taskOrigin ?? TEST_SITE_ORIGIN,
    apps,
    ownOrigins: [TEST_SITE_ORIGIN, ...Object.values(apps)],
    ...options.addresses,
    invitesOpenFor: new Set(),
    factoryMembersFor: new Set(),
    factoryBuilders: builders,
    factoryLimitHold: options.limitHold ?? new Set(),
    windowsTries,
    filesDir: mkdtempSync(join(tmpdir(), 'legan-files-')),
    logLevel: 'debug',
    edgeSecret: options.edgeSecret ? new Secret(options.edgeSecret) : null,
    resendApiKey: null,
    taskResendApiKey: null,
    mailFrom: null,
    channels: {
      emailSecret: null,
      tokenKey: null,
      taskEmailDomain: 'in.legan.app',
      taskEmailFrom: null,
      telegramApiUrl: 'http://127.0.0.1:9',
      telegramButtons: false,
      worker: false,
      perHour: { work: 20, chat: 60 },
      ...options.channels,
    },
    router: options.router ?? true,
    messagesNow: options.messagesNow ?? false,
    runnerHost: options.runnerHost ?? null,
    bot: { thread: 'off', accounts: new Set(), notices: true, ...options.bot },
    openAgents: options.grokBuild === 'open' ? async () => () => true : loadConfig({ DATABASE_URL: 'unused', SITE_ORIGIN: TEST_SITE_ORIGIN }).openAgents,
    outsideTextFor: options.codexOutside === 'open' ? () => () => true : loadConfig({ DATABASE_URL: 'unused', SITE_ORIGIN: TEST_SITE_ORIGIN }).outsideTextFor,
    ownSourcesFor: { mode: 'on', accounts: new Set(), ...options.ownSourcesFor },
    decks: { on: true, working: 2, awake: 8, memoryMb: 700, togetherMb: 1_940, ...options.decks },
    hub: { mode: 'off', accounts: new Set(), ...options.hub },
    mcp: { mode: 'off', accounts: new Set(), host: null, ...options.mcp },
    subagents: workspaceSwitch(options.subagents?.mode ?? 'off', options.subagents?.accounts ?? new Set()),
    office: workspaceSwitch('on', new Set()),
    s3: null,
    loopbackProxies: options.loopbackProxies ?? false,
    version: PACKAGE_VERSION,
  }
  const clock = fixedClock(options.start)
  const logs: Array<Record<string, unknown>> = []
  const log = createLog({ level: 'debug', now: clock.now, write: line => void logs.push(JSON.parse(line) as Record<string, unknown>) })
  const { db, sideBySide } = watchTransactions(createDb(config.databaseUrl, log, { connectMs: TEST_CONNECT_MS }))
  const transaction = db.tx
  db.tx = (work, limits) => {
    if (limits?.work !== 'migrations') return transaction(work, limits)
    return transaction(async tx => {
      const result = await work(tx)
      await tx.query(historyGuard)
      return result
    }, limits)
  }
  const real = createOutbox({ db, clock, log })
  const outbox: typeof real = {
    ...real,
    add(tx, topic, key, payload) {
      checkKey(topic, key)
      return real.add(tx, topic, key, payload)
    },
    addAll(tx, topic, messages) {
      for (const { key } of messages) checkKey(topic, key)
      return real.addAll(tx, topic, messages)
    },
  }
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
    every: options.every ?? (() => {}),
    logs,
    database,
    sideBySide,
    mayBuild(accountId, may = true) {
      if (may) builders.add(accountId)
      else builders.delete(accountId)
    },
    mayTryWindows(accountId) {
      windowsTries.add(accountId)
    },
    recordLocks: order => recordLocks(db, order),
    async close() {
      if (closed) return
      closed = true
      shutdown.abort()
      await outbox.stop()
      await db.close()
      const users = s.made.get(database)
      if (users) s.made.set(database, users - 1)
      await Promise.all(s.dropping)
      rmSync(config.filesDir, { recursive: true, force: true })
      release()
      assertOneAtATime(sideBySide)
    },
  }
}

export async function testPlatform(options: TestPlatformOptions = {}): Promise<TestPlatform> {
  return openPlatform(options)
}

export async function testApp(modules: readonly Module[], options: TestPlatformOptions = {}): Promise<{ app: Hono<Env>; platform: TestPlatform }> {
  const fingerprint = !options.database ? migrationFingerprint(modules) : null
  if (fingerprint) {
    open++
    clearTimeout(stopTimer)
    server ??= boot()
    let template: string
    try {
      const s = await server
      template = await getTemplate(s, fingerprint, modules)
    } catch (error) {
      release()
      throw error
    }
    let platform: TestPlatform
    try {
      platform = await openPlatform(options, template)
    } finally {
      release()
    }
    try {
      return { app: createApp(modules, platform), platform }
    } catch (error) {
      await platform.close()
      throw error
    }
  }
  const platform = await testPlatform(options)
  try {
    await migrate(platform.db, modules)
    return { app: createApp(modules, platform), platform }
  } catch (error) {
    await platform.close()
    throw error
  }
}
export { s3FileStore } from '../files.ts'
export { cutOff, holdBack, isOutboxClaim, outboxMessages, outboxTries } from './outbox.ts'
export { outboxState } from './pipeline-state.ts'
export { secondIn } from './secondIn.ts'
export { ENDS_WITH_TEST } from './ends-with-test.ts'
export { proxied } from './silent.ts'
