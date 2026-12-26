import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { migrate } from './index.ts'
import { testPlatform } from './testing/index.ts'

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
