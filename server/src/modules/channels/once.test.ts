import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { MailError, Secret, startModules, type AccountId, type MailMessage } from '../../platform/index.ts'
import { countAccount, eraseAccount, outboxMessages, testPlatform } from '../../platform/testing/index.ts'
import { MAX_CLAIM_ATTEMPTS } from './queue.ts'
import { TELL_TOPIC } from './tell.ts'
import { sendOnce } from './telegram/once.ts'
import { SAY_TOPIC } from './telegram/say.ts'
import { an, history, onTelegram, settleAll, texts } from './testing/chatting.ts'
import { afterRestart, killed } from './testing/stopping.ts'
import { BOT_TOKEN, fixture, linkBot, MODULES, OTHER_TOKEN, postUpdate, privateMessage, sendEmail, setup, signIn, TOKEN_KEY, type Setup } from './testing/support.ts'

const stuck = (s: Setup) => s.platform.db.query("update channels_inbound set attempts = $1 where status = 'accepted'", [MAX_CLAIM_ATTEMPTS])

const TOPICS = {
  [SAY_TOPIC]: {
    starts: 'Linked.',
    async queue(s: Setup, accountId: AccountId, token = BOT_TOKEN, user = an) {
      await linkBot(s, accountId, user, token)
    },
  },
  [TELL_TOPIC]: {
    starts: 'I could not read your message',
    async queue(s: Setup, accountId: AccountId, token = BOT_TOKEN, user = an) {
      await linkBot(s, accountId, user, token)
      await s.platform.outbox.drain()
      await postUpdate(s, privateMessage(user, { text: 'Look at the lease' }), token)
      await stuck(s)
      while (await s.handle.processNext()) {}
    },
  },
}

const topics = Object.entries(TOPICS)

async function queued(t: TestContext, topic: (typeof topics)[number][1]) {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await s.platform.outbox.drain()
  await topic.queue(s, accountId)
  s.telegramCalls.length = 0
  const entry = async () => (await history(s, headers)).find(one => one.author === 'legan' && one.text?.startsWith(topic.starts))
  const rows = async () => (await s.platform.db.query<{ status: string; deleted: boolean }>('select status, text_deleted_at is not null as deleted from channels_sends where account_id = $1', [accountId])).rows
  const waiting = async () => (await outboxMessages(s.platform)).filter(one => !one.delivered).map(one => one.topic)
  const later = async () => {
    s.platform.clock.advance(120_000)
    await s.platform.outbox.drain()
  }
  const remove = async (path: string) => (await s.app.request(`/api/bot/entries${path}`, { method: 'DELETE', headers })).status
  return { s, accountId, headers, entry, rows, waiting, later, remove }
}

const answers = (status: number, more: object = {}) => ({ status, body: { ok: false, error_code: status, description: 'No', ...more } })
const BUSY = answers(429, { parameters: { retry_after: 60 } })

for (const [name, topic] of topics) {
  for (const [moment, sentAtKill, heldBack] of [['before', 0, null], ['during', 1, 'lost_contact'], ['after', 1, null]] as const) {
    test(`${name}: a message goes out once when the server is stopped ${moment} the send`, async t => {
      const c = await queued(t, topic)
      await killed(t, c.s, moment)
      assert.equal(texts(c.s).length, sentAtKill)
      assert.ok((await c.waiting()).includes(name), 'the message is still queued')
      await afterRestart(t, c.s)
      await afterRestart(t, c.s)
      assert.equal(texts(c.s).length, 1)
      assert.ok(texts(c.s)[0]?.startsWith(topic.starts))
      assert.equal((await c.waiting()).includes(name), false)
      const entry = await c.entry()
      assert.ok(entry)
      assert.equal(entry.heldBack, heldBack)
    })
  }

  test(`${name}: a message without a certain answer is not sent again, and the conversation says so`, async t => {
    const c = await queued(t, topic)
    c.s.telegramAnswer.next = () => answers(500)
    await c.s.platform.outbox.drain()
    await c.later()
    await c.later()
    assert.equal(texts(c.s).length, 1)
    assert.equal((await c.entry())?.heldBack, 'lost_contact')
  })

  test(`${name}: a message Telegram asked to send later is sent again until it arrives, and not after that`, async t => {
    const c = await queued(t, topic)
    for (const tries of [1, 2]) {
      c.s.telegramAnswer.next = () => BUSY
      await c.later()
      assert.equal(texts(c.s).length, tries)
    }
    await c.later()
    await c.later()
    assert.equal(texts(c.s).length, 3)
    assert.equal((await c.entry())?.heldBack, null)
    assert.deepEqual((await c.rows()).map(row => row.status), name === TELL_TOPIC ? ['sent', 'sent'] : ['sent'])
  })

  test(`${name}: a try after a refusal that gets no certain answer is the last one`, async t => {
    const c = await queued(t, topic)
    c.s.telegramAnswer.next = () => BUSY
    await c.s.platform.outbox.drain()
    c.s.telegramAnswer.next = () => answers(500)
    await c.later()
    await c.later()
    assert.equal(texts(c.s).length, 2)
    assert.equal((await c.entry())?.heldBack, 'lost_contact')
  })

  test(`${name}: a second server that takes the message during a later try does not send it too`, async t => {
    const c = await queued(t, topic)
    c.s.telegramAnswer.next = () => BUSY
    await c.s.platform.outbox.drain()
    c.s.telegramAnswer.next = async () => {
      c.s.telegramAnswer.next = null
      await afterRestart(t, c.s)
      return null
    }
    await c.later()
    assert.equal(texts(c.s).length, 2)
  })

  test(`${name}: a message Telegram refuses is not tried again, and the conversation says it was not sent`, async t => {
    const c = await queued(t, topic)
    c.s.telegramAnswer.next = () => answers(403)
    await c.s.platform.outbox.drain()
    await c.later()
    await c.later()
    assert.equal(texts(c.s).length, 1)
    assert.equal((await c.entry())?.heldBack, 'refused')
  })

  test(`${name}: a message that arrives after a second server gave it up is not called lost`, async t => {
    const c = await queued(t, topic)
    let meanwhile: string | null | undefined
    c.s.telegramAnswer.next = async () => {
      c.s.telegramAnswer.next = null
      await afterRestart(t, c.s)
      meanwhile = (await c.entry())?.heldBack
      return null
    }
    await c.s.platform.outbox.drain()
    assert.equal(meanwhile, 'lost_contact', 'the second server gave it up while the first was still sending')
    assert.equal(texts(c.s).length, 1)
    assert.equal((await c.entry())?.heldBack, null)
  })

  test(`${name}: a second server that gives a message up after it arrived does not call it lost`, async t => {
    const c = await queued(t, topic)
    await c.s.platform.outbox.drain()
    const { rows } = await c.s.platform.db.query<{ key: string }>('select key from channels_sends where account_id = $1 and starts_with(key, $2)', [c.accountId, name === SAY_TOPIC ? 'channels:say:' : 'channels:tell:'])
    const key = rows[0]?.key
    assert.ok(key)
    const kit = { intent: async <P>(_said: string, _part: string, _thread: unknown, payload: P) => ({ status: 'sending' as const, payload }), refused: async () => {} }
    await sendOnce({ platform: c.s.platform, kit, conversation: c.s.conversation }, { accountId: c.accountId, key, botId: 1, chatId: an.id }, async () => assert.fail('it was sent again'))
    assert.equal((await c.entry())?.heldBack, null)
  })

  test(`${name}: a message waiting for its next try reaches nobody who linked the bot in between`, async t => {
    const c = await queued(t, topic)
    c.s.telegramAnswer.next = () => BUSY
    await c.s.platform.outbox.drain()
    assert.equal(await c.s.handle.disconnectTelegram(c.accountId), true)
    const mine = await history(c.s, c.headers)
    const other = await signIn(c.s, 'binh@khachhang.vn')
    c.s.telegramCalls.length = 0
    c.s.platform.clock.advance(1000)
    await linkBot(c.s, other.accountId, { id: 7000000002, username: 'binh_vn' })
    await c.later()
    const sent = c.s.telegramCalls.filter(call => call.method === 'sendMessage')
    assert.deepEqual(sent.map(call => [call.body['chat_id'], String(call.body['text']).startsWith('Linked.')]), [[7000000002, true]])
    assert.deepEqual((await history(c.s, other.headers)).map(entry => entry.text?.startsWith('Linked.')), [true])
    assert.deepEqual(await history(c.s, c.headers), mine)
  })

  test(`${name}: a message deleted while it waits for its next try is not sent and does not come back`, async t => {
    const c = await queued(t, topic)
    c.s.telegramAnswer.next = () => BUSY
    await c.s.platform.outbox.drain()
    assert.equal(await c.remove(`/${(await c.entry())?.id}`), 200)
    await c.later()
    assert.equal(texts(c.s).length, 1)
    assert.equal(await c.entry(), undefined)
  })

  for (const [what, path] of [['the message', null], ['everything', '']] as const) {
    test(`${name}: deleting ${what} takes what was kept about the send`, async t => {
      const c = await queued(t, topic)
      await settleAll(c.s)
      const about = async () => (await c.s.platform.db.query<{ deleted: boolean }>('select text_deleted_at is not null as deleted from channels_sends where account_id = $1 and starts_with(key, $2)', [c.accountId, name === SAY_TOPIC ? 'channels:say:' : 'channels:tell:'])).rows
      assert.deepEqual(await about(), [{ deleted: false }], 'the send is there')
      assert.ok((await c.remove(path ?? `/${(await c.entry())?.id}`)) < 300)
      assert.deepEqual(await about(), [{ deleted: true }])
      assert.equal(await c.entry(), undefined)
    })
  }

  test(`${name}: erasing the account takes what was kept about the send, and another account's stays`, async t => {
    const c = await queued(t, topic)
    const other = await signIn(c.s, 'binh@khachhang.vn')
    await topic.queue(c.s, other.accountId, OTHER_TOKEN, { id: 7000000002, username: 'binh_vn' })
    await settleAll(c.s)
    const sends = async (accountId: AccountId) => (await c.s.platform.db.query('select 1 from channels_sends where account_id = $1', [accountId])).rowCount
    const [mine, others] = [await sends(c.accountId), await sends(other.accountId)]
    assert.ok(mine > 0 && others > 0, 'both sends are there')
    const platform = await testPlatform({ database: c.s.platform.database, start: c.s.platform.clock.now(), channels: { ...c.s.platform.config.channels, tokenKey: new Secret(new Uint8Array(TOKEN_KEY)) } })
    t.after(() => platform.close())
    const handles = startModules(MODULES, platform)
    const own = { db: platform.db, log: platform.log, files: c.s.platform.files }
    assert.equal((await countAccount(own, handles, c.accountId)).rows['channels_sends'], mine)
    await eraseAccount(own, handles, c.accountId, { settleMs: 0, stopMs: 0 })
    assert.deepEqual([await sends(c.accountId), await sends(other.accountId)], [0, others])
  })
}

test('nothing is kept about a chat that is not linked, and its answer is tried again as before', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await onTelegram(s, accountId)
  s.telegramCalls.length = 0
  const kept = async () => [(await s.platform.db.query('select key from channels_sends')).rows, await history(s, headers)]
  const before = await kept()
  await postUpdate(s, privateMessage({ id: 7000000009, username: 'la' }, { text: 'Hello?' }))
  s.telegramAnswer.next = () => answers(500)
  await s.platform.outbox.drain()
  s.platform.clock.advance(120_000)
  await s.platform.outbox.drain()
  assert.deepEqual(texts(s).map(text => text.startsWith('This bot is private.')), [true, true])
  assert.deepEqual(await kept(), before)
})

test('channels.tell by mail is tried again with the same words and key until it is accepted, and keeps no send', async t => {
  const s = await setup(t)
  await signIn(s, 'an@khachhang.vn')
  await s.platform.outbox.drain()
  const tries: Array<Pick<MailMessage, 'to' | 'subject' | 'text' | 'headers' | 'idempotencyKey'>> = []
  const faults: Error[] = [new MailError(null, 'no answer in 10000 ms'), new MailError(422, 'validation_error'), new MailError(500, 'internal_server_error')]
  s.platform.mail.send = async ({ to, subject, text, headers, idempotencyKey }) => {
    tries.push({ to, subject, text, ...(headers && { headers }), ...(idempotencyKey && { idempotencyKey }) })
    const fault = faults.shift()
    if (fault) throw fault
  }
  await sendEmail(s, fixture('1-new-request.eml'))
  await stuck(s)
  while (await s.handle.processNext()) {}
  for (let i = 0; i < 6; i++) {
    await s.platform.outbox.drain()
    s.platform.clock.advance(11 * 60_000)
  }
  assert.equal(tries.length, 4)
  for (const one of tries) assert.deepEqual(one, tries[0])
  assert.match(tries[0]?.text ?? '', /^I could not read your message about “/)
  assert.match(tries[0]?.idempotencyKey ?? '', /^channels:tell:inb_\w+:failed$/)
  assert.deepEqual((await s.platform.db.query('select 1 from channels_sends')).rowCount, 0)
})
