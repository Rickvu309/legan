import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { test, type TestContext } from 'node:test'
import pg from 'pg'
import { Secret } from './config.ts'
import { createDb, type Queryable } from './db.ts'
import { TEST_CONNECT_MS, testPlatform, type TestPlatform } from './testing/index.ts'

function inbox() {
  const got: Array<string | null> = []
  let wake: (() => void) | null = null
  return {
    got,
    push: (payload: string | null) => {
      got.push(payload)
      wake?.()
    },
    async next(count: number) {
      while (got.length < count) await new Promise<void>(resolve => (wake = resolve))
    },
  }
}

test('listen hears a notification from another connection once the sender commits', async t => {
  const listener = await testPlatform()
  t.after(() => listener.close())
  const sender = await testPlatform({ database: listener.database })
  t.after(() => sender.close())
  const box = inbox()
  await listener.db.listen('platform_test_wake', box.push)

  await sender.db.tx(async tx => {
    await tx.query("select pg_notify('platform_test_wake', 'acct_1')")
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.deepEqual(box.got, [], 'nothing before commit')
  })
  await box.next(1)
  assert.deepEqual(box.got, ['acct_1'])
  await assert.rejects(sender.db.tx(async tx => {
    await tx.query("select pg_notify('platform_test_wake', 'rolled back')")
    throw new Error('abort')
  }))
  await sender.db.query("select pg_notify('platform_test_wake', 'acct_2')")
  await box.next(2)
  assert.deepEqual(box.got, ['acct_1', 'acct_2'])
})

test('a listener whose connection dies reconnects, says it may have missed some, and hears again', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const box = inbox()
  const stop = await platform.db.listen('platform_test_wake', box.push)

  await platform.db.query("select pg_terminate_backend(pid) from pg_stat_activity where query = 'listen platform_test_wake'")
  await box.next(1)
  assert.deepEqual(box.got, [null])
  await platform.db.query("select pg_notify('platform_test_wake', 'after')")
  await box.next(2)
  assert.deepEqual(box.got, [null, 'after'])

  await stop()
  await platform.db.query("select pg_notify('platform_test_wake', 'stopped')")
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.deepEqual(box.got, [null, 'after'])
})

test('listen refuses a channel name that is not a plain identifier', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await assert.rejects(platform.db.listen('x; drop table y', () => {}), /Invalid channel name/)
})

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function until(what: string, ready: () => boolean) {
  const end = Date.now() + 10_000
  while (!ready()) {
    assert.ok(Date.now() < end, `timed out waiting for ${what}`)
    await pause(5)
  }
}

async function listenThroughProxy(t: TestContext, times: { listenCheckMs: number; listenAnswerMs: number }) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const target = new pg.Client({ connectionString: platform.config.databaseUrl.reveal() })
  const links: Array<{ near: Socket; silent: boolean; kept: Buffer[]; asked: number }> = []
  const proxy = createServer(near => {
    const far = target.host.startsWith('/') ? connect(`${target.host}/.s.PGSQL.${target.port}`) : connect(target.port, target.host)
    const link = { near, silent: false, kept: [] as Buffer[], asked: 0 }
    links.push(link)
    near.on('data', chunk => {
      if (chunk.includes('listen platform_test_wake')) link.asked++
      far.write(chunk)
    })
    far.on('data', chunk => {
      if (link.silent) link.kept.push(chunk)
      else near.write(chunk)
    })
    for (const [from, to] of [[near, far], [far, near]] as const) {
      from.on('error', () => {})
      from.on('close', () => to.destroy())
    }
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  t.after(() => proxy.close())
  const { port } = proxy.address() as AddressInfo
  const url = `postgres://${encodeURIComponent(target.user ?? '')}:${encodeURIComponent(target.password ?? '')}@127.0.0.1:${port}/${target.database}`
  const db = createDb(new Secret(url), platform.log, { ...times, connectMs: TEST_CONNECT_MS })
  t.after(() => db.close())
  const box = inbox()
  const stop = await db.listen('platform_test_wake', box.push)
  const link = links[0]
  assert.ok(link)
  return {
    box,
    stop,
    links,
    link,
    send: (payload: string) => platform.db.query('select pg_notify($1, $2)', ['platform_test_wake', payload]),
    lost: () => platform.logs.filter(l => l['event'] === 'db.listen_lost'),
  }
}

test('a listener whose connection goes silent without closing reconnects, says it may have missed some, and hears again', async t => {
  const { box, links, link, send, lost } = await listenThroughProxy(t, { listenCheckMs: 100, listenAnswerMs: 1000 })
  await until('three answered checks', () => link.asked >= 4)
  assert.deepEqual(lost(), [], 'an answered check logs nothing')
  link.silent = true
  await send('missed')
  await until('the reconnect', () => box.got.length > 0)
  assert.deepEqual(box.got, [null])
  await send('after')
  await until('the next notification', () => box.got.length > 1)
  assert.deepEqual(box.got, [null, 'after'])
  assert.equal(links.length, 2)
  assert.equal(lost().length, 1)
  assert.equal(lost()[0]?.['channel'], 'platform_test_wake')
  assert.ok(Number(lost()[0]?.['waitedMs']) >= 990)
})

test('a silent listener has one check in flight, and the answer that arrives after it was given up changes nothing', async t => {
  const { box, links, link, send, lost } = await listenThroughProxy(t, { listenCheckMs: 50, listenAnswerMs: 1000 })
  link.silent = true
  const asked = link.asked
  await send('late')
  await until('a check', () => link.asked > asked)
  await pause(500)
  assert.equal(link.asked, asked + 1)
  await until('the reconnect', () => box.got.length > 0)
  link.silent = false
  for (const chunk of link.kept) link.near.write(chunk)
  await pause(500)
  assert.deepEqual(box.got, [null])
  assert.equal(link.asked, asked + 1)
  assert.equal(links.length, 2)
  assert.equal(lost().length, 1)
})

test('a connection that dies while its check is in flight reconnects once', async t => {
  const { box, links, link } = await listenThroughProxy(t, { listenCheckMs: 50, listenAnswerMs: 600 })
  link.silent = true
  const asked = link.asked
  await until('a check', () => link.asked > asked)
  link.near.destroy()
  await until('the reconnect', () => box.got.length > 0)
  await pause(1000)
  assert.deepEqual(box.got, [null])
  assert.equal(links.length, 2)
})

test('a listener stopped while its check is in flight ends at once and never reconnects', async t => {
  const { box, stop, links, link, lost } = await listenThroughProxy(t, { listenCheckMs: 50, listenAnswerMs: 600 })
  link.silent = true
  const asked = link.asked
  await until('a check', () => link.asked > asked)
  await stop()
  await pause(1200)
  assert.deepEqual(box.got, [])
  assert.equal(links.length, 1)
  assert.deepEqual(lost(), [])
})

test('closing while a listener is still connecting leaves no connection behind, and a closed database takes no new listener', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const db = createDb(platform.config.databaseUrl, platform.log, { connectMs: TEST_CONNECT_MS })
  const box = inbox()
  const listening = db.listen('platform_test_wake', box.push)
  await db.close()
  await listening
  const { rows } = await platform.db.query<{ n: number }>("select count(*)::int as n from pg_stat_activity where datname = current_database() and query = 'listen platform_test_wake'")
  assert.equal(rows[0]?.n, 0)
  await assert.rejects(db.listen('platform_test_wake', box.push), /closed/)
  assert.deepEqual(box.got, [])
})

async function cutOff(platform: TestPlatform, tx: Queryable) {
  const { rows } = await tx.query<{ pid: number }>('select pg_backend_pid() as pid')
  const pid = rows[0]?.pid
  await platform.db.query('select pg_terminate_backend($1)', [pid])
  while ((await platform.db.query('select 1 from pg_stat_activity where pid = $1', [pid])).rowCount) await new Promise(resolve => setTimeout(resolve, 10))
  await new Promise(resolve => setTimeout(resolve, 50))
}

const losses: Record<string, (platform: TestPlatform, tx: Queryable) => Promise<unknown>> = {
  'between two queries': async (platform, tx) => {
    await cutOff(platform, tx)
    await tx.query("insert into kept values ('second')")
  },
  'and no query follows': cutOff,
  'and the failure of the next query is swallowed': async (platform, tx) => {
    await cutOff(platform, tx)
    await tx.query("insert into kept values ('second')").catch(() => {})
  },
  'while a query runs': (_, tx) => tx.query('select pg_terminate_backend(pg_backend_pid()), pg_sleep(5)'),
  'while a query runs and its failure is swallowed': (_, tx) => tx.query('select pg_terminate_backend(pg_backend_pid()), pg_sleep(5)').catch(() => {}),
}

for (const [when, lose] of Object.entries(losses)) {
  test(`a transaction whose connection is lost ${when} fails alone: nothing is committed and the database goes on`, async t => {
    const platform = await testPlatform()
    t.after(() => platform.close())
    await platform.db.query('create table kept (name text)')
    let hooks = 0

    await assert.rejects(platform.db.tx(async tx => {
      tx.afterCommit(() => void hooks++)
      await tx.query("insert into kept values ('first')")
      await lose(platform, tx)
      return 'done'
    }))

    assert.equal(hooks, 0)
    assert.deepEqual((await platform.db.query('select name from kept')).rows, [])
    await platform.db.tx(tx => tx.query("insert into kept values ('after')"))
    assert.deepEqual((await platform.db.query('select name from kept')).rows, [{ name: 'after' }])
  })
}

test('a lost client leaves the pool with one log line, and many transactions on one client add no listener', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const db = createDb(platform.config.databaseUrl, platform.log, { max: 1, connectMs: TEST_CONNECT_MS })
  t.after(() => db.close())
  const warnings: Error[] = []
  const onWarning = (warning: Error) => void warnings.push(warning)
  process.on('warning', onWarning)
  t.after(() => void process.off('warning', onWarning))
  const pidOf = async () => (await db.tx(tx => tx.query<{ pid: number }>('select pg_backend_pid() as pid'))).rows[0]?.pid

  const pids = new Set<number | undefined>()
  for (let i = 0; i < 20; i++) pids.add(await pidOf())
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(pids.size, 1)
  assert.deepEqual(warnings, [])

  await assert.rejects(db.tx(tx => cutOff(platform, tx)), /terminating connection due to administrator command/)
  const said = platform.logs.filter(line => line['level'] === 'warn').map(line => [line['event'], line['error']])
  assert.deepEqual(said, [['db.client_lost', 'terminating connection due to administrator command']])
  assert.ok(!pids.has(await pidOf()))
})

test('a transaction that hides a failed query rejects with that failure, because Postgres kept nothing', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.query('create table kept (name text primary key)')
  let hooks = 0

  const saving = platform.db.tx(async tx => {
    tx.afterCommit(() => void hooks++)
    await tx.query("insert into kept values ('first')")
    await tx.query("insert into kept values ('first')").catch(() => {})
    await tx.query('select 1').catch(() => {})
    return 'done'
  })
  await assert.rejects(saving, error => {
    assert.ok(error instanceof Error && error.cause instanceof Error)
    assert.match(error.message, /^Nothing was saved, because a query in the transaction failed: duplicate key value/)
    assert.match(error.cause.message, /^duplicate key value/)
    return true
  })

  assert.equal(hooks, 0)
  assert.deepEqual((await platform.db.query('select name from kept')).rows, [])
  assert.deepEqual(platform.logs.filter(line => line['event'] === 'db.client_lost'), [], 'the client is fine and stays in the pool')
})

test('a transaction that goes back to a savepoint after a failed query commits the rest', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.query('create table kept (name text primary key)')

  const answer = await platform.db.tx(async tx => {
    await tx.query("insert into kept values ('first')")
    await tx.query('savepoint again')
    await tx.query("insert into kept values ('first')").catch(() => tx.query('rollback to savepoint again'))
    return 'done'
  })

  assert.equal(answer, 'done')
  assert.deepEqual((await platform.db.query('select name from kept')).rows, [{ name: 'first' }])
})
