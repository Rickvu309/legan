import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { test, type TestContext } from 'node:test'
import { Secret } from './config.ts'
import { createDb, DatabaseTimeout } from './db.ts'
import { createLog } from './log.ts'
import { TEST_CONNECT_MS, testPlatform } from './testing/index.ts'

function observed(url: Secret<string>, connectMs: number, max = 1) {
  const lines: string[] = []
  const log = createLog({ write: line => void lines.push(line) })
  const db = createDb(url, log, { max, connectMs })
  const failures = () => lines.map(line => JSON.parse(line) as Record<string, unknown>)
    .filter(line => line['event'] === 'db.no_connection')
    .map(({ time: _time, ...line }) => line)
  return { db, failures, lines }
}

async function silent(t: TestContext) {
  const sockets: Socket[] = []
  const server = createServer(socket => {
    sockets.push(socket)
    socket.on('error', () => {})
    socket.resume()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    if (server.listening) server.close()
  })
  const { port } = server.address() as AddressInfo
  return { server, sockets, url: new Secret(`postgres://test_reader@127.0.0.1:${port}/test`) }
}

const timeout = (error: unknown) => error instanceof DatabaseTimeout && error.kind === 'connection'
const empty = { event: 'db.no_connection', level: 'warn', reason: 'not opened', driverError: null, work: 'ordinary work', inUse: 0, idle: 0, opening: 0, waiting: 0, leftOut: 0 }

test('a transaction reports when every connection is in use and names its work', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db, failures } = observed(platform.config.databaseUrl, 1500)
  t.after(() => db.close())
  await db.tx(async () => {
    await assert.rejects(db.tx(tx => tx.query('select 1'), { work: 'saving' }), {
      name: 'DatabaseTimeout', kind: 'connection', work: 'saving', retryAfterMs: 30_000,
      message: 'The database took too long (connection, limit 1500 ms, saving).',
    })
    assert.deepEqual(failures(), [{ ...empty, reason: 'all in use', limitMs: 1500, inUse: 1, work: 'saving' }])
  })
})

test('a connection that never opens leaves the pool before the timeout is logged', async t => {
  const { url, sockets } = await silent(t)
  const { db, failures } = observed(url, 1000)
  t.after(() => db.close())
  await assert.rejects(db.query('select 1'), timeout)
  assert.equal(sockets.length, 1)
  assert.deepEqual(failures(), [{ ...empty, limitMs: 1000 }])
})

test('a full pool of connections still opening reports the openings and the other waiter', async t => {
  const { server, url, sockets } = await silent(t)
  const { db, failures } = observed(url, TEST_CONNECT_MS, 2)
  t.after(() => db.close())
  const opening = [db.query('select 1'), db.query('select 2')].map(query => assert.rejects(query))
  while (sockets.length < 2) await once(server, 'connection', { signal: AbortSignal.timeout(TEST_CONNECT_MS) })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const first = assert.rejects(db.query('select 3'), timeout)
  t.mock.timers.tick(100)
  const second = assert.rejects(db.query('select 4'), timeout)
  t.mock.timers.tick(TEST_CONNECT_MS - 100)
  await first
  const seen = failures()
  t.mock.timers.tick(100)
  await second
  t.mock.timers.reset()
  for (const socket of sockets) socket.destroy()
  await Promise.all(opening)
  assert.deepEqual(seen, [{ ...empty, limitMs: TEST_CONNECT_MS, opening: 2, waiting: 1 }])
})

async function refused(t: TestContext) {
  const { server, url } = await silent(t)
  server.close()
  await once(server, 'close')
  return observed(url, TEST_CONNECT_MS)
}

test('the caller gets the refusal and the written line gives only its code and pool details', async t => {
  const { db, failures, lines } = await refused(t)
  t.after(() => db.close())
  await assert.rejects(db.query("select 'private words'"), { code: 'ECONNREFUSED', address: '127.0.0.1' })
  assert.deepEqual(failures(), [{ ...empty, limitMs: TEST_CONNECT_MS, driverError: 'ECONNREFUSED' }])
  assert.doesNotMatch(lines.join(''), /127\.0\.0\.1|test_reader|private words|select/)
})

test('a hundred refusals give one line and a count of the remaining refusals at close', async t => {
  const { db, failures } = await refused(t)
  try {
    for (let n = 0; n < 100; n++) await assert.rejects(db.query('select 1'), { code: 'ECONNREFUSED' })
    assert.deepEqual(failures().map(line => line['leftOut']), [0])
  } finally {
    await db.close()
  }
  assert.deepEqual(failures().map(line => line['leftOut']), [0, 99])
})

test('a closed pool rejects queries and transactions without reporting a missing connection', async t => {
  const { db, failures } = await refused(t)
  await db.close()
  const closed = { message: 'Cannot use a pool after calling end on the pool' }
  await assert.rejects(db.query('select 1'), closed)
  await assert.rejects(db.tx(tx => tx.query('select 1')), closed)
  assert.deepEqual(failures(), [])
})
