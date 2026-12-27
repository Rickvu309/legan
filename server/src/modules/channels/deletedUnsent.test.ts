import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { AccountId, Queryable } from '../../platform/index.ts'
import { SETTLED_TOPIC } from './store.ts'
import { an, history, settleAll } from './testing/chatting.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const WRITES_ENTRY = /insert into \w+_entries \(id/

function stopAfterWriting(t: TestContext, { db }: Setup['platform']): () => boolean {
  const [query, tx] = [db.query.bind(db), db.tx.bind(db)]
  let isStopped = false
  const wrote = (sql: string, rowCount: number) => !isStopped && WRITES_ENTRY.test(sql) && rowCount > 0
  const stop = () => {
    isStopped = true
    throw new Error('The server stopped.')
  }
  t.mock.method(db, 'query', async (sql: string, params?: readonly unknown[]) => {
    const result = await query(sql, params)
    if (wrote(sql, result.rowCount)) stop()
    return result
  })
  t.mock.method(db, 'tx', async <T>(fn: Parameters<typeof tx<T>>[0]): Promise<T> => {
    let writes = false
    const done = await tx<T>(inside => fn({
      ...inside,
      async query(sql: string, params?: readonly unknown[]) {
        const result = await inside.query(sql, params)
        writes ||= wrote(sql, result.rowCount)
        return result
      },
    } as typeof inside & Queryable))
    if (writes) stop()
    return done
  })
  return () => isStopped
}

async function told(t: TestContext, by: 'email' | 'telegram') {
  const s = await setup(t)
  const { platform } = s
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  const computer = await runner(s, accountId)
  await computer.claim()
  if (by === 'email') await sendEmail(s, fixture('1-new-request.eml'))
  else await postUpdate(s, privateMessage(an, { text: 'Write the report' }, 6001))
  await settleAll(s)
  const [spec] = await computer.claim()
  assert.ok(spec)
  let mails = 0
  const send = platform.mail.send.bind(platform.mail)
  platform.mail.send = async message => {
    mails++
    return send(message)
  }
  const add = (topic: string, payload: { accountId: AccountId } & Record<string, unknown>) => platform.db.tx(tx => platform.outbox.add(tx, topic, 'one', payload))
  const says = {
    'the result of the work': () => computer.finish(spec, 'The report is ready.'),
    'a line about a message Legan could not read': async () => {
      const { rows } = await platform.db.query<{ id: string }>('select id from channels_inbound order by seq desc limit 1')
      await add('channels.tell', { accountId, inboundId: rows[0]?.id, what: 'failed' })
    },
    'a short answer in the chat': async () => {
      const { rows } = await platform.db.query<{ bot: string; chat: string }>('select bot_id as bot, chat_id as chat from channels_telegram_bots where account_id = $1', [accountId])
      await add('channels.telegram.say', { accountId, botId: Number(rows[0]?.bot), chatId: Number(rows[0]?.chat), what: 'armed' })
    },
  }
  const sent = () => s.telegramCalls.filter(call => call.method.startsWith('send')).length + mails
  const settle = async () => {
    platform.clock.advance(60_001)
    await settleAll(s)
  }
  const remove = async (path: string) => assert.ok((await s.app.request(`/api/bot/${path}`, { method: 'DELETE', headers })).ok)
  const undelivered = () => platform.outbox.waiting(['channels.tell', 'channels.telegram.say', SETTLED_TOPIC])
  const isAnyoneWaiting = async () => (await platform.db.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount > 0
  return { s, accountId, says, sent, settle, remove, undelivered, isAnyoneWaiting, entries: () => history(s, headers) }
}

const WAYS = [['the result of the work', 'telegram'], ['the result of the work', 'email'], ['a line about a message Legan could not read', 'telegram'], ['a line about a message Legan could not read', 'email'], ['a short answer in the chat', 'telegram']] as const

for (const [what, by] of WAYS) for (const deletes of ['nothing', 'the message', 'the whole conversation'] as const) test(`${what} by ${by}, with the server stopped before it goes out and ${deletes} deleted, is sent ${deletes === 'nothing' ? 'once' : 'to nobody'} after the restart`, async t => {
  const c = await told(t, by)
  const before = { sent: c.sent(), ids: new Set((await c.entries()).map(entry => entry.id)) }
  const isStopped = stopAfterWriting(t, c.s.platform)
  await c.says[what]()
  await c.s.platform.outbox.drain()
  assert.ok(isStopped())
  assert.equal(c.sent(), before.sent)
  const written = (await c.entries()).filter(entry => !before.ids.has(entry.id))
  assert.equal(written.length, 1)
  if (deletes === 'the message') await c.remove(`entries/${written[0]?.id}`)
  if (deletes === 'the whole conversation') await c.remove('entries')
  await c.settle()
  assert.equal(c.sent() - before.sent, deletes === 'nothing' ? 1 : 0)
  assert.equal((await c.entries()).filter(entry => !before.ids.has(entry.id)).length, deletes === 'nothing' ? 1 : 0)
  assert.deepEqual(await c.undelivered(), [])
  await c.settle()
  assert.equal(c.sent() - before.sent, deletes === 'nothing' ? 1 : 0)
})

test('a short answer in the chat that is deleted before it goes out is sent to nobody when another chat is linked before the restart', async t => {
  const c = await told(t, 'telegram')
  const known = new Set((await c.entries()).map(entry => entry.id))
  const isStopped = stopAfterWriting(t, c.s.platform)
  await c.says['a short answer in the chat']()
  await c.s.platform.outbox.drain()
  assert.ok(isStopped())
  const written = (await c.entries()).find(entry => !known.has(entry.id))
  assert.ok(written?.text)
  await c.remove(`entries/${written.id}`)
  assert.equal(await c.s.handle.disconnectTelegram(c.accountId), true)
  c.s.platform.clock.advance(1000)
  await linkBot(c.s, c.accountId, { id: 7000000002, username: 'binh_vn' })
  c.s.telegramCalls.length = 0
  await c.settle()
  await c.settle()
  assert.deepEqual(c.s.telegramCalls.filter(call => call.method === 'sendMessage').map(call => [call.body['chat_id'], String(call.body['text']).startsWith('Linked.')]), [[7000000002, true]])
  assert.equal((await c.entries()).some(entry => entry.text === written.text), false)
  assert.deepEqual(await c.undelivered(), [])
})

function pauseIn(t: TestContext, { db }: Setup['platform'], after: RegExp): { reached: Promise<void>; go: () => void } {
  const tx = db.tx.bind(db)
  const [reached, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let isPaused = false
  t.mock.method(db, 'tx', <T>(fn: Parameters<typeof tx<T>>[0]): Promise<T> => tx<T>(inside => fn({
    ...inside,
    async query(sql: string, params?: readonly unknown[]) {
      const result = await inside.query(sql, params)
      if (!isPaused && after.test(sql)) {
        isPaused = true
        reached.resolve()
        await go.promise
      }
      return result
    },
  } as typeof inside & Queryable)))
  return { reached: reached.promise, go: go.resolve }
}

for (const first of ['the deletion', 'the restart'] as const) test(`a line that is deleted while the server comes back, with ${first} first, stays deleted and goes out to nobody`, async t => {
  const c = await told(t, 'telegram')
  const before = { sent: c.sent(), ids: new Set((await c.entries()).map(entry => entry.id)) }
  const isStopped = stopAfterWriting(t, c.s.platform)
  await c.says['a line about a message Legan could not read']()
  await c.s.platform.outbox.drain()
  assert.ok(isStopped())
  const written = (await c.entries()).find(entry => !before.ids.has(entry.id))
  assert.ok(written)
  const both = { 'the deletion': () => c.remove(`entries/${written.id}`), 'the restart': c.settle }
  const held = pauseIn(t, c.s.platform, first === 'the deletion' ? /insert into channels_sends/ : WRITES_ENTRY)
  const one = both[first]()
  await held.reached
  const other = both[first === 'the deletion' ? 'the restart' : 'the deletion']()
  if (first === 'the deletion') while (!(await c.isAnyoneWaiting())) await delay(5)
  else await other
  held.go()
  await Promise.all([one, other])
  await c.settle()
  assert.equal(c.sent(), before.sent)
  assert.equal((await c.entries()).filter(entry => !before.ids.has(entry.id)).length, 0)
  assert.deepEqual(await c.undelivered(), [])
})
