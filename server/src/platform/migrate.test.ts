import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { createDb, DatabaseTimeout, migrate } from './index.ts'
import { TEST_CONNECT_MS, testPlatform, untilWaiting } from './testing/index.ts'

const run = promisify(execFile)

function migrationsFolder(files: Record<string, string>): URL {
  const dir = mkdtempSync(join(tmpdir(), 'legan-migrations-'))
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql)
  return pathToFileURL(dir + '/')
}

test('two processes that migrate at once apply each file once', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const folder = migrationsFolder({ '001_once.sql': 'select pg_sleep(0.3); create table race_once (n int); insert into race_once values (1);' })
  t.after(() => rmSync(folder, { recursive: true, force: true }))

  const child = new URL('./fixtures/migrate.ts', import.meta.url).pathname
  const url = platform.config.databaseUrl.reveal()
  const outputs = await Promise.all([1, 2].map(() => run(process.execPath, [child, url, folder.href])))
  const applied = outputs.map(output => JSON.parse(output.stdout) as string[])

  assert.deepEqual(applied.map(list => list.length).toSorted(), [0, 3])
  assert.deepEqual(applied.flat().toSorted(), ['platform/001_outbox.sql', 'platform/002_outbox_waits.sql', 'race/001_once.sql'])
  assert.deepEqual((await platform.db.query('select n from race_once')).rows, [{ n: 1 }])
  const { rows } = await platform.db.query("select module, file from platform_migrations where module = 'race'")
  assert.deepEqual(rows, [{ module: 'race', file: '001_once.sql' }])
})

test('a restarted process keeps saved rows and applies nothing again', async t => {
  const folder = migrationsFolder({ '001_notes.sql': 'create table notes (id text primary key, body text not null);' })
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const notes = { name: 'notes', migrations: folder }

  const first = await testPlatform()
  t.after(() => first.close())
  assert.deepEqual(await migrate(first.db, [notes]), ['platform/001_outbox.sql', 'platform/002_outbox_waits.sql', 'notes/001_notes.sql'])
  await first.db.tx(tx => tx.query("insert into notes values ('n1', 'kept')"))
  await first.close()

  const second = await testPlatform({ database: first.database })
  t.after(() => second.close())
  assert.deepEqual(await migrate(second.db, [notes]), [])
  assert.deepEqual((await second.db.query('select id, body from notes')).rows, [{ id: 'n1', body: 'kept' }])
})

test('an older server starts on a database that a newer one has migrated further', async t => {
  const older = migrationsFolder({ '001_notes.sql': 'create table notes (id text primary key);' })
  const newer = migrationsFolder({ '001_notes.sql': 'create table notes (id text primary key);', '002_more.sql': 'alter table notes add column more text;' })
  t.after(() => { for (const folder of [older, newer]) rmSync(folder, { recursive: true, force: true }) })
  const platform = await testPlatform()
  t.after(() => platform.close())

  assert.deepEqual((await migrate(platform.db, [{ name: 'notes', migrations: newer }])).slice(-2), ['notes/001_notes.sql', 'notes/002_more.sql'])
  assert.deepEqual(await migrate(platform.db, [{ name: 'notes', migrations: older }]), [])
  const { rows } = await platform.db.query("select file from platform_migrations where module = 'notes' order by file")
  assert.deepEqual(rows, [{ file: '001_notes.sql' }, { file: '002_more.sql' }], 'the newer migration stays on the list')
})

test('an applied migration that was edited stops the migration', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const folder = migrationsFolder({ '001_a.sql': 'create table edited (n int);' })
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  await migrate(platform.db, [{ name: 'edited', migrations: folder }])

  writeFileSync(new URL('001_a.sql', folder), 'create table edited (n bigint);')
  await assert.rejects(migrate(platform.db, [{ name: 'edited', migrations: folder }]), /edited\/001_a\.sql changed after it was applied/)
})

test('a badly named migration file is refused before anything runs', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const folder = migrationsFolder({ 'create_things.sql': 'create table things (n int);' })
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  await assert.rejects(migrate(platform.db, [{ name: 'things', migrations: folder }]), /not named NNN_name\.sql: create_things\.sql/)
  assert.equal((await platform.db.query("select to_regclass('platform_migrations') as t")).rows[0]?.['t'], null)
})

test('a test app whose migration fails gives back its database, so the test process can exit', async t => {
  const folder = migrationsFolder({ '001_broken.sql': 'this is not sql;' })
  t.after(() => rmSync(new URL(folder), { recursive: true, force: true }))
  const child = new URL('./testing/failed-test-app.ts', import.meta.url).pathname
  const { stdout } = await run(process.execPath, [child, folder.href], { timeout: 30_000 })
  assert.equal(stdout.trim(), 'refused')
})

test('a migration may take longer than the limit for ordinary queries', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const db = createDb(platform.config.databaseUrl, platform.log, { max: 1, queryMs: 200, lockMs: 100, connectMs: TEST_CONNECT_MS })
  t.after(() => db.close())
  const folder = migrationsFolder({ '001_slow.sql': 'select pg_sleep(0.6); create table slow (n int);' })
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  await assert.rejects(db.query('select pg_sleep(0.6)'))
  assert.equal((await migrate(db, [{ name: 'slow', migrations: folder }])).at(-1), 'slow/001_slow.sql')
})

const heldTable = async (t: test.TestContext) => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.query('create table busy (n int)')
  const folder = migrationsFolder({ '001_before.sql': 'create table before (n int);', '002_busy.sql': 'alter table busy add column m int;' })
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return { platform, notes: [{ name: 'notes', migrations: folder }] }
}

test('a migration that waits for a busy table lets go, so others use it, and tries again from the start', async t => {
  const { platform, notes } = await heldTable(t)
  const free = Promise.withResolvers<void>()
  const holding = platform.db.tx(async tx => {
    await tx.query('select n from busy')
    await free.promise
  })
  const migrating = migrate(platform.db, notes, { tableLockMs: 100, pauseMs: 300 })
  await new Promise(resolve => setTimeout(resolve, 250))
  assert.equal((await platform.db.query('select n from busy')).rowCount, 0)
  assert.equal((await platform.db.query("select 1 from pg_tables where tablename = 'before'")).rowCount, 0)
  free.resolve()
  await holding
  assert.deepEqual((await migrating).slice(-2), ['notes/001_before.sql', 'notes/002_busy.sql'])
})

test('a migration ends at one time for all its statements and tries, and keeps nothing', async t => {
  const { platform, notes } = await heldTable(t)
  await platform.db.tx(async tx => {
    await tx.query('select n from busy')
    const began = performance.now()
    await assert.rejects(migrate(platform.db, notes, { endsAfterMs: 1500, tableLockMs: 100, pauseMs: 200 }), error => error instanceof DatabaseTimeout && error.work === 'migrations')
    assert.ok(performance.now() - began < 5000)
  })
  const slow = migrationsFolder({ '001_a.sql': 'create table a (n int); select pg_sleep(0.7);', '002_b.sql': 'select pg_sleep(0.7);', '003_c.sql': 'select pg_sleep(20);' })
  t.after(() => rmSync(slow, { recursive: true, force: true }))
  const began = performance.now()
  await assert.rejects(migrate(platform.db, [{ name: 'slow', migrations: slow }], { endsAfterMs: 2000 }), error => error instanceof DatabaseTimeout && error.kind === 'query')
  assert.ok(performance.now() - began < 10_000)
  assert.equal((await platform.db.query("select 1 from pg_tables where tablename in ('a', 'before')")).rowCount, 0)
})

const counted = async (t: test.TestContext, files: Record<string, string>) => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.query('create sequence tries')
  const folder = migrationsFolder({ '001_try.sql': "select nextval('tries'); create table before (n int);", ...files })
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const kept = async () => (await platform.db.query("select 1 from pg_tables where tablename = 'before'")).rowCount
  const tries = async () => Number((await platform.db.query<{ n: string }>('select last_value as n from tries')).rows[0]?.n)
  return { platform, notes: [{ name: 'notes', migrations: folder }], kept, tries }
}

const DEADLOCK = "do $$ begin raise exception 'deadlock detected' using errcode = '40P01'; end $$;"
const isDeadlock = (error: unknown) => error instanceof Error && 'code' in error && error.code === '40P01'

test('a migration that meets another transaction in the opposite order undoes its first try and succeeds on the next', async t => {
  const { platform, notes, kept, tries } = await counted(t, { '002_one.sql': 'alter table one add column m int;', '003_two.sql': 'alter table two add column m int;' })
  await platform.db.query('create table one (n int); create table two (n int)')
  let migrating: Promise<string[]> | undefined
  await platform.db.tx(async tx => {
    await tx.query("set local deadlock_timeout = '20s'")
    await tx.query('select n from two')
    migrating = migrate(platform.db, notes, { pauseMs: 1500 })
    migrating.catch(() => {})
    await untilWaiting(platform, 1)
    await tx.query('select n from one')
  })
  assert.equal(await kept(), 0)
  assert.equal((await platform.db.query("select 1 from information_schema.columns where table_name = 'one' and column_name = 'm'")).rowCount, 0)
  assert.equal(await tries(), 1)
  assert.deepEqual((await migrating)?.slice(-3), ['notes/001_try.sql', 'notes/002_one.sql', 'notes/003_two.sql'])
  assert.deepEqual([await tries(), await kept()], [2, 1])
})

test('a migration that ends in a deadlock every time is tried six times and keeps nothing', async t => {
  const { platform, notes, kept, tries } = await counted(t, { '002_deadlock.sql': DEADLOCK })
  await assert.rejects(migrate(platform.db, notes, { pauseMs: 1 }), isDeadlock)
  assert.deepEqual([await tries(), await kept()], [6, 0])
})

test('the time limit ends a migration that ends in a deadlock every time', async t => {
  const { platform, notes, kept, tries } = await counted(t, { '002_deadlock.sql': DEADLOCK })
  const began = performance.now()
  await assert.rejects(migrate(platform.db, notes, { endsAfterMs: 2000, pauseMs: 700 }), isDeadlock)
  assert.ok(performance.now() - began < 2000)
  assert.deepEqual([await tries(), await kept()], [2, 0])
})

test('a migration with an error of its own ends at once and is not tried again', async t => {
  const { platform, notes, kept, tries } = await counted(t, { '002_wrong.sql': 'alter table nowhere add column m int;' })
  await assert.rejects(migrate(platform.db, notes, { pauseMs: 1 }), { code: '42P01' })
  assert.deepEqual([await tries(), await kept()], [1, 0])
})
