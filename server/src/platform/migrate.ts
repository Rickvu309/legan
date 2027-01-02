import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { DatabaseTimeout, type Db } from './db.ts'

export type MigrationSource = { name: string; migrations: URL }

const PLATFORM: MigrationSource = { name: 'platform', migrations: new URL('./migrations/', import.meta.url) }
const FILE = /^\d{3}_[a-z0-9_]+\.sql$/
const LOCK = 7_280_193_741
const ENDS_AFTER_MS = 240_000
const TABLE_LOCK_MS = 5000
const TRIES = 6
const PAUSE_MS = 2000
const DEADLOCK = '40P01'

export type MigrateLimits = { endsAfterMs?: number; tableLockMs?: number; pauseMs?: number }

type Migration = { module: string; file: string; sql: string; sha256: string }

async function read(source: MigrationSource): Promise<Migration[]> {
  const folder = source.migrations.href.endsWith('/') ? source.migrations : new URL(`${source.migrations.href}/`)
  let names: string[]
  try {
    names = await readdir(folder)
  } catch {
    throw new Error(`Module ${source.name} has no migrations folder at ${source.migrations.pathname}. Create it, even empty.`)
  }
  const files = names.filter(name => !name.startsWith('.')).toSorted()
  const bad = files.filter(name => !FILE.test(name))
  if (bad.length) throw new Error(`Module ${source.name} has migrations not named NNN_name.sql: ${bad.join(', ')}`)
  return Promise.all(files.map(async file => {
    const sql = await readFile(new URL(file, folder), 'utf8')
    return { module: source.name, file, sql, sha256: createHash('sha256').update(sql).digest('hex') }
  }))
}

const isLocked = (error: unknown): boolean =>
  (error instanceof DatabaseTimeout && error.kind === 'lock') || (error instanceof Error && 'code' in error && error.code === DEADLOCK)

export async function migrate(db: Db, sources: readonly MigrationSource[], { endsAfterMs = ENDS_AFTER_MS, tableLockMs = TABLE_LOCK_MS, pauseMs = PAUSE_MS }: MigrateLimits = {}): Promise<string[]> {
  const all = [PLATFORM, ...sources]
  const names = all.map(source => source.name)
  const repeated = names.find((name, i) => names.indexOf(name) !== i)
  if (repeated) throw new Error(`Two modules are named ${repeated}. The name "platform" is taken by the platform.`)
  const pending = (await Promise.all(all.map(read))).flat()

  const endsAt = performance.now() + endsAfterMs
  const leftMs = () => Math.max(1, Math.ceil(endsAt - performance.now()))
  const times = new Map<string,number>()
  const apply = () => db.tx(async tx => {
    await tx.query("select set_config('lock_timeout', $1, true)", [`${leftMs()}ms`])
    await tx.query('select pg_advisory_xact_lock($1)', [LOCK])
    await tx.query("select set_config('lock_timeout', $1, true)", [`${tableLockMs}ms`])
    await tx.query(`create table if not exists platform_migrations (
      module text not null,
      file text not null,
      sha256 text not null,
      applied_at timestamptz not null default now(),
      primary key (module, file)
    )`)
    const { rows } = await tx.query<{ module: string; file: string; sha256: string }>('select module, file, sha256 from platform_migrations')
    const done = new Map(rows.map(row => [`${row.module}/${row.file}`, row.sha256]))
    const applied: string[] = []
    for (const migration of pending) {
      const key = `${migration.module}/${migration.file}`
      const sha256 = done.get(key)
      if (sha256 === migration.sha256) continue
      if (sha256) throw new Error(`Migration ${key} changed after it was applied. Never edit an applied migration; add a new file.`)
      if (sources.length === 6) times.set(key,performance.now())
      await tx.query(migration.sql)
      await tx.query('insert into platform_migrations (module, file, sha256) values ($1, $2, $3)', [migration.module, migration.file, migration.sha256])
      applied.push(key)
    }
    return applied
  }, { work: 'migrations', queryMs: endsAfterMs, lockMs: tableLockMs, endsAt })

  for (let tried = 1; ; tried++) {
    try {
      const result = await apply()
      for (const [key,start] of times) process.stdout.write(["measured rolling-ms",key,performance.now()-start].join(" ")+"\n")
      return result
    } catch (error) {
      if (!isLocked(error) || tried === TRIES || leftMs() <= pauseMs * tried) throw error
      await sleep(pauseMs * tried)
    }
  }
}
