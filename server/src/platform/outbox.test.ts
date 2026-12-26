import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from 'node:test'
import days from './days.json' with { type: 'json' }
import { createOutbox, migrate, type OutboxMessage } from './index.ts'
import { testPlatform } from './testing/index.ts'

const run = promisify(execFile)

async function setup(t: test.TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await migrate(platform.db, [])
  const seen: OutboxMessage[] = []
  return { platform, seen }
}

test('a message is delivered after its transaction commits, and never when it rolls back', async t => {
  const { platform, seen } = await setup(t)
  platform.outbox.on('note.saved', async message => void seen.push(message))

  await platform.db.tx(async tx => {
    await platform.outbox.add(tx, 'note.saved', 'n1', { id: 'n1' })
    assert.equal(await platform.outbox.drain(), 0, 'not visible before commit')
  })
  await assert.rejects(platform.db.tx(async tx => {
    await platform.outbox.add(tx, 'note.saved', 'n2', { id: 'n2' })
    throw new Error('abort')
  }))

  assert.equal(await platform.outbox.drain(), 1)
  assert.deepEqual(seen, [{ topic: 'note.saved', key: 'n1', payload: { id: 'n1' }, attempt: 1 }])
  assert.equal(await platform.outbox.drain(), 0)
})

test('a started outbox delivers right after commit without being asked', async t => {
  const { platform, seen } = await setup(t)
  const delivered = new Promise<void>(resolve => platform.outbox.on('note.saved', async message => {
    seen.push(message)
    resolve()
  }))
  platform.outbox.start()
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'n1', {}))
  await delivered
  assert.equal(seen.length, 1)
})

test('a repeated key is a no-op', async t => {
  const { platform, seen } = await setup(t)
  platform.outbox.on('note.saved', async message => void seen.push(message))
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'same', { v: 1 }))
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'same', { v: 2 }))
  assert.equal(await platform.outbox.drain(), 1)
  assert.deepEqual(seen.map(m => m.payload), [{ v: 1 }])
})

test('a message whose handler threw is delivered again later', async t => {
  const { platform, seen } = await setup(t)
  let fail = true
  platform.outbox.on('note.saved', async message => {
    if (fail) throw new Error('telegram is down')
    seen.push(message)
  })
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'n1', {}))

  assert.equal(await platform.outbox.drain(), 0)
  assert.equal(await platform.outbox.drain(), 0, 'waits before the retry')
  assert.ok(platform.logs.some(line => line['event'] === 'outbox.handler_failed'))
  fail = false
  platform.clock.advance(2000)
  assert.equal(await platform.outbox.drain(), 1)
  assert.equal(seen[0]?.attempt, 2)
})

test('an error that says how long to wait sets the time of the next try, and only that try', async t => {
  const { platform, seen } = await setup(t)
  const errors = [Object.assign(new Error('too many requests'), { retryAfterMs: 90_000 }), new Error('down')]
  platform.outbox.on('note.saved', async message => {
    const error = errors.shift()
    if (error) throw error
    seen.push(message)
  })
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'n1', {}))
  await platform.outbox.drain()
  platform.clock.advance(89_999)
  await platform.outbox.drain()
  assert.equal(errors.length, 1, 'waits the whole time it was told')
  platform.clock.advance(1)
  await platform.outbox.drain()
  assert.equal(errors.length, 0)
  platform.clock.advance(4000)
  assert.equal(await platform.outbox.drain(), 1, 'the next error waits its usual time')
  assert.equal(seen[0]?.attempt, 3)
})

test('a message whose process died mid-delivery is delivered by the next process once its lease ends', async t => {
  const { platform, seen } = await setup(t)
  const child = new URL('./fixtures/outbox-crash.ts', import.meta.url).pathname
  const crashed = await run(process.execPath, [child, platform.config.databaseUrl.reveal(), platform.clock.now().toISOString()]).then(
    () => null,
    (error: { code?: number }) => error.code,
  )
  assert.equal(crashed, 3, 'the child died inside its handler')

  platform.outbox.on('crash.test', async message => void seen.push(message))
  assert.equal(await platform.outbox.drain(), 0, 'the dead process still holds the lease')
  platform.clock.advance(60_001)
  assert.equal(await platform.outbox.drain(), 1)
  assert.deepEqual(seen, [{ topic: 'crash.test', key: 'only', payload: { n: 1 }, attempt: 2 }])
})

test('only delivered messages of the named topic are forgotten, once old enough, and the undelivered ones can be read', async t => {
  const { platform } = await setup(t)
  const { outbox, clock, db } = platform
  const start = clock.now()
  const add = (topic: string, key: string) => db.tx(tx => outbox.add(tx, topic, key, { key }))
  outbox.on('note.saved', async message => {
    if (message.key === 'stuck') throw new Error('not yet')
  })
  outbox.on('note.other', async () => {})
  await add('note.saved', 'old')
  await add('note.saved', 'stuck')
  await add('note.other', 'other')
  await outbox.drain()
  clock.advance(1000)
  await add('note.saved', 'new')
  await outbox.drain()

  assert.deepEqual(await outbox.waiting(['note.saved', 'note.other']), [{ key: 'stuck' }])
  assert.equal(await outbox.forget('note.saved', start), 0)
  assert.equal(await outbox.forget('note.saved', clock.now()), 1)
  const { rows } = await db.query<{ key: string }>('select key from platform_outbox order by id')
  assert.deepEqual(rows.map(row => row.key), ['stuck', 'other', 'new'])
})

test('a delivered message is deleted once it is old enough, in batches, and one never delivered stays and is named', async t => {
  const { platform } = await setup(t)
  const DAY = 24 * 60 * 60_000
  let down = true
  platform.outbox.on('note.saved', async () => {})
  platform.outbox.on('note.stuck', async () => {
    if (down) throw new Error('telegram is down')
  })
  await platform.db.query("insert into platform_outbox (topic, key, payload, created_at, next_attempt_at) select 'note.saved', 'n' || g, '{}', $1, $1 from generate_series(1, 1001) g", [platform.clock.now()])
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.stuck', 's1', { text: 'private words' }))
  await platform.outbox.drain()
  const left = async () => (await platform.db.query<{ topic: string; n: number }>('select topic, count(*)::int as n from platform_outbox group by topic order by topic')).rows

  platform.clock.advance(days.deliveredMessageDays * DAY)
  await platform.outbox.drain()
  assert.deepEqual(await left(), [{ topic: 'note.saved', n: 1001 }, { topic: 'note.stuck', n: 1 }])

  platform.clock.advance(60 * 60_000)
  await platform.outbox.drain()
  assert.deepEqual(await left(), [{ topic: 'note.stuck', n: 1 }])
  const named = platform.logs.filter(line => line['event'] === 'outbox.undelivered').at(-1)
  assert.equal(named?.['topic'], 'note.stuck')
  assert.equal(named?.['messages'], 1)
  assert.doesNotMatch(JSON.stringify(platform.logs), /private words/)

  down = false
  platform.clock.advance(60 * 60_000)
  assert.equal(await platform.outbox.drain(), 1, 'the old message is still delivered')
})

test('messages that fall due together are handled in id order, even after an earlier try left the table in another order', async t => {
  const { platform, seen } = await setup(t)
  platform.outbox.on('note.saved', async message => void seen.push(message))
  const now = platform.clock.now()
  for (let id = 1; id <= 6; id++) {
    await platform.db.query('insert into platform_outbox (id, topic, key, payload, created_at, next_attempt_at) values ($1, $2, $3, $4, $5, $5)', [id, 'note.saved', `k${id}`, JSON.stringify({ id }), now])
  }
  for (let id = 6; id >= 1; id--) await platform.db.query('update platform_outbox set attempts = attempts + 1 where id = $1', [id])
  await platform.db.query('analyze platform_outbox')
  await platform.outbox.drain()
  assert.deepEqual(
    seen.map(message => message.key),
    Array.from({ length: 6 }, (_, i) => `k${i + 1}`),
  )
})

const answered = () => new Promise(resolve => setTimeout(resolve, 100))

async function twoServers(t: test.TestContext) {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { platform } = await setup(t)
  const { db, clock, log, outbox: one, logs } = platform
  const other = createOutbox({ db, clock, log })
  const add = (key: string) => db.tx(tx => one.add(tx, 'note.saved', key, { words: 'private words' }))
  const pass = async (seconds: number) => {
    for (let left = seconds; left > 0; left -= 20) {
      clock.advance(20_000)
      t.mock.timers.tick(20_000)
      await answered()
    }
  }
  const row = async (key: string) => (await db.query<{ attempts: number; delivered: boolean }>('select attempts, delivered_at is not null as delivered from platform_outbox where key = $1', [key])).rows[0]
  return { platform, clock, logs, one, other, add, pass, row }
}

test('with two servers on one database, messages that wait behind slow ones are each handled once', async t => {
  const { one, other, add, pass } = await twoServers(t)
  const seen: string[] = []
  const held = new Map(['a', 'b', 'c', 'd'].map(key => [key, Promise.withResolvers<void>()]))
  for (const outbox of [one, other]) outbox.on('note.saved', async ({ key }) => {
    seen.push(key)
    if (outbox === one) await held.get(key)?.promise
  })
  for (const key of held.keys()) await add(key)
  const running = one.drain()
  await pass(40)
  held.get('a')?.resolve()
  await pass(40)
  await other.drain()
  for (const { resolve } of held.values()) resolve()
  await running
  assert.deepEqual(seen.toSorted(), ['a', 'b', 'c', 'd'])
})

test('a message stays with its server for as long as its handler runs, and the log names one that takes five minutes, without its content', async t => {
  const { platform, logs, one, other, add, pass, row } = await twoServers(t)
  const held = Promise.withResolvers<void>()
  one.on('note.saved', () => held.promise)
  other.on('note.saved', async () => assert.fail('a second server took it'))
  await add('a')
  const running = one.drain()
  const long = () => logs.filter(line => line['event'] === 'outbox.long_in_hand')
  await pass(280)
  assert.equal(await other.drain(), 0)
  assert.equal(long().length, 0)
  await pass(120)
  const taken = await other.drain()
  held.resolve()
  const sent = await running
  assert.equal(taken, 0)
  const { rows: [named] } = await platform.db.query<{ id: string }>("select id from platform_outbox where key = 'a'")
  assert.deepEqual(long().map(({ topic, outboxId, outboxKey }) => ({ topic, outboxId, outboxKey })), [{ topic: 'note.saved', outboxId: named?.id, outboxKey: undefined }])
  assert.doesNotMatch(JSON.stringify(logs), /private words/)
  assert.equal(sent, 1)
  assert.deepEqual(await row('a'), { attempts: 1, delivered: true })
})

test('a message that fails while its time is renewed is tried again when its retry is due, also when the renewal answers late', async t => {
  const { platform, clock, add } = await twoServers(t)
  const { db, log } = platform
  const late: typeof db.query = async (sql, params) => {
    if (/set next_attempt_at = \$3 where/.test(sql)) await answered()
    return db.query(sql, params)
  }
  const outbox = createOutbox({ db: { ...db, query: late }, clock, log })
  const held = Promise.withResolvers<void>()
  let tries = 0
  outbox.on('note.saved', () => (++tries === 1 ? held.promise : Promise.resolve()))
  await add('a')
  const running = outbox.drain()
  await answered()
  t.mock.timers.tick(20_000)
  held.reject(new Error('telegram is down'))
  await running
  await answered()
  await answered()
  clock.advance(2000)
  assert.equal(await outbox.drain(), 1)
})

test('a server that lost a message to another one changes nothing about it afterwards', async t => {
  const { clock, one, other, add, row } = await twoServers(t)
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  one.on('note.saved', () => first.promise)
  other.on('note.saved', () => second.promise)
  await add('a')
  const lost = one.drain()
  await answered()
  clock.advance(60_001)
  const taken = other.drain()
  await answered()
  first.resolve()
  assert.equal(await lost, 0)
  assert.deepEqual(await row('a'), { attempts: 2, delivered: false })
  second.resolve()
  assert.equal(await taken, 1)
  assert.deepEqual(await row('a'), { attempts: 2, delivered: true })
})

test('stop waits for the message in hand and leaves the others to the next server, which sends them at once', async t => {
  const { one, other, add } = await twoServers(t)
  const seen: string[] = []
  const held = Promise.withResolvers<void>()
  one.on('note.saved', async ({ key }) => {
    seen.push(`one ${key}`)
    await held.promise
  })
  other.on('note.saved', async ({ key }) => void seen.push(`other ${key}`))
  for (const key of ['a', 'b', 'c']) await add(key)
  one.start()
  await answered()
  let isStopped = false
  const stopping = one.stop().then(() => void (isStopped = true))
  await answered()
  assert.equal(isStopped, false)
  held.resolve()
  await stopping
  assert.deepEqual(seen, ['one a'])
  assert.equal(await other.drain(), 2)
  assert.deepEqual(seen, ['one a', 'other b', 'other c'])
})

test('a server that died holds back only the message it had in hand', async t => {
  const { platform, seen } = await setup(t)
  const child = new URL('./fixtures/outbox-crash.ts', import.meta.url).pathname
  await platform.db.query("insert into platform_outbox (topic, key, payload, created_at, next_attempt_at) select 'crash.test', 'n' || g, '{}', $1, $1 from generate_series(1, 3) g", [platform.clock.now()])
  await assert.rejects(run(process.execPath, [child, platform.config.databaseUrl.reveal(), platform.clock.now().toISOString()]))
  platform.outbox.on('crash.test', async message => void seen.push(message))
  assert.equal(await platform.outbox.drain(), 3)
  platform.clock.advance(60_001)
  assert.equal(await platform.outbox.drain(), 1)
  assert.deepEqual(seen.map(({ key }) => key), ['n2', 'n3', 'only', 'n1'])
})

test('a message this server saw waiting is left alone once another server has taken it', async t => {
  const { one, other, add } = await twoServers(t)
  const seen: string[] = []
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  one.on('note.saved', async ({ key }) => {
    seen.push(`one ${key}`)
    await first.promise
  })
  other.on('note.saved', async ({ key }) => {
    seen.push(`other ${key}`)
    await second.promise
  })
  for (const key of ['a', 'b']) await add(key)
  const running = one.drain()
  await answered()
  const beside = other.drain()
  await answered()
  first.resolve()
  assert.equal(await running, 1)
  assert.deepEqual(seen, ['one a', 'other b'])
  second.resolve()
  assert.equal(await beside, 1)
})

test('a server that lost a message and then fails with it leaves it to the server that has it', async t => {
  const { clock, one, other, add } = await twoServers(t)
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let tries = 0
  one.on('note.saved', () => (++tries === 1 ? first.promise : Promise.resolve()))
  other.on('note.saved', () => second.promise)
  await add('a')
  const lost = one.drain()
  await answered()
  clock.advance(60_001)
  const taken = other.drain()
  await answered()
  first.reject(new Error('telegram is down'))
  await lost
  clock.advance(10_000)
  assert.equal(await one.drain(), 0)
  assert.equal(tries, 1)
  second.resolve()
  assert.equal(await taken, 1)
})

test('a server that lost a message does not put off its next try at another server', async t => {
  const { clock, one, other, add } = await twoServers(t)
  const held = Promise.withResolvers<void>()
  let tries = 0
  one.on('note.saved', () => held.promise)
  other.on('note.saved', async () => {
    if (++tries === 1) throw new Error('telegram is down')
  })
  await add('a')
  const lost = one.drain()
  await answered()
  clock.advance(60_001)
  assert.equal(await other.drain(), 0)
  t.mock.timers.tick(20_000)
  await answered()
  clock.advance(4000)
  assert.equal(await other.drain(), 1)
  held.resolve()
  assert.equal(await lost, 0)
})

test('a message whose time could not be renewed is still sent and marked, and the log names it by its row', async t => {
  const { platform, logs, clock, add, pass, row } = await twoServers(t)
  const { db, log } = platform
  const broken: typeof db.query = async (sql, params) => {
    if (/set next_attempt_at = \$3 where/.test(sql)) throw new Error('the connection failed')
    return db.query(sql, params)
  }
  const outbox = createOutbox({ db: { ...db, query: broken }, clock, log })
  const held = Promise.withResolvers<void>()
  outbox.on('note.saved', () => held.promise)
  await add('a')
  const running = outbox.drain()
  await answered()
  await pass(40)
  held.resolve()
  assert.equal(await running, 1)
  assert.deepEqual(await row('a'), { attempts: 1, delivered: true })
  const failed = logs.filter(line => line['event'] === 'outbox.renew_failed')
  assert.equal(failed.length, 2)
  assert.ok(failed.every(line => line['outboxId'] && !('outboxKey' in line)))
})

test('a failed message is not put off by a renewal once its handler has ended', async t => {
  const { one, clock, add } = await twoServers(t)
  let tries = 0
  one.on('note.saved', async () => {
    if (++tries === 1) throw new Error('telegram is down')
  })
  await add('a')
  assert.equal(await one.drain(), 0)
  t.mock.timers.tick(20_000)
  await answered()
  clock.advance(2000)
  assert.equal(await one.drain(), 1)
})
