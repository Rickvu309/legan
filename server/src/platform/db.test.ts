import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { Secret } from './config.ts'
import { createDb, DatabaseTimeout, type Queryable, type Tx } from './db.ts'
import { proxied, TEST_CONNECT_MS, testPlatform, waitFor, type TestPlatform } from './testing/index.ts'

function inbox() {
  const got: Array<string | null> = []
  return {
    got,
    push: (payload: string | null) => void got.push(payload),
    next: (count: number) => waitFor(`notification ${count} on platform_test_wake`, () => got.length >= count, { seen: () => JSON.stringify(got) }),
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

  await platform.db.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and query = 'listen platform_test_wake'")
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
  const { url, links } = await proxied(t, platform)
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
  assert.ok(pid)
  const ended = await platform.db.query<{ stopped: boolean }>('select pg_terminate_backend($1) as stopped', [pid])
  assert.equal(ended.rows[0]?.stopped, true, `could not terminate backend ${pid}`)
  await waitFor(`backend ${pid} to exit`, async () => (await platform.db.query('select 1 from pg_stat_activity where pid = $1', [pid])).rowCount === 0, { seen: () => 'backend still in pg_stat_activity' })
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
    }), /terminating connection due to administrator command|Connection terminated|not queryable|EPIPE|ECONNRESET/)

    assert.equal(hooks, 0)
    assert.deepEqual((await platform.db.query('select name from kept')).rows, [])
    await platform.db.tx(tx => tx.query("insert into kept values ('after')"))
    assert.deepEqual((await platform.db.query('select name from kept')).rows, [{ name: 'after' }])
  })
}

const names = async (q: Queryable) => (await q.query<{ name: string }>('select name from kept order by name')).rows.map(({ name }) => name)

test('every transaction opened during a piece of work is looked at right before its commit, and a refusal there keeps nothing', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await db.query('create table kept (name text)')
  const add = (name: string, after?: () => void) => db.tx(async tx => {
    await tx.query('insert into kept values ($1)', [name])
    if (after) tx.afterCommit(after)
    return name
  })
  const seen: string[][] = []
  let later: Promise<string> | undefined
  const look = async (tx: Tx) => {
    const inside = await names(tx)
    seen.push(inside, await names(db))
    if (inside.includes('no')) throw new Error('Not like this.')
    await tx.query("insert into kept values ('looked at')")
  }
  assert.equal(await db.during(look, async () => {
    await add('a')
    return add('b', () => void (later = add('later')))
  }), 'b')
  await later
  await add('c')
  const kept = ['a', 'b', 'c', 'later', 'looked at', 'looked at']
  assert.deepEqual([seen, await names(db)], [[['a'], [], ['a', 'b', 'looked at'], ['a', 'looked at']], kept])
  let hooks = 0
  await assert.rejects(db.during(look, () => add('no', () => void hooks++)), /Not like this/)
  assert.deepEqual([hooks, await names(db)], [0, kept])
})

test('a listener that starts during a piece of work is no part of it, also after it lost its connection and found it again', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  const looked: string[] = []
  const box = inbox()
  await db.during(async () => void looked.push('looked at'), () => db.listen('platform_test_wake', payload => void db.tx(async () => payload).then(box.push, () => box.push('refused'))))
  await db.query("select pg_notify('platform_test_wake', 'first')")
  await box.next(1)
  await db.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and query = 'listen platform_test_wake'")
  await box.next(2)
  await db.query("select pg_notify('platform_test_wake', 'second')")
  await box.next(3)
  assert.deepEqual(box.got, ['first', null, 'second'])
  assert.deepEqual(looked, [])
})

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

async function impatient(t: TestContext, limits: { queryMs?: number; lockMs?: number; max?: number }) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.query('create table kept (name text primary key)')
  await platform.db.query("insert into kept values ('first')")
  const db = createDb(platform.config.databaseUrl, platform.log, { max: 1, connectMs: TEST_CONNECT_MS, ...limits })
  t.after(() => db.close())
  return { platform, db }
}

async function whileLocked(platform: TestPlatform, act: () => Promise<void>) {
  await platform.db.tx(async tx => {
    await tx.query("select 1 from kept where name = 'first' for update")
    await tx.query('select pg_advisory_xact_lock(592)')
    await act()
  })
}

const kindOf = (wanted: DatabaseTimeout['kind']) => (error: unknown) => error instanceof DatabaseTimeout && error.kind === wanted

test('a query that waits for a lock nobody gives back ends with an error that says so, and the next one works', async t => {
  const { platform, db } = await impatient(t, { queryMs: 20_000, lockMs: 200 })
  await whileLocked(platform, async () => {
    await assert.rejects(db.query("update kept set name = 'second' where name = 'first'"), kindOf('lock'))
    await assert.rejects(db.tx(tx => tx.query('select pg_advisory_xact_lock(592)')), kindOf('lock'))
    assert.deepEqual((await db.query('select name from kept')).rows, [{ name: 'first' }])
  })
  await db.query("update kept set name = 'second' where name = 'first'")
  assert.deepEqual(platform.logs.filter(line => line['event'] === 'db.client_lost'), [], 'the connection is fine and stays in the pool')
})

test('a query that runs too long ends with an error that says so, keeps nothing, and the next one works', async t => {
  const { db } = await impatient(t, { queryMs: 200, lockMs: 100 })
  await assert.rejects(db.query('select pg_sleep(20)'), kindOf('query'))
  await assert.rejects(db.tx(async tx => {
    await tx.query("insert into kept values ('second')")
    await tx.query('select pg_sleep(20)')
  }), kindOf('query'))
  assert.deepEqual((await db.query('select name from kept')).rows, [{ name: 'first' }])
})

test('work that has to end by a moment is cut in the database then, whether or not it opens a transaction, and what comes after it is not', async t => {
  const { db } = await impatient(t, { queryMs: 20_000 })
  const by = (ms: number, work: () => Promise<unknown>) => db.endingAt(performance.now() + ms, work)
  const started = performance.now()
  await assert.rejects(by(300, () => db.query('select pg_sleep(10)')), kindOf('query'))
  await assert.rejects(by(300, () => db.tx(tx => tx.query('select pg_sleep(10)'), { queryMs: 15_000 })), kindOf('query'))
  await assert.rejects(by(300, async () => { for (;;) await db.query('select pg_sleep(0.05)') }), kindOf('query'))
  assert.ok(performance.now() - started < 5000)
  assert.deepEqual((await db.query("select 1 from pg_stat_activity where state = 'active' and query like '%pg_sleep(10)%' and pid <> pg_backend_pid()")).rows, [])
  await db.query('select pg_sleep(0.4)')
})

test('once its end has passed work starts no query, and a transaction that hides this keeps nothing', async t => {
  const { platform, db } = await impatient(t, { queryMs: 20_000 })
  await db.query('create sequence runs')
  const late = db.endingAt(performance.now() + 100, async () => {
    await pause(150)
    await assert.rejects(db.query("select nextval('runs')"), kindOf('query'))
    await assert.rejects(db.tx(tx => tx.query("select nextval('runs')")), kindOf('query'))
  })
  await late
  await assert.rejects(db.endingAt(performance.now() + 500, () => db.tx(async tx => {
    await tx.query("insert into kept values ('second')")
    await pause(600)
    await tx.query("select nextval('runs')").catch(() => {})
  })), kindOf('query'))
  assert.deepEqual((await platform.db.query('select is_called from runs')).rows, [{ is_called: false }])
  assert.deepEqual((await platform.db.query('select name from kept')).rows, [{ name: 'first' }])
})

test('a transaction that does nothing at its end is given up then, and what it held is free', async t => {
  const { platform, db } = await impatient(t, { queryMs: 20_000 })
  const seen = Promise.withResolvers<Tx>()
  const started = performance.now()
  const gone = db.endingAt(performance.now() + 300, () => db.tx(async tx => {
    await tx.query("update kept set name = 'other'")
    seen.resolve(tx)
    await new Promise(() => {})
  }))
  const tx = await seen.promise
  await assert.rejects(gone, kindOf('query'))
  assert.ok(performance.now() - started < 3000)
  await assert.rejects(tx.query('select 1'), kindOf('query'))
  assert.equal((await platform.db.tx(own => own.query("update kept set name = 'mine' where name = 'first'"), { lockMs: 1000 })).rowCount, 1)
})

test('a query that a transaction left behind is not asked once the transaction is over, whether it was saved or not', async t => {
  const { platform, db } = await impatient(t, { queryMs: 20_000 })
  for (const isSaved of [true, false]) {
    const left: Promise<unknown>[] = []
    const held = Promise.withResolvers<Tx>()
    const whole = db.endingAt(performance.now() + 20_000, () => db.tx(async tx => {
      held.resolve(tx)
      left.push(tx.query("insert into kept values ('left')").catch((error: unknown) => error))
      if (!isSaved) throw new Error('Not now.')
    }))
    await (isSaved ? whole : assert.rejects(whole, /Not now/))
    left.push((await held.promise).query("insert into kept values ('late')").catch((error: unknown) => error))
    for (const error of await Promise.all(left)) assert.match(String(error), /^Error: The transaction is over/)
    assert.deepEqual((await platform.db.query('select name from kept')).rows, [{ name: 'first' }])
  }
})

const refuse = async () => { throw new Error('Not for this one.') }

test('work apart from the work that starts it has neither its end, nor its look before a save, nor its place', async t => {
  const { platform, db } = await impatient(t, { queryMs: 20_000 })
  const start = (work: () => Promise<unknown>) => db.during(refuse, () => db.endingAt(performance.now() - 1, work, refuse))
  await start(() => db.apart(() => db.query("insert into kept values ('apart')")))
  await assert.rejects(start(() => db.query("insert into kept values ('within')")), /Not for this one/)
  assert.deepEqual((await platform.db.query('select name from kept order by name')).rows, [{ name: 'apart' }, { name: 'first' }])
})

test('work that enters before each transaction holds its place only while one is open, and one inside another takes none', async t => {
  const { db } = await impatient(t, { queryMs: 20_000, max: 2 })
  const said: string[] = []
  const enter = async () => {
    said.push('in')
    return () => void said.push('out')
  }
  await db.endingAt(performance.now() + 10_000, async () => {
    said.push('begins')
    await db.query('select 1')
    await db.tx(async tx => {
      await tx.query('select 1')
      await db.query('select 1')
      said.push('both')
    })
    await assert.rejects(db.tx(async () => { throw new Error('no') }), /no/)
    await db.endingAt(performance.now() + 1000, () => db.query('select 1'))
    said.push('ends')
  }, enter)
  assert.deepEqual(said, ['begins', 'in', 'out', 'in', 'both', 'out', 'in', 'out', 'ends'])
  await assert.rejects(db.endingAt(performance.now() + 1000, () => db.query('select 1'), async () => { throw new Error('full') }), /full/)
})

const soon = () => performance.now() + 300

test('a part that has to end sooner takes its places like the rest, and never ends later than the whole', async t => {
  const { db } = await impatient(t, { queryMs: 20_000 })
  let places = 0
  const enter = async () => {
    places++
    return () => {}
  }
  const slow = () => db.query('select pg_sleep(1)')
  await db.endingAt(performance.now() + 10_000, async () => {
    await assert.rejects(db.sooner(soon(), slow), kindOf('query'))
    await slow()
  }, enter)
  assert.equal(places, 2)
  await assert.rejects(db.endingAt(soon(), () => db.sooner(performance.now() + 10_000, slow)), kindOf('query'))
})

test('work that has to end and is looked at before it is saved has both, whichever was set first', async t => {
  const { db } = await impatient(t, { queryMs: 20_000 })
  let looks = 0
  const look = async () => void looks++
  const save = async (name: string, waitMs = 0) => {
    await pause(waitMs)
    await db.tx(tx => tx.query('insert into kept values ($1)', [name]))
  }
  await db.endingAt(soon(), () => db.during(look, () => save('one')))
  await db.during(look, () => db.endingAt(soon(), () => save('two')))
  assert.equal(looks, 2)
  await assert.rejects(db.endingAt(soon(), () => db.during(look, () => save('three', 400))), kindOf('query'))
  await assert.rejects(db.during(look, () => db.endingAt(soon(), () => save('four', 400))), kindOf('query'))
  assert.equal(looks, 2)
  assert.deepEqual((await db.query('select name from kept order by name')).rows, [{ name: 'first' }, { name: 'one' }, { name: 'two' }])
})

test('a listener first opened by work that has to end goes on without that end', async t => {
  const { platform, db } = await impatient(t, {})
  const heard = Promise.withResolvers<unknown>()
  await db.endingAt(performance.now() + 500, () => db.listen('platform_test_wake', () => void db.query('select name from kept').then(({ rows }) => heard.resolve(rows), heard.resolve)))
  await pause(600)
  await platform.db.query("select pg_notify('platform_test_wake', 'now')")
  assert.deepEqual(await heard.promise, [{ name: 'first' }])
})

test('long work names its own limits for one transaction, and they end with it', async t => {
  const { platform, db } = await impatient(t, { queryMs: 200, lockMs: 100 })
  await db.tx(tx => tx.query('select pg_sleep(0.6)'), { queryMs: 20_000, lockMs: 20_000 })
  await assert.rejects(db.query('select pg_sleep(20)'), kindOf('query'))
  await whileLocked(platform, () => assert.rejects(db.tx(tx => tx.query('select pg_advisory_xact_lock(592)')), kindOf('lock')))
})

test('a database that stops answering ends the query, and the next one gets a new connection', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { url, links } = await proxied(t, platform)
  const db = createDb(new Secret(url), platform.log, { max: 1, queryMs: 200, lockMs: 100, silentMs: 300, connectMs: TEST_CONNECT_MS })
  t.after(() => db.close())
  await db.query('select 1')
  const link = links[0]
  assert.ok(link)
  link.silent = true
  await assert.rejects(db.query('select 2'), kindOf('query'))
  assert.equal((await db.query('select 3')).rowCount, 1)
  assert.equal(links.length, 2)
  const second = links[1]
  assert.ok(second)
  await assert.rejects(db.tx(async tx => {
    second.silent = true
    await tx.query('select 4')
  }), kindOf('query'))
  assert.equal((await db.query('select 5')).rowCount, 1)
  assert.equal(links.length, 3)
})

test('when every connection is busy the next one waits a set time and gets an error that says so', async t => {
  const { platform } = await impatient(t, {})
  const db = createDb(platform.config.databaseUrl, platform.log, { max: 1, connectMs: 1500 })
  t.after(() => db.close())
  await db.tx(async tx => {
    await tx.query('select 1')
    await assert.rejects(db.query('select 2'), kindOf('connection'))
    await assert.rejects(db.tx(other => other.query('select 3')), kindOf('connection'))
  })
  assert.equal((await db.query('select 4')).rowCount, 1)
})

test('the error of a query that took too long holds only its kind, the limit and the name of the work', async t => {
  const { platform, db } = await impatient(t, { queryMs: 200, lockMs: 100 })
  const said: unknown[] = []
  await assert.rejects(db.query("select pg_sleep(20), $1::text", ['private words']), error => Boolean(said.push(error)))
  await whileLocked(platform, () => assert.rejects(db.tx(tx => tx.query('update kept set name = $1', ['private words']), { work: 'keeping a name', lockMs: 150 }), error => Boolean(said.push(error))))
  assert.deepEqual(said.map(error => (error as Error).message), ['The database took too long (query, limit 200 ms, ordinary work).', 'The database took too long (lock, limit 150 ms, keeping a name).'])
  platform.log.warn('test.failed', { errors: said })
  assert.doesNotMatch(JSON.stringify(platform.logs) + said.map(error => JSON.stringify(Object.entries(error as Error))).join(), /private words|pg_sleep|update kept/)
})

test('a commit whose answer never comes is an error, its connection is thrown away, and saving again under the same key adds nothing', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.query('create table kept (name text primary key)')
  const { url, links } = await proxied(t, platform)
  const db = createDb(new Secret(url), platform.log, { max: 1, queryMs: 300, lockMs: 200, silentMs: 200, connectMs: TEST_CONNECT_MS })
  t.after(() => db.close())
  let hooks = 0
  const save = () => db.tx(async tx => {
    tx.afterCommit(() => void hooks++)
    return tx.query("insert into kept values ('once') on conflict do nothing")
  })
  await db.query('select 1')
  const [link] = links
  assert.ok(link)
  link.silentAfter = 'commit'
  await assert.rejects(save(), kindOf('query'))
  assert.equal(hooks, 0)
  assert.deepEqual((await platform.db.query('select name from kept')).rows, [{ name: 'once' }], 'it was saved, and nobody heard')
  assert.equal((await save()).rowCount, 0)
  assert.equal(links.length, 2)
  assert.deepEqual((await platform.db.query('select name from kept')).rows, [{ name: 'once' }])
})
