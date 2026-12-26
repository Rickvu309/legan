import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { account, BOT_TOKEN, linkBot, OTHER_TOKEN, postTo, privateMessage, setup, startCodeOf, type TelegramUser } from './testing/support.ts'

const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const DAY = 86_400_000
const CASES = [
  { bot: 'the first bot', saved: true },
  { bot: 'the first bot', saved: false },
  { bot: 'the same bot again', saved: true },
  { bot: 'the same bot again', saved: false },
  { bot: 'another bot', saved: true },
  { bot: 'another bot', saved: false },
]

const NOT_CONNECTED = { status: 503, code: 'not_connected', message: 'Connecting the bot didn’t work. Try again in a minute.' }

async function scene(t: TestContext, bot: string) {
  const s = await setup(t)
  const id = account()
  const token = bot === 'another bot' ? OTHER_TOKEN : BOT_TOKEN
  if (bot !== 'the first bot') await linkBot(s, id, an)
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
      db.tx = (async (fn: (inner: Tx) => Promise<unknown>) => {
        db.tx = nextRead === 'works' ? tx : (async () => {
          db.tx = tx
          throw new Error('The database is away.')
        }) as typeof tx
        await tx(async inner => {
          await fn({ query: inner.query, afterCommit: () => {} })
          if (!saved) throw new Error('The connection was lost.')
        })
        throw new Error('The answer was lost.')
      }) as typeof tx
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
  db.tx = (async (fn: (inner: Tx) => Promise<unknown>) => {
    try {
      return await losing(fn)
    } catch (error) {
      await s.handle.connectTelegram(other, token)
      throw error
    }
  }) as typeof db.tx
  await assert.rejects(s.handle.connectTelegram(id, token), NOT_CONNECTED)
  const { telegram } = await s.handle.state(other)
  const start = 'bot' in telegram ? startCodeOf(telegram.bot?.startUrl) : ''
  assert.equal((await postTo(s, s.webhooks.get(token)!, privateMessage(an, { text: `/start ${start}` }))).status, 200)
})
