import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from 'node:test'
import days from './days.json' with { type: 'json' }
import { createDb, createOutbox as openOutbox, migrate, type Outbox, type OutboxMessage } from './index.ts'
import type { Need } from './outbox.ts'
import { testPlatform, type TestPlatform } from './testing/index.ts'

const run = promisify(execFile)

const LONGEST_MS = 20_000

async function within<T>(what: string, wait: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${LONGEST_MS / 1000} s`)), LONGEST_MS)
  })
  try {
    return await Promise.race([wait, late])
  } finally {
    clearTimeout(timer)
  }
}

function limited(outbox: Outbox): Outbox {
  return { ...outbox, drain: () => within('a drain', outbox.drain()), stop: () => within('a stop', outbox.stop()) }
}

const createOutbox: typeof openOutbox = options => limited(openOutbox(options))

async function setup(t: test.TestContext) {
  const opened = await within('opening the test database', testPlatform())
  const platform = { ...opened, outbox: limited(opened.outbox) }
  t.after(() => within('closing the test platform', opened.close()))
  await within('making the table', migrate(platform.db, []))
  const seen: OutboxMessage[] = []
  return { platform, seen }
}

test('a message is delivered after its transaction commits, and never when it rolls back', async t => {
  const { platform, seen } = await setup(t)
  platform.outbox.on('note.saved', async message => void seen.push(message))

  await platform.db.tx(async tx => {
    await platform.outbox.add(tx, 'note.saved', 'n1', { order: 'none', id: 'n1' })
    assert.equal(await platform.outbox.drain(), 0, 'not visible before commit')
  })
  await assert.rejects(platform.db.tx(async tx => {
    await platform.outbox.add(tx, 'note.saved', 'n2', { order: 'none', id: 'n2' })
    throw new Error('abort')
  }))

  assert.equal(await platform.outbox.drain(), 1)
  assert.deepEqual(seen, [{ topic: 'note.saved', key: 'n1', payload: { order: 'none', id: 'n1' }, attempt: 1, waits: 0 }])
  assert.equal(await platform.outbox.drain(), 0)
})

test('a started outbox delivers right after commit without being asked', async t => {
  const { platform, seen } = await setup(t)
  const delivered = new Promise<void>(resolve => platform.outbox.on('note.saved', async message => {
    seen.push(message)
    resolve()
  }))
  platform.outbox.start()
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'n1', { order: 'none' }))
  await within('the delivery right after the commit', delivered)
  assert.equal(seen.length, 1)
})

test('a repeated key is a no-op', async t => {
  const { platform, seen } = await setup(t)
  platform.outbox.on('note.saved', async message => void seen.push(message))
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'same', { order: 'none', v: 1 }))
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'same', { order: 'none', v: 2 }))
  assert.equal(await platform.outbox.drain(), 1)
  assert.deepEqual(seen.map(m => m.payload), [{ order: 'none', v: 1 }])
})

const note = (key: string, text = key) => ({ key, payload: { order: 'none' as const, text } })

test('messages added together keep their order, leave out a key that is there, and wake the outbox once', async t => {
  const { platform, seen } = await setup(t)
  const { db, outbox } = platform
  outbox.on('note.saved', async message => void seen.push(message))
  const woken: number[] = []
  const addAll = (messages: ReturnType<typeof note>[]) => db.tx(async tx => {
    let wakes = 0
    await outbox.addAll({ ...tx, afterCommit: fn => {
      wakes++
      tx.afterCommit(fn)
    } }, 'note.saved', messages)
    woken.push(wakes)
  })

  await db.tx(tx => outbox.add(tx, 'note.saved', 'n2', { order: 'none', text: 'the first n2' }))
  await addAll([note('n9'), note('n2'), note('n1', 'quotes " \\ and {braces}, NULL'), note('n5'), note('n5', 'again')])
  await addAll([])
  await assert.rejects(db.tx(async tx => {
    await outbox.addAll(tx, 'note.saved', [note('n7')])
    throw new Error('abort')
  }))
  const { rows } = await db.query<{ key: string; text: string }>("select key, payload->>'text' as text from platform_outbox order by id")
  assert.deepEqual(rows.map(row => [row.key, row.text]), [['n2', 'the first n2'], ['n9', 'n9'], ['n1', 'quotes " \\ and {braces}, NULL'], ['n5', 'n5']])
  assert.deepEqual(woken, [1, 0])
  assert.equal(await outbox.drain(), 4)
  assert.deepEqual(seen.map(message => message.key).toSorted(), ['n1', 'n2', 'n5', 'n9'])

  outbox.start()
  t.after(() => outbox.stop())
  await addAll([note('n6')])
  await within('the delivery', (async () => {
    while (seen.length < 5) await new Promise(resolve => setTimeout(resolve, 10))
  })())
})

test('a message whose handler threw is delivered again later', async t => {
  const { platform, seen } = await setup(t)
  let fail = true
  platform.outbox.on('note.saved', async message => {
    if (fail) throw new Error('telegram is down')
    seen.push(message)
  })
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'n1', { order: 'none' }))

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
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'n1', { order: 'none' }))
  await platform.outbox.drain()
  platform.clock.advance(89_999)
  await platform.outbox.drain()
  assert.equal(errors.length, 1, 'waits the whole time it was told')
  platform.clock.advance(1)
  await platform.outbox.drain()
  assert.equal(errors.length, 0)
  platform.clock.advance(1999)
  assert.equal(await platform.outbox.drain(), 0)
  platform.clock.advance(1)
  assert.equal(await platform.outbox.drain(), 1, 'the next error waits its usual time')
  assert.deepEqual([seen[0]?.attempt, seen[0]?.waits], [2, 1])
})

const wait = (retryAfterMs = 1000) => Object.assign(new Error('not yet'), { retryAfterMs })

test('tries told to wait and real failures are counted apart, in any order, and only the failures lengthen the pause', async t => {
  const { platform } = await setup(t)
  const { clock, db, outbox, logs } = platform
  const told: Array<[number, number]> = []
  const ends = [wait(), new Error('down'), wait(), wait(), new Error('down'), wait()]
  outbox.on('note.saved', async ({ attempt, waits }) => {
    told.push([attempt, waits])
    const error = ends.shift()
    if (error) throw error
  })
  await db.tx(tx => outbox.add(tx, 'note.saved', 'n1', { order: 'none' }))
  assert.deepEqual(await outbox.tries('note.saved', 'n1'), { failures: 0, waits: 0 })
  const counted = []
  for (const pause of [1000, 2000, 1000, 1000, 4000, 1000]) {
    await outbox.drain()
    counted.push(await outbox.tries('note.saved', 'n1'))
    clock.advance(pause - 1)
    const before = told.length
    await outbox.drain()
    assert.equal(told.length, before)
    clock.advance(1)
  }
  assert.equal(await outbox.drain(), 1)
  assert.deepEqual(told, [[1, 0], [1, 1], [2, 1], [2, 2], [2, 3], [3, 3], [3, 4]])
  assert.deepEqual(counted, [[0, 1], [1, 1], [1, 2], [1, 3], [2, 3], [2, 4]].map(([failures, waits]) => ({ failures, waits })))
  assert.deepEqual(logs.filter(line => line['event'] === 'outbox.handler_failed').map(line => line['isWait']), [true, false, true, true, false, true])
  assert.equal(await outbox.tries('note.saved', 'n1'), null, 'a delivered message has no open tries')
  assert.equal(await outbox.tries('note.saved', 'never'), null)
})

const notDue = (notDueMs: number) => Object.assign(new Error('not due yet'), { notDueMs })

test('a message that is not due yet comes back at its time with every try and every wait still whole, and no line in the log', async t => {
  const { platform } = await setup(t)
  const { clock, db, outbox, logs } = platform
  const told: Array<[number, number]> = []
  const ends = [notDue(5000), new Error('down'), notDue(5000), wait(), notDue(5000), notDue(0)]
  outbox.on('note.saved', async ({ attempt, waits }) => {
    told.push([attempt, waits])
    const error = ends.shift()
    if (error) throw error
  })
  await db.tx(tx => outbox.add(tx, 'note.saved', 'n1', { order: 'none' }))
  const counted = []
  for (const pause of [5000, 2000, 5000, 1000, 5000, 1000]) {
    await outbox.drain()
    counted.push(await outbox.tries('note.saved', 'n1'))
    clock.advance(pause - 1)
    const before = told.length
    await outbox.drain()
    assert.equal(told.length, before)
    clock.advance(1)
  }
  assert.equal(await outbox.drain(), 1)
  assert.deepEqual(told, [[1, 0], [1, 0], [2, 0], [2, 0], [2, 1], [2, 1], [2, 1]])
  assert.deepEqual(counted, [[0, 0], [1, 0], [1, 0], [1, 1], [1, 1], [1, 1]].map(([failures, waits]) => ({ failures, waits })))
  assert.equal(logs.filter(line => line['event'] === 'outbox.handler_failed').length, 2)
})

for (const [what, later] of [['told to wait', wait(60_000)], ['not due yet', notDue(60_000)]] as const) {
  test(`a message that failed once and then is ${what} lets a later one of its account go first`, async t => {
    const { platform } = await setup(t)
    const { clock, db, outbox } = platform
    const seen: string[] = []
    const ends = [new Error('down'), later]
    outbox.on('note.saved', async ({ key }) => {
      seen.push(key)
      const end = key === 'first' && ends.shift()
      if (end) throw end
    })
    const add = (key: string) => db.tx(tx => outbox.add(tx, 'note.saved', key, { accountId: 'acct_1' }))
    await add('first')
    await outbox.drain()
    clock.advance(2000)
    await outbox.drain()
    await add('second')
    assert.equal(await outbox.drain(), 1)
    assert.deepEqual(seen, ['first', 'first', 'second'])
  })
}

test('a message that is never due is named in the log after a day, and is still there', async t => {
  const { platform } = await setup(t)
  const { clock, db, outbox, logs } = platform
  outbox.on('note.saved', async () => {
    throw notDue(60_000)
  })
  await db.tx(tx => outbox.add(tx, 'note.saved', 'n1', { order: 'none' }))
  const named = () => logs.filter(line => line['event'] === 'outbox.undelivered').map(({ topic, messages }) => ({ topic, messages }))
  await outbox.drain()
  clock.advance(23 * 60 * 60_000)
  await outbox.drain()
  assert.deepEqual(named(), [])
  clock.advance(2 * 60 * 60_000)
  await outbox.drain()
  assert.deepEqual(named(), [{ topic: 'note.saved', messages: 1 }])
  assert.deepEqual(await outbox.tries('note.saved', 'n1'), { failures: 0, waits: 0 })
})

test('a message told to wait lets a later one of its account go first', async t => {
  const { platform } = await setup(t)
  const { clock, db, outbox } = platform
  const seen: string[] = []
  let isMade = false
  outbox.on('reply', async () => {
    seen.push('reply')
    if (!isMade) throw wait()
  })
  outbox.on('result', async () => {
    seen.push('result')
    isMade = true
  })
  await db.tx(async tx => {
    await outbox.add(tx, 'reply', 'r1', { accountId: 'acct_1' })
    await outbox.add(tx, 'result', 'r1', { accountId: 'acct_1' })
  })
  assert.equal(await outbox.drain(), 1)
  assert.deepEqual(seen, ['reply', 'result'])
  clock.advance(1000)
  assert.equal(await outbox.drain(), 1)
})

test('a server from before the count of waits writes to the same table, and its tries count as failures', async t => {
  const { platform, seen } = await setup(t)
  const { clock, db, outbox } = platform
  const now = clock.now()
  await db.query("insert into platform_outbox (topic, key, payload, created_at, next_attempt_at) values ('note.saved', 'n1', '{}', $1, $1) on conflict (topic, key) do nothing", [now])
  const old = async (error: string) => {
    const { rows } = await db.query<{ id: string; attempts: number }>("update platform_outbox set attempts = attempts + 1, next_attempt_at = $1, last_error = null where key = 'n1' returning id, topic, key, payload, attempts", [now])
    await db.query('update platform_outbox set next_attempt_at = $3, last_error = $4 where id = $1 and attempts = $2 and delivered_at is null', [rows[0]?.id, rows[0]?.attempts, now, error])
  }
  await old('not yet')
  await old('down')
  assert.deepEqual(await outbox.tries('note.saved', 'n1'), { failures: 2, waits: 0 })
  let isBusy = true
  outbox.on('note.saved', async message => {
    if (isBusy) throw wait()
    seen.push(message)
  })
  await outbox.drain()
  assert.deepEqual(await outbox.tries('note.saved', 'n1'), { failures: 2, waits: 1 })
  await old('not yet')
  assert.deepEqual(await outbox.tries('note.saved', 'n1'), { failures: 3, waits: 1 })
  isBusy = false
  assert.equal(await outbox.drain(), 1)
  assert.deepEqual([seen[0]?.attempt, seen[0]?.waits], [4, 1])
})

test('a message whose process died mid-delivery is delivered by the next process once its lease ends', async t => {
  const { platform, seen } = await setup(t)
  const child = new URL('./fixtures/outbox-crash.ts', import.meta.url).pathname
  const crashed = await within('the process that dies', run(process.execPath, [child, platform.config.databaseUrl.reveal(), platform.clock.now().toISOString()], { timeout: LONGEST_MS })).then(
    () => null,
    (error: { code?: number }) => error.code,
  )
  assert.equal(crashed, 3, 'the child died inside its handler')

  platform.outbox.on('crash.test', async message => void seen.push(message))
  assert.equal(await platform.outbox.drain(), 0, 'the dead process still holds the lease')
  platform.clock.advance(60_001)
  assert.equal(await platform.outbox.drain(), 1)
  assert.deepEqual(seen, [{ topic: 'crash.test', key: 'only', payload: { order: 'none', n: 1 }, attempt: 2, waits: 0 }])
})

test('only delivered messages of the named topic are forgotten, once old enough, and the undelivered ones can be read', async t => {
  const { platform } = await setup(t)
  const { outbox, clock, db } = platform
  const start = clock.now()
  const add = (topic: string, key: string) => db.tx(tx => outbox.add(tx, topic, key, { order: 'none', key }))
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

  assert.deepEqual(await outbox.waiting(['note.saved', 'note.other']), [{ order: 'none', key: 'stuck' }])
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
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.stuck', 's1', { order: 'none', text: 'private words' }))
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
  const add = (key: string, accountId = 'acct_1', topic = 'note.saved') => db.tx(tx => one.add(tx, topic, key, { accountId, words: 'private words' }))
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
  const held = new Map(['a', 'b', 'c', 'd', 'e', 'f'].map(key => [key, Promise.withResolvers<void>()]))
  for (const outbox of [one, other]) outbox.on('note.saved', async ({ key }) => {
    seen.push(key)
    if (outbox === one) await held.get(key)?.promise
  })
  for (const key of held.keys()) await add(key, `acct_${key}`)
  const running = one.drain()
  await pass(40)
  held.get('a')?.resolve()
  await pass(40)
  await other.drain()
  for (const { resolve } of held.values()) resolve()
  await running
  assert.deepEqual(seen.toSorted(), ['a', 'b', 'c', 'd', 'e', 'f'])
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
    if (/set next_attempt_at = \$\d where/.test(sql)) await answered()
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

test('what a server that died had in hand goes before the later messages of its account, and holds back no other account', async t => {
  const { platform, seen } = await setup(t)
  const child = new URL('./fixtures/outbox-crash.ts', import.meta.url).pathname
  await platform.db.query(`insert into platform_outbox (topic, key, payload, created_at, next_attempt_at) select 'crash.test', 'n' || g, '{"accountId":"acct_1"}', $1, $1 from generate_series(1, 3) g`, [platform.clock.now()])
  await assert.rejects(run(process.execPath, [child, platform.config.databaseUrl.reveal(), platform.clock.now().toISOString()]))
  platform.outbox.on('crash.test', async message => void seen.push(message))
  assert.equal(await platform.outbox.drain(), 1)
  platform.clock.advance(60_001)
  assert.equal(await platform.outbox.drain(), 3)
  assert.deepEqual(seen.map(({ key }) => key), ['only', 'n1', 'n2', 'n3'])
})

test('a message of one account does not wait for a slow one of another, and messages of one account go one after the other', async t => {
  const { one, add } = await twoServers(t)
  const seen: string[] = []
  const slow = Promise.withResolvers<void>()
  for (const topic of ['note.saved', 'note.other']) one.on(topic, async ({ key }) => {
    seen.push(key)
    if (key === 'slow') await slow.promise
  })
  one.start()
  await add('slow', 'acct_a')
  await answered()
  await add('later', 'acct_a', 'note.other')
  await add('quick', 'acct_b')
  await answered()
  assert.deepEqual(seen, ['slow', 'quick'])
  slow.resolve()
  await answered()
  assert.deepEqual(seen, ['slow', 'quick', 'later'])
})

test('at most four messages are in hand at once, and an account with many takes one place', async t => {
  const { one, add } = await twoServers(t)
  let now = 0
  let most = 0
  const open: Array<() => void> = []
  const seen: string[] = []
  one.on('note.saved', async ({ key }) => {
    seen.push(key)
    most = Math.max(most, ++now)
    await new Promise<void>(resolve => void open.push(resolve))
    now--
  })
  for (let n = 0; n < 30; n++) await add(`big-${n}`, 'acct_big')
  for (let n = 0; n < 6; n++) await add(`small-${n}`, `acct_${n}`)
  const running = one.drain()
  await answered()
  assert.deepEqual(seen, ['big-0', 'small-0', 'small-1', 'small-2'])
  for (const go of open.splice(1)) go()
  await answered()
  assert.deepEqual(seen.slice(4), ['small-3', 'small-4', 'small-5'])
  for (let n = 0; seen.length < 36 || open.length; n++) {
    assert.ok(n < 5000)
    for (const go of open.splice(0)) go()
    await new Promise(resolve => setTimeout(resolve, 1))
  }
  assert.equal(await running, 36)
  assert.equal(most, 4)
  assert.deepEqual(seen.filter(key => key.startsWith('big')), Array.from({ length: 30 }, (_, n) => `big-${n}`))
})

const backlog = (platform: Awaited<ReturnType<typeof setup>>['platform'], accounts: number, count: number) =>
  platform.db.query(
    `insert into platform_outbox (topic, key, payload, created_at, next_attempt_at)
     select 'note.saved', 'old-' || n, jsonb_build_object('accountId', 'acct_old_' || n % $1), $2, $2 from generate_series(0, $3 - 1) n`,
    [accounts, platform.clock.now(), count],
  )

for (const accounts of [1, 10]) {
  test(`a new message goes out within the next look, not after the list, while ${accounts === 1 ? 'another account has' : `${accounts} other accounts have`} 1,000 waiting`, async t => {
    const { platform, one, clock, add } = await twoServers(t)
    const seen: string[] = []
    one.on('note.saved', async ({ key }) => {
      if (seen.push(key) !== 50) return
      await add('new', 'acct_new')
      clock.advance(1000)
      void one.drain()
    })
    await backlog(platform, accounts, 1000)
    assert.equal(await one.drain(), 1001)
    const between = seen.indexOf('new') - 50
    assert.ok(between >= 0 && between <= accounts + 4, `${between} older messages went before it`)
  })
}

for (const isBusy of [false, true]) {
  test(`with four slow messages in hand and ten accounts with a backlog, a new message waits for one round of all accounts, not longer${isBusy ? ', also when more keep coming in' : ''}`, async t => {
    const { platform, one, clock, add } = await twoServers(t)
    const seen: string[] = []
    const open: Array<() => void> = []
    one.on('note.saved', async ({ key }) => {
      seen.push(key)
      await new Promise<void>(resolve => void open.push(resolve))
    })
    await backlog(platform, 10, 1000)
    const running = one.drain()
    const until = async (count: number) => {
      for (let n = 0; seen.length < count; n++) {
        assert.ok(n < 2000)
        await new Promise(resolve => setTimeout(resolve, 1))
      }
    }
    await until(4)
    const next = async () => {
      clock.advance(250)
      open.shift()?.()
      await until(seen.length + 1)
    }
    for (let n = 0; n < 20; n++) await next()
    await add('new', 'acct_new')
    void one.drain()
    const before = seen.length
    for (let n = 1; n <= 100 && !seen.includes('new'); n++) {
      if (isBusy && n % 4 === 0) {
        await add(`more-${n}`, 'acct_old_0')
        void one.drain()
      }
      await next()
    }
    const stopped = one.stop()
    for (const go of open) go()
    await Promise.all([stopped, running])
    const between = seen.indexOf('new') < 0 ? 'all' : seen.indexOf('new') - before
    assert.ok(between !== 'all' && between <= 14, `${between} older messages went before it`)
  })
}

async function failing(t: test.TestContext) {
  const { platform, clock, logs } = await twoServers(t)
  const { db, log } = platform
  const seen: string[] = []
  const asked: string[] = []
  const slow = Promise.withResolvers<void>()
  let isFailing: ((sql: string) => boolean) | null = null
  const guarded = (query: typeof db.query): typeof db.query => async (sql, params) => {
    asked.push(sql)
    if (isFailing?.(sql)) throw new Error('The database is away.')
    return query(sql, params)
  }
  const one = createOutbox({ db: { ...db, query: guarded(db.query), tx: (fn, limits) => db.tx(tx => fn({ ...tx, query: guarded(tx.query.bind(tx)) }), limits) }, clock, log })
  one.on('note.saved', async ({ key }) => {
    seen.push(key)
    if (key === 'slow') await slow.promise
  })
  const add = (key: string, accountId: string) => db.tx(tx => one.add(tx, 'note.saved', key, { accountId }))
  one.start()
  await add('slow', 'acct_slow')
  await answered()
  return { platform, one, clock, logs, seen, asked, slow, add, fails: (when: typeof isFailing) => void (isFailing = when) }
}

for (const [what, isIt] of [
  ['look', (sql: string) => sql.startsWith('select id')],
  ['claim', (sql: string) => sql.startsWith('select pg_advisory')],
  ['note that a message was sent', (sql: string) => sql.includes('set delivered_at = ')],
] as const) {
  test(`after a failed ${what}, messages of other accounts still go while a slow one is in hand`, async t => {
    const s = await failing(t)
    let left = 1
    s.fails(sql => isIt(sql) && left-- > 0)
    await s.add('first', 'acct_1')
    await answered()
    assert.ok(left <= 0)
    await s.add('second', 'acct_2')
    await answered()
    assert.deepEqual(s.seen, ['slow', 'first', 'second'])
    assert.equal(s.logs.filter(line => line['event'] === 'outbox.step_failed').length, 1)
    s.slow.resolve()
    await s.one.stop()
  })
}

test('while the database is away the server asks it once at each look, and what waits goes when it is back', async t => {
  const s = await failing(t)
  await s.add('first', 'acct_1')
  await answered()
  s.fails(() => true)
  await s.add('second', 'acct_2')
  await answered()
  const before = s.asked.length
  for (let look = 0; look < 8; look++) {
    s.clock.advance(15_000)
    t.mock.timers.tick(15_000)
    await answered()
  }
  const renewals = 6
  assert.ok(s.asked.length - before <= 8 + renewals, `${s.asked.length - before} calls`)
  assert.deepEqual(s.seen, ['slow', 'first'])
  s.fails(null)
  s.clock.advance(15_000)
  t.mock.timers.tick(15_000)
  await answered()
  assert.equal(s.seen.includes('second'), true)
  s.slow.resolve()
  await s.one.stop()
})

test('what was deleted or taken by another server after the look is not sent, however long the list', async t => {
  const { platform, one } = await twoServers(t)
  const seen: string[] = []
  one.on('note.saved', async ({ key }) => {
    if (seen.push(key) !== 1) return
    await platform.db.query("delete from platform_outbox where key = any($1)", [['old-10', 'old-500', 'old-999']])
    await platform.db.query('update platform_outbox set attempts = attempts + 1, next_attempt_at = $2 where key = any($1)', [['old-11', 'old-501', 'old-998'], new Date(platform.clock.now().getTime() + 60_000)])
  })
  await backlog(platform, 1000, 1000)
  assert.equal(await one.drain(), 994)
  assert.equal(new Set(seen).size, 994)
  for (const key of [10, 500, 999, 11, 501, 998]) assert.equal(seen.includes(`old-${key}`), false)
})

test('two servers that take messages of one account at the same moment do not handle both', async t => {
  const { platform, other, add } = await twoServers(t)
  const { db, clock, log } = platform
  const claimed = Promise.withResolvers<void>()
  const commit = Promise.withResolvers<void>()
  const late: typeof db.tx = fn => db.tx(async tx => {
    const done = await fn(tx)
    claimed.resolve()
    await commit.promise
    return done
  })
  const one = createOutbox({ db: { ...db, tx: late }, clock, log })
  const end = Promise.withResolvers<void>()
  const seen: string[] = []
  one.on('note.saved', async ({ key }) => {
    seen.push(key)
    await end.promise
  })
  other.on('note.other', async ({ key }) => void seen.push(key))
  await add('a')
  await add('b', 'acct_1', 'note.other')
  const first = one.drain()
  await within('the first claim', claimed.promise)
  const second = other.drain()
  await answered()
  commit.resolve()
  assert.equal(await second, 0)
  assert.deepEqual(seen, ['a'])
  end.resolve()
  await first
  assert.equal(await other.drain(), 1)
})

test('a failed message does not hold back the later ones of its account', async t => {
  const { one, clock, add } = await twoServers(t)
  const seen: string[] = []
  one.on('note.saved', async ({ key, attempt }) => {
    seen.push(key)
    if (key === 'a' && attempt === 1) throw new Error('telegram is down')
  })
  await add('a')
  await add('b')
  assert.equal(await one.drain(), 1)
  clock.advance(2000)
  assert.equal(await one.drain(), 1)
  assert.deepEqual(seen, ['a', 'b', 'a'])
})

test('what an older server had in hand or had failed goes once after its time, whichever account it belongs to', async t => {
  const { platform, clock, one, add } = await twoServers(t)
  const seen: string[] = []
  one.on('note.saved', async ({ key }) => void seen.push(key))
  for (const key of ['claimed', 'failed', 'claimed-again', 'waiting']) await add(key, key === 'waiting' ? 'acct_2' : 'acct_1')
  const set = (key: string, attempts: number, seconds: number, error: string | null) => platform.db.query('update platform_outbox set attempts = $2, next_attempt_at = $3, last_error = $4 where key = $1', [key, attempts, new Date(clock.now().getTime() + seconds * 1000), error])
  await set('claimed', 1, 60, null)
  await set('failed', 1, 2, 'telegram is down')
  await set('claimed-again', 2, 60, 'telegram is down')
  await one.drain()
  assert.deepEqual(seen, ['waiting'])
  clock.advance(60_001)
  await one.drain()
  await one.drain()
  assert.deepEqual(seen, ['waiting', 'claimed', 'failed', 'claimed-again'])
})

test('a message that never ends takes one of the four places; four of them leave this server none, and each is logged', async t => {
  const { one, other, add, pass, logs } = await twoServers(t)
  const seen: string[] = []
  const end = Promise.withResolvers<void>()
  for (const server of [one, other]) server.on('note.saved', async ({ key }) => {
    seen.push(key)
    if (key.startsWith('hangs')) await end.promise
  })
  await add('hangs-1', 'acct_1')
  const running = one.drain()
  await answered()
  await add('quick', 'acct_a')
  void one.drain()
  await answered()
  assert.deepEqual(seen, ['hangs-1', 'quick'])
  for (const n of [2, 3, 4]) await add(`hangs-${n}`, `acct_${n}`)
  await add('waits', 'acct_b')
  await add('same-account', 'acct_1')
  void one.drain()
  await answered()
  assert.deepEqual(seen.slice(2), ['hangs-2', 'hangs-3', 'hangs-4'])
  await pass(320)
  assert.equal(logs.filter(line => line['event'] === 'outbox.long_in_hand').length, 4)
  assert.equal(await other.drain(), 1)
  assert.deepEqual(seen.slice(5), ['waits'])
  end.resolve()
  assert.equal(await running, 6)
  assert.equal(seen.at(-1), 'same-account')
})

test('a drain asked for before any topic has a handler ends', async t => {
  const { one } = await twoServers(t)
  const first = one.drain()
  void one.drain()
  assert.equal(await first, 0)
})

test('what this server leaves in hand is due for an older one after its time, by the columns that one reads', async t => {
  const { platform, one, clock, add } = await twoServers(t)
  const end = Promise.withResolvers<void>()
  one.on('note.saved', () => end.promise)
  await add('a')
  const running = one.drain()
  await answered()
  const { rows } = await platform.db.query<{ attempts: number; nextAttemptAt: Date; deliveredAt: Date | null }>('select attempts, next_attempt_at as "nextAttemptAt", delivered_at as "deliveredAt" from platform_outbox')
  assert.deepEqual(rows, [{ attempts: 1, nextAttemptAt: new Date(clock.now().getTime() + 60_000), deliveredAt: null }])
  end.resolve()
  await running
})

test('a message that comes in while the one before it ends goes right after it', async t => {
  const { platform, add } = await twoServers(t)
  const { db, clock, log } = platform
  let held: Promise<void> | null = null
  const late: typeof db.query = async (sql, params) => {
    const found = await db.query(sql, params)
    if (sql.startsWith('select')) await held
    return found as never
  }
  const one = createOutbox({ db: { ...db, query: late }, clock, log })
  const seen: string[] = []
  const end = Promise.withResolvers<void>()
  const go = Promise.withResolvers<void>()
  one.on('note.saved', async ({ key }) => {
    seen.push(key)
    if (key === 'a') await end.promise
  })
  await add('a')
  const running = one.drain()
  await answered()
  held = go.promise
  await add('b')
  void one.drain()
  await answered()
  end.resolve()
  await answered()
  held = null
  go.resolve()
  assert.equal(await running, 2)
  assert.deepEqual(seen, ['a', 'b'])
})

test('a message that comes in while a round clears old ones goes right after it, not at the next look', async t => {
  const { platform } = await twoServers(t)
  const { db, clock, log } = platform
  const clearing = Promise.withResolvers<void>()
  const go = Promise.withResolvers<void>()
  const late: typeof db.query = async (sql, params) => {
    if (sql.startsWith('delete from platform_outbox')) {
      clearing.resolve()
      await go.promise
    }
    return db.query(sql, params)
  }
  const one = createOutbox({ db: { ...db, query: late }, clock, log })
  const seen: string[] = []
  one.on('note.saved', async ({ key }) => void seen.push(key))
  one.start()
  await within('the clearing', clearing.promise)
  await db.tx(tx => one.add(tx, 'note.saved', 'a', { accountId: 'acct_1' }))
  await answered()
  go.resolve()
  await answered()
  await one.stop()
  assert.deepEqual(seen, ['a'])
})

test('a message that is due again goes before newer ones of its account', async t => {
  const { one, add, pass } = await twoServers(t)
  const seen: string[] = []
  const end = Promise.withResolvers<void>()
  one.on('note.saved', async ({ key, attempt }) => {
    seen.push(key)
    if (key === 'a' && attempt === 1) throw new Error('telegram is down')
    if (key === 'b') await end.promise
  })
  for (const key of ['a', 'b', 'c']) await add(key)
  const running = one.drain()
  await answered()
  await pass(40)
  end.resolve()
  assert.equal(await running, 3)
  assert.deepEqual(seen, ['a', 'b', 'a', 'c'])
})

test('messages of one account that fall due together are handled in id order, even after an earlier try left the table in another order', async t => {
  const { platform, seen } = await setup(t)
  const count = 150
  platform.outbox.on('note.saved', async message => void seen.push(message))
  const now = platform.clock.now()
  for (let id = 1; id <= count; id++) {
    await platform.db.query('insert into platform_outbox (id, topic, key, payload, created_at, next_attempt_at) values ($1, $2, $3, $4, $5, $5)', [id, 'note.saved', `k${id}`, JSON.stringify({ accountId: 'a' }), now])
  }
  for (let id = count; id >= 1; id--) await platform.db.query('update platform_outbox set attempts = attempts + 1 where id = $1', [id])
  await platform.db.query('analyze platform_outbox')
  assert.equal(await platform.outbox.drain(), count)
  assert.deepEqual(
    seen.map(message => message.key),
    Array.from({ length: count }, (_, i) => `k${i + 1}`),
  )
})

test('a message this server saw waiting is left alone once another server has taken it, also when it failed there', async t => {
  const { one, other, clock, add } = await twoServers(t)
  const seen: string[] = []
  const end = Promise.withResolvers<void>()
  one.on('note.saved', async ({ key }) => {
    seen.push(`one ${key}`)
    if (key !== 'e') await end.promise
  })
  other.on('note.saved', async ({ key }) => {
    seen.push(`other ${key}`)
    throw new Error('telegram is down')
  })
  for (const key of ['a', 'b', 'c', 'd', 'e']) await add(key, `acct_${key}`)
  const running = one.drain()
  await answered()
  assert.equal(await other.drain(), 0)
  end.resolve()
  assert.equal(await running, 4)
  assert.deepEqual(seen, ['one a', 'one b', 'one c', 'one d', 'other e'])
  clock.advance(2001)
  assert.equal(await one.drain(), 1)
  assert.equal(seen.at(-1), 'one e')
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

for (const [how, end] of [['is done with it', null], ['fails with it', new Error('down')], ['is told to wait', wait()], ['finds it not due yet', notDue(90_000)]] as const) {
  test(`a server that lost a message changes nothing about it when it ${how}, also after another server put it off`, async t => {
    const { platform, clock, one, other, add } = await twoServers(t)
    const held = Promise.withResolvers<void>()
    one.on('note.saved', async () => {
      await held.promise
      if (end) throw end
    })
    other.on('note.saved', async () => {
      throw notDue(30_000)
    })
    const row = async () => (await platform.db.query('select * from platform_outbox')).rows
    await add('a')
    const lost = one.drain()
    await answered()
    clock.advance(60_001)
    await other.drain()
    const left = await row()
    clock.advance(20_000)
    t.mock.timers.tick(20_000)
    await answered()
    const renewed = await row()
    held.resolve()
    const sent = await lost
    assert.deepEqual(renewed, left, 'its renewal')
    assert.deepEqual(await row(), left, 'its end')
    assert.equal(sent, 0)
  })
}

test('a message whose time could not be renewed is still sent and marked, and the log names it by its row', async t => {
  const { platform, logs, clock, add, pass, row } = await twoServers(t)
  const { db, log } = platform
  const broken: typeof db.query = async (sql, params) => {
    if (/set next_attempt_at = \$\d where/.test(sql)) throw new Error('the connection failed')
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

async function needing(t: test.TestContext, limits: Partial<Record<Need, number>> = {}) {
  const { platform, logs, pass } = await twoServers(t)
  const { db, clock, log } = platform
  let looks = 0
  const query: typeof db.query = (sql, params) => {
    if (sql.includes('row_number()')) looks++
    return db.query(sql, params)
  }
  const one = createOutbox({ db: { ...db, query }, clock, log })
  const seen: string[] = []
  const open = new Map<string, () => void>()
  let most = 0
  for (const [need, places] of Object.entries(limits)) one.atMost(need as Need, places)
  const work = async ({ key }: { key: string }) => {
    seen.push(key)
    most = Math.max(most, open.size + 1)
    await new Promise<void>(resolve => void open.set(key, resolve))
  }
  one.on<{ converts?: boolean }>('report', work, ({ converts }) => (converts === false ? [] : ['converter']))
  one.on<{ markdown?: boolean }>('chat', work, ({ markdown }) => (markdown === false ? [] : ['chat']))
  one.on('line', work, () => ['converter', 'line'])
  one.on('note', async ({ key }) => void seen.push(key))
  const add = (topic: 'report' | 'chat' | 'line' | 'note', key: string, account = key, more: object = {}) => db.tx(tx => one.add(tx, topic, key, { accountId: `acct_${account}`, ...more }))
  let running: Promise<number> | undefined
  const go = async () => {
    const drained = one.drain()
    running ??= drained
    await answered()
    return seen.splice(0)
  }
  const end = async (...keys: string[]) => {
    for (const key of keys) {
      const finish = open.get(key)
      assert.ok(finish, `${key} is in hand`)
      open.delete(key)
      finish()
    }
    await answered()
    return seen.splice(0)
  }
  const endAll = async () => {
    for (let n = 0; n < 200 && open.size; n++) for (const key of open.keys()) await end(key)
    return running
  }
  t.after(endAll)
  return { platform, logs, go, end, endAll, add, pass, looks: () => looks, inHand: () => [...open.keys()], most: () => most }
}

for (const [atOnce, held] of [[2, 2], [9, 3]] as const) {
  test(`reports with a limit of ${atOnce} take at most ${held} of the four places, and what needs nothing goes past them`, async t => {
    const s = await needing(t, { converter: atOnce })
    for (let n = 0; n < 10; n++) await s.add('report', `report-${n}`)
    await s.add('note', 'note')
    await s.add('report', 'plain', 'plain', { converts: false })
    const first = await s.go()
    await s.end('plain')
    await s.add('note', 'later')
    const second = await s.go()
    const sent = await s.endAll()
    assert.deepEqual(first, [...Array.from({ length: held }, (_, n) => `report-${n}`), 'note', 'plain'])
    assert.deepEqual(second, ['later'])
    assert.equal(sent, 13)
    assert.equal(s.most(), held + 1)
  })
}

test('with two reports at work, formatted chat answers of three others go one after another, and what needs nothing goes at once', async t => {
  const s = await needing(t, { converter: 2 })
  for (const key of ['report-1', 'report-2', 'report-3']) await s.add('report', key)
  for (const key of ['chat-1', 'chat-2', 'chat-3']) await s.add('chat', key)
  assert.deepEqual(await s.go(), ['report-1', 'report-2', 'chat-1'])
  await s.add('note', 'note-1')
  assert.deepEqual(await s.go(), ['note-1'])
  assert.deepEqual(await s.end('chat-1'), ['chat-2'])
  await s.add('note', 'note-2')
  assert.deepEqual(await s.go(), ['note-2'])
  assert.deepEqual(await s.end('chat-2'), ['chat-3'])
  assert.deepEqual(await s.end('report-1'), ['report-3'])
  assert.equal(await s.endAll(), 8)
})

test('with no report at work, three formatted chat answers go side by side, and the fourth place stays for what needs nothing', async t => {
  const s = await needing(t, { converter: 2 })
  for (const key of ['chat-1', 'chat-2', 'chat-3', 'chat-4']) await s.add('chat', key)
  await s.add('chat', 'plain', 'plain', { markdown: false })
  assert.deepEqual(await s.go(), ['chat-1', 'chat-2', 'chat-3', 'plain'])
  assert.deepEqual(await s.end('plain'), [])
  assert.deepEqual(await s.end('chat-2'), ['chat-4'])
  assert.equal(await s.endAll(), 5)
})

test('one long line is at work at a time and counts with the reports, so a report still starts at once', async t => {
  const s = await needing(t, { converter: 2, line: 1 })
  await s.add('line', 'line-1')
  await s.add('line', 'line-2')
  assert.deepEqual(await s.go(), ['line-1'])
  await s.add('report', 'report-1')
  await s.add('report', 'report-2')
  await s.add('chat', 'chat')
  assert.deepEqual(await s.go(), ['report-1', 'chat'])
  assert.deepEqual(await s.end('line-1'), ['line-2'])
  assert.deepEqual(await s.end('report-1'), ['report-2'])
  assert.equal(await s.endAll(), 5)
})

test('accounts whose reports wait keep their place in the round, also those that chat meanwhile', async t => {
  const s = await needing(t, { converter: 1 })
  for (const n of [1, 2]) for (const account of ['a', 'b', 'c']) await s.add('report', `${account}${n}`, account)
  assert.deepEqual(await s.go(), ['a1'])
  const order = ['a1', 'b1', 'c1', 'a2', 'b2', 'c2']
  for (const [n, key] of order.entries()) {
    const others = ['b', 'c', 'x'].filter(account => account !== key[0])
    for (const account of others) await s.add('note', `note-${account}-${n}`, account)
    assert.deepEqual((await s.go()).toSorted(), others.map(account => `note-${account}-${n}`).toSorted())
    assert.deepEqual(await s.end(key), order.slice(n + 1, n + 2))
  }
  assert.equal(await s.endAll(), 20)
})

test('an account with reports and other messages takes no more turns than one with other messages only', async t => {
  const s = await needing(t)
  for (const n of [1, 2, 3]) await s.add('chat', `busy-${n}`, `busy-${n}`, { markdown: false })
  await s.go()
  for (const n of [1, 2, 3, 4]) {
    if (n % 2) await s.add('report', `both-${n}`, 'both')
    else await s.add('chat', `both-${n}`, 'both', { markdown: false })
    await s.add('chat', `plain-${n}`, 'plain', { markdown: false })
  }
  const order = [...(await s.go())]
  for (let n = 0; n < 7; n++) order.push(...(await s.end(order.at(-1) ?? '')))
  assert.deepEqual(order, ['both-1', 'plain-1', 'both-2', 'plain-2', 'both-3', 'plain-3', 'both-4', 'plain-4'])
  assert.equal(await s.endAll(), 11)
})

test('a message that waits for a place holds back later ones of its account and topic, and no others', async t => {
  const s = await needing(t)
  for (const key of ['report-1', 'report-2', 'report-3']) await s.add('report', key)
  await s.go()
  await s.add('chat', 'formatted', 'asks')
  await s.add('chat', 'stopped', 'asks', { markdown: false })
  await s.add('note', 'note-1', 'asks')
  await s.add('note', 'note-2', 'asks')
  await s.add('chat', 'elsewhere', 'other', { markdown: false })
  assert.deepEqual(await s.go(), ['elsewhere'])
  assert.deepEqual(await s.end('elsewhere'), ['note-1', 'note-2'])
  assert.deepEqual(await s.end('report-1'), ['formatted'])
  assert.deepEqual(await s.end('formatted'), ['stopped'])
  assert.equal(await s.endAll(), 8)
})

test('waiting for a place is no try: it raises no count, holds no lease, writes no line, and does not search again and again', async t => {
  const s = await needing(t, { converter: 1 })
  await s.add('report', 'at-work')
  for (let n = 0; n < 5; n++) await s.add('report', `waits-${n}`)
  await s.go()
  const rows = async () => (await s.platform.db.query("select key, attempts, waits, claims, next_attempt_at as due, last_error from platform_outbox where key like 'waits-%' order by id")).rows
  const before = await rows()
  const searched = s.looks()
  await new Promise(resolve => setTimeout(resolve, 1000))
  assert.equal(s.looks(), searched)
  await s.pass(40)
  assert.deepEqual(await rows(), before)
  assert.ok(before.every(row => row['attempts'] === 0 && row['waits'] === 0 && row['claims'] === 0))
  assert.deepEqual(s.logs.filter(line => String(line['event']).startsWith('outbox.')), [])
  assert.equal(await s.endAll(), 6)
  assert.ok(s.looks() <= searched + 8, `${s.looks() - searched} more searches for five messages`)
})

const until = async (isSo: () => boolean) => {
  for (let n = 0; !isSo(); n++) {
    assert.ok(n < 500)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

const holdingAccounts = <T>(platform: TestPlatform, accounts: readonly string[], act: () => Promise<T>) => platform.db.tx(async tx => {
  for (const account of accounts) await tx.query("select pg_advisory_xact_lock(hashtextextended('outbox:' || $1, 0))", [account])
  return act()
})

test('an account whose claim fails is passed by, the others go at once, and it goes when it can be claimed', async t => {
  const { platform, seen } = await setup(t)
  const { db, outbox, logs } = platform
  outbox.on('note.saved', async message => void seen.push(message))
  for (const n of [1, 2, 3]) await db.tx(tx => outbox.add(tx, 'note.saved', `n${n}`, { accountId: `acct_${n}` }))
  assert.equal(await holdingAccounts(platform, ['acct_1'], () => outbox.drain()), 2)
  assert.deepEqual(seen.map(message => message.key), ['n2', 'n3'])
  assert.deepEqual(logs.filter(line => String(line['event']).startsWith('outbox.')).map(line => [line['event'], line['topic']]), [['outbox.step_failed', 'note.saved']])
  assert.equal(await outbox.drain(), 1)
  assert.deepEqual(seen.at(-1), { topic: 'note.saved', key: 'n1', payload: { accountId: 'acct_1' }, attempt: 1, waits: 0 })
})

test('an account that something else holds is asked for once in a while, not each time another message comes', async t => {
  const s = await failing(t)
  const claims = () => s.asked.filter(sql => sql.startsWith('select pg_advisory')).length
  const failed = () => s.logs.filter(line => line['event'] === 'outbox.step_failed').length
  await holdingAccounts(s.platform, ['acct_1'], async () => {
    await s.add('held', 'acct_1')
    await until(() => failed() === 1)
    for (const n of [2, 3, 4]) {
      await s.add(`n${n}`, `acct_${n}`)
      await until(() => s.seen.includes(`n${n}`))
    }
  })
  assert.deepEqual([s.seen, claims(), failed()], [['slow', 'n2', 'n3', 'n4'], 5, 1])
  s.clock.advance(15_001)
  await s.add('n5', 'acct_5')
  await until(() => s.seen.includes('held'))
  s.slow.resolve()
  await s.one.stop()
})

test('several accounts that something else holds are passed by, and the others still go', async t => {
  const { platform, seen } = await setup(t)
  const { db, outbox } = platform
  outbox.on('note.saved', async message => void seen.push(message))
  for (const n of [1, 2, 3, 4]) await db.tx(tx => outbox.add(tx, 'note.saved', `n${n}`, { accountId: `acct_${n}` }))
  assert.equal(await holdingAccounts(platform, ['acct_1', 'acct_2'], () => outbox.drain()), 2)
  assert.deepEqual(seen.map(message => message.key), ['n3', 'n4'])
  assert.equal(await outbox.drain(), 2)
})

test('two claims in a row that fail end the look, so a database that is away is asked no more than twice', async t => {
  const { platform, seen } = await setup(t)
  const { db, clock, log } = platform
  let claims = 0
  const broken: typeof db.tx = async () => {
    claims++
    throw new Error('the connection failed')
  }
  const outbox = createOutbox({ db: { ...db, tx: broken }, clock, log })
  outbox.on('note.saved', async message => void seen.push(message))
  for (const n of [1, 2, 3, 4]) await db.tx(tx => platform.outbox.add(tx, 'note.saved', `n${n}`, { accountId: `acct_${n}` }))
  await assert.rejects(outbox.drain(), /the connection failed/)
  assert.equal(claims, 2)
  assert.deepEqual(seen, [])
})

test('a message whose handler met a database that took too long waits and keeps all its tries', async t => {
  const { platform, seen } = await setup(t)
  const { db, outbox } = platform
  const quick = createDb(platform.config.databaseUrl, platform.log, { queryMs: 50 })
  t.after(() => quick.close())
  outbox.on('note.saved', async message => {
    seen.push(message)
    if (seen.length < 8) await quick.query('select pg_sleep(20)')
  })
  await db.tx(tx => outbox.add(tx, 'note.saved', 'n1', { accountId: 'acct_1' }))
  for (let n = 0; n < 8; n++) {
    await outbox.drain()
    platform.clock.advance(60_001)
  }
  assert.deepEqual(seen.map(({ attempt, waits }) => [attempt, waits]), [0, 1, 2, 3, 4, 5, 6, 7].map(waits => [1, waits]))
})
