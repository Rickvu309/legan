import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from 'node:test'
import days from './days.json' with { type: 'json' }
import { migrate, type OutboxMessage } from './index.ts'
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
