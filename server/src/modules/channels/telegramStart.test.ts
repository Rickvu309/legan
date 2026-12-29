import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { texts } from './testing/chatting.ts'
import { account, BOT_TOKEN, OTHER_TOKEN, postTo, postUpdate, privateMessage, setup, startCodeOf, TOKEN_KEY, webhookOf, type TelegramUser } from './testing/support.ts'

const MINUTE = 60_000
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const binh: TelegramUser = { id: 7000000002, username: 'binh' }
const NO_LONGER = 'This link no longer works. If this bot is yours, open Bot settings in Legan, choose Telegram and press Start in Telegram there.'
const PRIVATE = 'This bot is private. It only works for the person who connected it to Legan.'
const LINKED_ALREADY = 'This chat is linked. Write what you need, or send /now to see your work.'

async function waiting(t: TestContext) {
  const s = await setup(t)
  const accountId = account()
  let message = 100
  const connect = (id = accountId, token = BOT_TOKEN) => s.handle.connectTelegram(id, token)
  await connect()
  const bot = async (id = accountId) => {
    const { telegram } = await s.handle.state(id)
    return 'bot' in telegram ? telegram.bot : null
  }
  const code = async (id = accountId) => {
    const url = (await bot(id))?.startUrl
    assert.ok(url)
    return startCodeOf(url)
  }
  const press = async (user: TelegramUser, given: string, token = BOT_TOKEN) => {
    s.telegramCalls.length = 0
    const status = (await postUpdate(s, privateMessage(user, { text: `/start ${given}` }, ++message), token)).status
    await s.platform.outbox.drain()
    return { status, said: texts(s) }
  }
  const linkedTo = async (id = accountId) => (await bot(id))?.linked?.username ?? null
  return { s, accountId, connect, code, press, linkedTo, clock: s.platform.clock }
}

test('a link links the chat until its hour is over, and a minute later it links nobody and says where a new one is', async t => {
  for (const [minutes, links] of [[59, true], [61, false]] as const) await t.test(`${minutes} minutes`, async inner => {
    const c = await waiting(inner)
    const code = await c.code()
    c.clock.advance(minutes * MINUTE)
    const { status, said } = await c.press(an, code)
    assert.equal(status, 200)
    assert.equal(await c.linkedTo(), links ? 'an_vn' : null)
    if (!links) assert.deepEqual(said, [NO_LONGER])
  })
})

test('the page is given the same link for half an hour, then a new one, and the one before it still links', async t => {
  const c = await waiting(t)
  const first = await c.code()
  c.clock.advance(29 * MINUTE)
  assert.equal(await c.code(), first)
  c.clock.advance(2 * MINUTE)
  const second = await c.code()
  assert.notEqual(second, first)
  c.clock.advance(10 * MINUTE)
  assert.equal(await c.code(), second)
  await c.press(an, first)
  assert.equal(await c.linkedTo(), 'an_vn')
})

test('whenever the page is asked, its link has at least half an hour left', async t => {
  for (const minutes of [0, 29, 31, 59, 61, 24 * 60 + 17]) await t.test(`after ${minutes} minutes`, async inner => {
    const c = await waiting(inner)
    c.clock.advance(minutes * MINUTE)
    const code = await c.code()
    c.clock.advance(29 * MINUTE)
    await c.press(an, code)
    assert.equal(await c.linkedTo(), 'an_vn')
  })
})

test('once a link has linked the bot, no link from before works again, also after the bot was disconnected and connected again', async t => {
  const c = await waiting(t)
  const first = await c.code()
  c.clock.advance(31 * MINUTE)
  const second = await c.code()
  await c.press(an, second)
  await c.s.handle.disconnectTelegram(c.accountId)
  await c.connect()
  for (const [code, said] of [[first, [NO_LONGER]], [second, []]] as const) {
    assert.deepEqual(await c.press(binh, code), { status: 200, said })
    assert.equal(await c.linkedTo(), null)
  }
  await c.press(binh, await c.code())
  assert.equal(await c.linkedTo(), 'binh')
})

test('a link that is pressed while the bot is disconnected and connected again links nobody', async t => {
  const c = await waiting(t)
  const code = await c.code()
  const hook = webhookOf(c.s)
  const { db } = c.s.platform
  const { tx } = db
  let isFirst = true
  t.mock.method(db, 'tx', async (...given: Parameters<typeof tx>) => {
    if (isFirst) {
      isFirst = false
      await c.s.handle.disconnectTelegram(c.accountId)
      await c.connect()
    }
    return tx(...given)
  })
  await postTo(c.s, hook, privateMessage(an, { text: `/start ${code}` }, 900))
  assert.equal(isFirst, false)
  assert.equal(await c.linkedTo(), null)
})

test('a linked bot stays with its person, whatever link comes', async t => {
  const c = await waiting(t)
  const code = await c.code()
  await c.press(an, code)
  for (const [given, said] of [[code, [PRIVATE]], [`${code.slice(0, -1)}A`, []], ['x'.repeat(22), []]] as const) {
    assert.deepEqual(await c.press(binh, given), { status: 200, said })
    assert.equal(await c.linkedTo(), 'an_vn')
  }
})

test('two chats that press the same link at the same moment: one is linked, the other is told that the bot is private', async t => {
  const c = await waiting(t)
  const code = await c.code()
  const both = await Promise.all([an, binh].map((user, i) => postUpdate(c.s, privateMessage(user, { text: `/start ${code}` }, 700 + i))))
  const linked = await c.linkedTo()
  assert.ok(linked)
  for (const [i, user] of [an, binh].entries()) if (both[i]?.status !== 200) assert.equal((await postUpdate(c.s, privateMessage(user, { text: `/start ${code}` }, 700 + i))).status, 200)
  await c.s.platform.outbox.drain()
  assert.equal(await c.linkedTo(), linked)
  assert.equal(texts(c.s).filter(text => text.startsWith('Linked.')).length, 1)
  assert.equal(texts(c.s).filter(text => text === PRIVATE).length, 1)
})

test('the same person who presses Start twice stays linked and gets a calm answer', async t => {
  const c = await waiting(t)
  const code = await c.code()
  await c.press(an, code)
  assert.deepEqual(await c.press(an, code), { status: 200, said: [LINKED_ALREADY] })
  assert.equal(await c.linkedTo(), 'an_vn')
})

test('a link of another bot, a link changed by one letter and a link from before this form link nobody', async t => {
  const c = await waiting(t)
  const other = account()
  await c.connect(other, OTHER_TOKEN)
  const code = await c.code()
  const hookId = webhookOf(c.s).path.split('/').at(-1)
  const before = createHmac('sha256', TOKEN_KEY).update(`telegram-start:${hookId}`).digest().subarray(0, 16).toString('base64url')
  const changed = [...code].map((letter, i) => `${code.slice(0, i)}${letter === 'A' ? 'B' : 'A'}${code.slice(i + 1)}`)
  for (const [i, given] of [await c.code(other), before, ...changed].entries()) {
    assert.deepEqual(await c.press({ id: 7000000100 + i }, given), { status: 200, said: [NO_LONGER] }, given)
    assert.equal(await c.linkedTo(), null)
  }
  assert.match(code, /^[A-Za-z0-9_-]{1,64}$/)
})

test('who presses an old link again and again is told once in an hour', async t => {
  const c = await waiting(t)
  const code = await c.code()
  c.clock.advance(2 * 60 * MINUTE)
  const said = [(await c.press(an, code)).said, (await c.press(an, code)).said]
  c.clock.advance(61 * MINUTE)
  said.push((await c.press(an, code)).said)
  assert.deepEqual(said, [[NO_LONGER], [], [NO_LONGER]])
})

test('Start without a link in a bot that is not linked names the button to press in Legan', async t => {
  const c = await waiting(t)
  assert.deepEqual(await c.press(an, ''), { status: 200, said: ['This bot is not linked to Legan yet. If it is yours, open Bot settings in Legan, choose Telegram and press Start in Telegram there.'] })
  assert.equal(await c.linkedTo(), null)
})
