import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createDb } from '../../platform/index.ts'
import { createBots } from './telegram/bots.ts'
import { account, BOT_TOKEN, linkBot, OTHER_TOKEN, postTo, privateMessage, setup, startCodeOf, type TelegramUser } from './testing/support.ts'

const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const DAY = 86_400_000
const MINUTE = 60_000
const UNREACHABLE = { status: 503, code: 'telegram_unreachable' }
const CASES = [
  { bot: 'the first bot', saved: true },
  { bot: 'the first bot', saved: false },
  { bot: 'the same bot again', saved: true },
  { bot: 'the same bot again', saved: false },
  { bot: 'another bot', saved: true },
  { bot: 'another bot', saved: false },
]

const NOT_CONNECTED = { status: 503, code: 'not_connected', message: 'Connecting the bot didn’t work. Try again in a minute.' }

async function scene(t: TestContext, bot: string, buttons = true) {
  const s = await setup(t, { buttons })
  const id = account()
  const token = bot === 'another bot' ? OTHER_TOKEN : BOT_TOKEN
  if (bot !== 'the first bot') {
    await linkBot(s, id, an)
    await s.platform.db.query('update channels_telegram_bots set look_at = null')
  }
  const { db } = s.platform
  const { tx } = db
  let message = 900
  const shown = async () => {
    const { telegram } = await s.handle.state(id)
    return 'bot' in telegram ? telegram.bot : null
  }
  return {
    s, id, token, shown,
    loseAnswer(saved: boolean, nextRead: 'works' | 'fails' = 'works') {
      db.tx = async (fn, limits) => {
        let writing = false
        const result = await tx(async inner => {
          const value = await fn({
            ...inner,
            query(sql, params) {
              writing ||= /insert into channels_telegram_bots/i.test(sql)
              return inner.query(sql, params)
            },
          })
          if (writing) {
            db.tx = nextRead === 'works' ? tx : async () => {
              db.tx = tx
              throw new Error('The database is away.')
            }
            if (!saved) throw new Error('The connection was lost.')
          }
          return value
        }, limits)
        if (writing) throw new Error('The answer was lost.')
        return result
      }
    },
    async shownToken() {
      const username = (await shown())?.username
      return username ? [BOT_TOKEN, OTHER_TOKEN].find(one => username.endsWith(one.split(':')[0]!)) ?? null : null
    },
    async status(of: string) {
      const hook = s.webhooks.get(of)
      if (!hook) return null
      const now = await shown()
      const text = now?.linked ? 'Write a memo' : `/start ${startCodeOf(now?.startUrl)}`
      return (await postTo(s, hook, privateMessage(an, { text }, ++message))).status
    },
    hidesTokens() {
      const text = JSON.stringify(s.platform.logs, (_, value: unknown) => (value instanceof Error ? `${value.message} ${value.stack}` : value))
      for (const one of [BOT_TOKEN, OTHER_TOKEN]) assert.equal(text.includes(one.split(':')[1]!), false, 'a log line holds a token')
    },
  }
}

for (const { bot, saved } of CASES) {
  test(`connecting ${bot} while the database's answer is lost, ${saved ? 'saved' : 'not saved'}: the bot that is shown gets its messages and no other address stays`, async t => {
    const { s, id, token, loseAnswer, shownToken, status, hidesTokens } = await scene(t, bot)
    const before = await shownToken()
    loseAnswer(saved)
    if (saved) assert.ok((await s.handle.connectTelegram(id, token)).username.endsWith(token.split(':')[0]!))
    else await assert.rejects(s.handle.connectTelegram(id, token), NOT_CONNECTED)

    const expected = saved ? token : before
    const look = async (when: string) => {
      assert.equal(await shownToken(), expected, when)
      assert.deepEqual([...s.webhooks.keys()], expected ? [expected] : [], when)
      if (expected) assert.equal(await status(expected), 200, when)
    }
    await look('right after')
    for (let day = 0; day < 3; day++) {
      s.platform.clock.advance(DAY)
      while (await s.renewNext());
    }
    await look('three days later')
    await s.handle.connectTelegram(id, token)
    assert.equal(await status(token), 200)
    assert.deepEqual([...s.webhooks.keys()], [token])
    hidesTokens()
  })
}

for (const { bot, saved } of CASES) {
  test(`connecting ${bot} while the database is also away for the second read, ${saved ? 'saved' : 'not saved'}: the answer is to try again, and that connects it`, async t => {
    const { s, id, token, loseAnswer, shownToken, status, hidesTokens } = await scene(t, bot)
    loseAnswer(saved, 'fails')
    await assert.rejects(s.handle.connectTelegram(id, token), NOT_CONNECTED)
    if (saved) assert.equal(await status(token), 200)
    await s.handle.connectTelegram(id, token)
    assert.equal(await shownToken(), token)
    assert.equal(await status(token), 200)
    hidesTokens()
  })
}

test('a bot that another account connected in the meantime keeps its address', async t => {
  const { s, id, token, loseAnswer } = await scene(t, 'the first bot')
  const { db } = s.platform
  loseAnswer(false)
  const losing = db.tx
  const other = account()
  const second = createDb(s.platform.config.databaseUrl, s.platform.log)
  t.after(() => second.close())
  db.tx = async (fn, limits) => {
    try {
      return await losing(fn, limits)
    } catch (error) {
      await createBots({ ...s.platform, db: second }).connect(other, token)
      throw error
    }
  }
  await assert.rejects(s.handle.connectTelegram(id, token), NOT_CONNECTED)
  const { telegram } = await s.handle.state(other)
  const start = 'bot' in telegram ? startCodeOf(telegram.bot?.startUrl) : ''
  assert.equal((await postTo(s, s.webhooks.get(token)!, privateMessage(an, { text: `/start ${start}` }))).status, 200)
})

test('connecting a bot waits while the same bot is renewed, also longer than an ordinary wait for a lock', async t => {
  const { s, id, token, status } = await scene(t, 'the same bot again')
  const { db, config, log } = s.platform
  const { tx } = db
  const ordinary = createDb(config.databaseUrl, log, { lockMs: 200 })
  t.after(() => ordinary.close())
  t.mock.method(db, 'query', ordinary.query)
  t.mock.method(db, 'tx', ordinary.tx)
  let connecting: Promise<unknown> | undefined
  await tx(async renewing => {
    await renewing.query('select 1 from channels_telegram_bots where account_id = $1 for update', [id])
    connecting = s.handle.connectTelegram(id, token)
    connecting.catch(() => {})
    await sleep(700)
  })
  await connecting
  assert.equal(await status(token), 200)
})

function lostAt(s: Awaited<ReturnType<typeof scene>>['s'], lost: 'the change' | 'the change and pointing back', isTaken = true): void {
  s.telegramAnswer.next = call => {
    if (call.method !== 'setWebhook') return null
    if (isTaken) s.webhooks.set(call.token, { path: new URL(String(call.body['url'])).pathname, secret: String(call.body['secret_token']) })
    if (lost !== 'the change') setImmediate(() => lostAt(s, 'the change', false))
    return { status: 502, body: null }
  }
}

for (const buttons of [true, false]) for (const lost of ['the change', 'the change and pointing back'] as const) {
  test(`the same bot connected again while Telegram's answer to ${lost} is lost${buttons ? '' : ', with the buttons off'}: its messages arrive a minute later at the latest`, async t => {
    const { s, id, token, status, hidesTokens } = await scene(t, 'the same bot again', buttons)
    lostAt(s, lost)
    await assert.rejects(s.handle.connectTelegram(id, token), UNREACHABLE)
    assert.equal(await status(token), lost === 'the change' ? 200 : 404)
    s.platform.clock.advance(MINUTE)
    s.telegramCalls.length = 0
    while (await s.renewNext());
    assert.deepEqual(s.telegramCalls.map(call => call.method), lost === 'the change' ? ['getWebhookInfo'] : ['getWebhookInfo', 'setWebhook', 'setMyCommands'])
    assert.equal(await status(token), 200)
    s.telegramCalls.length = 0
    for (let day = 0; day < 3; day++) {
      s.platform.clock.advance(DAY)
      while (await s.renewNext());
    }
    assert.deepEqual(s.telegramCalls.map(call => call.method), lost === 'the change' ? [] : ['getWebhookInfo'], 'the looks come to an end')
    hidesTokens()
  })
}

test('a first bot whose address Telegram may have taken is told to send nothing', async t => {
  const { s, id, token, shown } = await scene(t, 'the first bot')
  lostAt(s, 'the change')
  await assert.rejects(s.handle.connectTelegram(id, token), UNREACHABLE)
  assert.deepEqual([await shown(), [...s.webhooks.keys()]], [null, []])
})

test('the same bot connected again, with nothing saved and the database away for the second read: its messages arrive a minute later', async t => {
  const { s, id, token, loseAnswer, status } = await scene(t, 'the same bot again')
  loseAnswer(false, 'fails')
  await assert.rejects(s.handle.connectTelegram(id, token), NOT_CONNECTED)
  assert.equal(await status(token), 404)
  s.platform.clock.advance(MINUTE)
  while (await s.renewNext());
  assert.equal(await status(token), 200)
})

test('when the server stops after Telegram took the new address, the next server points the bot back', async t => {
  const { s, id, token, status } = await scene(t, 'the same bot again')
  const { rows } = await s.platform.db.query<{ hook_id: string }>('select hook_id from channels_telegram_bots')
  let noted: Date | null | undefined
  s.telegramAnswer.next = async call => {
    if (call.method === 'setWebhook') noted = (await s.platform.db.query<{ look_at: Date | null }>('select look_at from channels_telegram_bots')).rows[0]?.look_at
    return null
  }
  await s.handle.connectTelegram(id, token)
  s.telegramAnswer.next = null
  assert.equal(noted?.getTime(), s.platform.clock.now().getTime() + MINUTE)
  await s.platform.db.query('update channels_telegram_bots set hook_id = $1, look_at = $2', [rows[0]?.hook_id, noted])
  assert.equal(await status(token), 404)
  s.platform.clock.advance(MINUTE)
  while (await s.renewNext());
  assert.equal(await status(token), 200)
})

for (const where of ['https://other.example/api/channels/telegram/hook/abcdefghijklmnopqrstuvwxyz012345', 'https://legan.test/another/page', 'https://legan.test.other.example/api/channels/telegram/hook/abcdefghijklmnopqrstuvwxyz012345', '']) {
  test(`a bot that points to ${where || 'no address'} by now is left alone by that look`, async t => {
    const { s, id, token, loseAnswer } = await scene(t, 'the same bot again')
    s.platform.clock.advance(DAY)
    loseAnswer(false, 'fails')
    await assert.rejects(s.handle.connectTelegram(id, token), NOT_CONNECTED)
    s.telegramAnswer.next = async call => (call.method === 'getWebhookInfo' ? { status: 200, body: { ok: true, result: { url: where } } } : null)
    s.telegramCalls.length = 0
    for (const wait of [MINUTE, DAY, DAY]) {
      s.platform.clock.advance(wait)
      while (await s.renewNext());
    }
    assert.deepEqual(s.telegramCalls.map(call => call.method), ['getWebhookInfo'])
  })
}

test('when Telegram refuses the new address, nothing else is changed there', async t => {
  const { s, id, token, status } = await scene(t, 'the same bot again')
  s.telegramCalls.length = 0
  s.telegramAnswer.next = call => (call.method === 'setWebhook' ? { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request' } } : null)
  await assert.rejects(s.handle.connectTelegram(id, token), UNREACHABLE)
  assert.deepEqual(s.telegramCalls.map(call => call.method), ['getMe', 'setWebhook'])
  assert.equal(await status(token), 200)
})

test('a bot whose stored token can no longer be read is not looked at again and again', async t => {
  const { s, id, token, loseAnswer } = await scene(t, 'the same bot again')
  loseAnswer(false, 'fails')
  await assert.rejects(s.handle.connectTelegram(id, token), NOT_CONNECTED)
  await s.platform.db.query('update channels_telegram_bots set token_key_version = 99')
  s.platform.clock.advance(MINUTE)
  assert.equal(await s.renewNext(), true)
  s.platform.clock.advance(DAY)
  assert.equal(await s.renewNext(), false)
})

test('with the buttons off, the regular look asks Telegram about no other bot', async t => {
  const { s, id, token, loseAnswer } = await scene(t, 'the same bot again', false)
  const other = account()
  await s.handle.connectTelegram(other, OTHER_TOKEN)
  await s.platform.db.query('update channels_telegram_bots set updates = 0, look_at = null where account_id = $1', [other])
  loseAnswer(false, 'fails')
  await assert.rejects(s.handle.connectTelegram(id, token), NOT_CONNECTED)
  s.telegramCalls.length = 0
  s.platform.clock.advance(MINUTE)
  while (await s.renewNext());
  assert.deepEqual([...new Set(s.telegramCalls.map(call => call.token))], [token])
})
