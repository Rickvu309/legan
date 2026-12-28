import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import pg from 'pg'
import { Secret } from './config.ts'
import { createDb } from './db.ts'
import { proxied, TEST_CONNECT_MS, testPlatform } from './testing/index.ts'

async function observed(t: TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { url, links } = await proxied(t, platform)
  const db = createDb(new Secret(url), platform.log, { max: 1, connectMs: TEST_CONNECT_MS, slowMs: 1000 })
  t.after(() => db.close())
  const connect = t.mock.method(pg.Pool.prototype, 'connect')
  await db.query('select 1')
  const pool = connect.mock.calls[0]?.this as pg.Pool
  connect.mock.restore()
  const releases: unknown[] = []
  pool.on('release', error => releases.push(error))
  const lines = (event: string) => platform.logs.filter(line => line['event'] === event)
  return { db, links, pool, releases, lines }
}

for (const kind of ['query', 'transaction']) {
  test(`a quick ${kind} after a long wait reports only the time waiting for a connection`, async t => {
    const { db, pool, lines } = await observed(t)
    const sql = 'select $1::int as n'
    const { waiting: pending } = await db.tx(async () => {
      const values = [7]
      const waiting = kind === 'query' ? db.query(sql, values) : db.tx(tx => tx.query(sql, [7]))
      assert.equal(pool.waitingCount, 1)
      values[0] = 8
      await pause(1200)
      return { waiting }
    })
    assert.deepEqual((await pending).rows, [{ n: 7 }])
    assert.deepEqual(lines('db.slow_query'), [])
    const waits = lines('db.slow_connection')
    assert.equal(waits.length, 1)
    const [line] = waits
    assert.ok(line)
    const { ms, time: _time, ...fields } = line
    assert.ok(Number(ms) >= 1000)
    assert.deepEqual(fields, { event: 'db.slow_connection', level: 'warn', inUse: 1, idle: 0, opening: 0, waiting: 0, leftOut: 0 })
  })
}

test('a slow query still reports its own time and text without values', async t => {
  const { db, lines } = await observed(t)
  await db.query('select pg_sleep($1)', [1.2])
  const queries = lines('db.slow_query')
  assert.equal(queries.length, 1)
  const [line] = queries
  assert.ok(line)
  const { ms, time: _time, ...fields } = line
  assert.ok(Number(ms) >= 1000)
  assert.deepEqual(fields, { event: 'db.slow_query', level: 'warn', query: 'select pg_sleep($1)', leftOut: 0 })
})

test('a query error reaches the caller and the pool replaces that connection', async t => {
  const { db, releases, links } = await observed(t)
  await assert.rejects(db.query('select 1 / 0'), error => {
    assert.ok(error instanceof pg.DatabaseError)
    assert.equal(error.code, '22012')
    assert.equal(releases[0], error)
    return true
  })
  assert.equal((await db.query('select 1')).rowCount, 1)
  assert.equal(links.length, 2)
})

test('a connection cut during a query rejects it and releases the connection once', async t => {
  const { db, links, releases, pool } = await observed(t)
  const [link] = links
  assert.ok(link)
  link.silent = true
  const rejected = assert.rejects(db.query('select 2'), /connection terminated/i)
  const deadline = Date.now() + TEST_CONNECT_MS
  while (!link.kept.length) {
    assert.ok(Date.now() < deadline)
    await pause(5)
  }
  link.near.destroy()
  await rejected
  assert.equal(releases.length, 1)
  assert.ok(releases[0] instanceof Error)
  assert.equal(pool.totalCount, 0)
  assert.equal((await db.query('select 3')).rowCount, 1)
  assert.equal(links.length, 2)
  assert.equal(releases.length, 2)
})
