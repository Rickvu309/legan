import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { testApp, testPlatform, type TestPlatform } from './index.ts'

const runAlone = (platform: TestPlatform, body: string) =>
  spawnSync(process.execPath, ['--input-type=module', '-e', `const { testApp, testPlatform } = await import('./index.ts')\n${body}`], {
    cwd: import.meta.dirname,
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: '', LEGAN_TEST_PG_HOST: '', LEGAN_TEST_PG_URL: platform.config.databaseUrl.reveal().replace('@/', '@localhost/') },
  })

const named = async ({ db }: TestPlatform, names: string[]) =>
  (await db.query<{ datname: string }>('select datname from pg_database where datname = any($1) order by datname', [names])).rows.map(row => row.datname)

test('a closed platform’s database goes when the next platform has come and gone, and a borrowed one stays', async t => {
  const watch = await testPlatform()
  const borrowed = `borrowed_${process.pid}`
  t.after(async () => {
    await watch.db.query(`drop database if exists ${borrowed} with (force)`)
    await watch.close()
  })
  await watch.db.query(`create database ${borrowed}`)
  const own = await testPlatform()
  const borrower = await testPlatform({ database: borrowed })

  await own.close()
  await borrower.close()
  await (await testPlatform()).close()

  assert.deepEqual(await named(watch, [own.database, borrowed]), [borrowed])
})

test('a database stays while a second platform uses it, and can be opened again right after it was closed', async t => {
  const first = await testPlatform()
  await first.db.query('create table kept (name text)')
  const second = await testPlatform({ database: first.database })
  t.after(() => second.close())
  await first.close()
  await (await testPlatform()).close()
  assert.equal((await second.db.query('select name from kept')).rowCount, 0)

  await second.close()
  const third = await testPlatform({ database: first.database })
  t.after(() => third.close())
  await (await testPlatform()).close()
  assert.equal((await third.db.query('select name from kept')).rowCount, 0)
})

test('a process on a shared server leaves no database and no template behind, and says which platforms it did not close', async t => {
  const { platform } = await testApp([])
  t.after(() => platform.close())
  const child = runAlone(platform, `
    const closed = await testApp([])
    const left = await testApp([])
    await closed.platform.close()
    await left.platform.db.close()
    console.log('pid ' + process.pid)
  `)

  assert.equal(child.status, 0, child.stderr)
  assert.match(child.stderr, /^1 test platform was not closed\./m)
  const pid = /^pid (\d+)$/m.exec(child.stdout)?.[1]
  assert.ok(pid)
  assert.deepEqual((await platform.db.query('select datname from pg_database where datname like $1', [`%\\_${pid}\\_%`])).rows, [])
})

test('a database that cannot be dropped is named and fails nothing', async t => {
  const { platform } = await testApp([])
  const child = runAlone(platform, `
    const held = await testPlatform()
    await held.db.query('alter database ' + held.database + ' is_template true')
    await held.close()
    await (await testPlatform()).close()
    console.log('held ' + held.database)
  `)
  const held = /^held (\w+)$/m.exec(child.stdout)?.[1]
  assert.ok(held, child.stderr)
  t.after(async () => {
    await platform.db.query(`alter database ${held} is_template false`)
    await platform.db.query(`drop database ${held}`)
    await platform.close()
  })

  assert.equal(child.status, 0, child.stderr)
  assert.match(child.stderr, new RegExp(`^The test database ${held} was not dropped: `, 'm'))
})
