import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { matchesHash } from './crypto.ts'
import { account, BOT_TOKEN, linkBot, OTHER_TOKEN, postTo, privateMessage, setup, webhookOf, type Setup, type TelegramUser } from './testing/support.ts'

const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const binh: TelegramUser = { id: 7000000002, username: 'binh_vn' }
const HOUR = 60 * 60_000

type Row = { updates: number; secret_hash: string; old_secret_hash: string | null; look_at: Date | null }

const rowsOf = async (s: Setup) => (await s.platform.db.query<Row>('select updates, secret_hash, old_secret_hash, look_at from channels_telegram_bots order by bot_id')).rows
const askedOf = (s: Setup) => s.telegramCalls.filter(call => call.method === 'setWebhook').map(call => call.body)

async function connectedEarlier(t: TestContext) {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  const { path } = webhookOf(s)
  const old = 'the-secret-this-bot-got-long-ago'
  s.webhooks.set(BOT_TOKEN, { path, secret: old })
  await s.platform.db.query("update channels_telegram_bots set updates = 1, look_at = null, connected_at = connected_at - interval '1 day', secret_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')", [old])
  s.telegramCalls.length = 0
  let id = 500
  const arrives = async (secret: string, text = 'Write a memo') => {
    const res = await postTo(s, { path, secret }, privateMessage(an, { text }, ++id))
    return res.status === 200 ? ((await res.json()) as { status: string }).status : res.status
  }
  return { s, accountId, path, old, arrives }
}

test('a bot connected earlier is asked again for presses at the same address, and what waits at Telegram is kept', async t => {
  const { s, path, old, arrives } = await connectedEarlier(t)
  const during: Array<string | number> = []
  s.telegramAnswer.next = async call => {
    if (call.method !== 'setWebhook') return null
    during.push(await arrives(old), await arrives(String(call.body['secret_token'])), await arrives('a-guess'))
    return null
  }
  assert.equal(await s.renewNext(), true)
  s.telegramAnswer.next = null
  assert.deepEqual(during, ['accepted', 'accepted', 401], 'both secrets work while Telegram has not answered yet')
  const [asked] = askedOf(s)
  assert.deepEqual([asked?.['allowed_updates'], asked?.['drop_pending_updates'], new URL(String(asked?.['url'])).pathname], [['message', 'edited_message', 'callback_query'], false, path])
  assert.deepEqual(s.telegramCalls.map(call => call.method), ['getWebhookInfo', 'setWebhook', 'setMyCommands'])
  const secret = webhookOf(s).secret
  assert.notEqual(secret, old)
  const [row] = await rowsOf(s)
  assert.ok(row)
  assert.equal(row.updates, 3)
  assert.equal(matchesHash(secret, row.secret_hash), true, 'an earlier server version knows the new secret too')

  assert.deepEqual([await arrives(old), await arrives(secret)], ['accepted', 'accepted'], 'a message sent just before the change still arrives')
  assert.equal(await s.renewNext(), false)
  s.platform.clock.advance(24 * HOUR)
  assert.equal(await s.renewNext(), true)
  assert.deepEqual([await arrives(old), await arrives(secret)], [401, 'accepted'])
  assert.equal(await s.renewNext(), false)
  assert.equal(askedOf(s).length, 1)
})

for (const where of ['another service', 'nowhere']) test(`a bot that points to ${where} by now is left alone, and is asked once it points here again`, async t => {
  const { s, path, old } = await connectedEarlier(t)
  if (where === 'nowhere') s.webhooks.delete(BOT_TOKEN)
  else s.webhooks.set(BOT_TOKEN, { path: '/their/own/address', secret: 'theirs' })
  assert.equal(await s.renewNext(), true)
  assert.deepEqual([askedOf(s), s.webhooks.get(BOT_TOKEN)?.path, (await rowsOf(s))[0]?.updates], [[], where === 'nowhere' ? undefined : '/their/own/address', 1])
  assert.equal(await s.renewNext(), false)
  s.webhooks.set(BOT_TOKEN, { path, secret: old })
  s.platform.clock.advance(24 * HOUR)
  assert.equal(await s.renewNext(), true)
  assert.equal(askedOf(s).length, 1)
})

test('when Telegram makes the change but its answer is lost, no message is refused and it is asked again an hour later', async t => {
  const { s, path, old, arrives } = await connectedEarlier(t)
  s.telegramAnswer.next = call => {
    if (call.method !== 'setWebhook') return null
    s.webhooks.set(BOT_TOKEN, { path, secret: String(call.body['secret_token']) })
    return { status: 502, body: null }
  }
  assert.equal(await s.renewNext(), true)
  const { secret } = webhookOf(s)
  assert.notEqual(secret, old)
  assert.equal((await rowsOf(s))[0]?.updates, 1)
  assert.deepEqual([await arrives(secret), await arrives(old)], ['accepted', 'accepted'])
  assert.equal(await s.renewNext(), false)
  s.platform.clock.advance(HOUR)
  assert.equal(await s.renewNext(), true)
  assert.equal((await rowsOf(s))[0]?.updates, 3)
  assert.equal(webhookOf(s).secret, secret, 'the second try asks for the same secret')
  assert.equal(await arrives(secret), 'accepted')
})

for (const answer of ['refuses the token', 'gives no answer'] as const) test(`a day after the change the old secret no longer works, also when Telegram ${answer}`, async t => {
  const { s, old, arrives } = await connectedEarlier(t)
  assert.equal(await s.renewNext(), true)
  const { secret } = webhookOf(s)
  assert.equal(await arrives(old), 'accepted')
  if (answer === 'refuses the token') s.rejected.add(BOT_TOKEN)
  for (let day = 1; day <= 3; day++) {
    if (answer === 'gives no answer') s.telegramAnswer.next = () => ({ status: 502, body: null })
    s.platform.clock.advance(24 * HOUR)
    assert.equal(await s.renewNext(), true)
    assert.deepEqual([await arrives(old), await arrives(secret)], [401, 'accepted'], `day ${day}`)
  }
})

test('a bot whose token no longer works is tried once a day, and does not hold up the next bot', async t => {
  const { s } = await connectedEarlier(t)
  await linkBot(s, account(), binh, OTHER_TOKEN)
  await s.platform.db.query('update channels_telegram_bots set updates = 1, look_at = null')
  s.rejected.add(BOT_TOKEN)
  while (await s.renewNext()) {}
  assert.deepEqual((await rowsOf(s)).map(row => row.updates), [1, 3])
  const tries = () => s.telegramCalls.filter(call => call.token === BOT_TOKEN && call.method === 'getWebhookInfo').length
  assert.equal(tries(), 1)
  s.platform.clock.advance(HOUR)
  assert.equal(await s.renewNext(), false)
  s.platform.clock.advance(23 * HOUR)
  while (await s.renewNext()) {}
  assert.equal(tries(), 2)
})

test('a bot connected now gets presses at once, and reconnecting schedules one check of its address', async t => {
  const { s, accountId, arrives, old } = await connectedEarlier(t)
  await s.handle.connectTelegram(accountId, BOT_TOKEN)
  assert.deepEqual(askedOf(s)[0]?.['allowed_updates'], ['message', 'edited_message', 'callback_query'])
  assert.equal(await s.renewNext(), false)
  assert.equal(await arrives(old), 404)
  assert.equal((await rowsOf(s))[0]?.look_at?.getTime(), s.platform.clock.now().getTime() + 60_000)
  s.platform.clock.advance(60_000)
  assert.equal(await s.renewNext(), true)
  assert.equal(askedOf(s).length, 1)
  assert.deepEqual((await rowsOf(s)).map(row => [row.updates, row.old_secret_hash, row.look_at]), [[3, null, null]])
})

for (const updates of [2, 3]) test(`a bot that is registered as ${updates} is not registered anew by itself`, async t => {
  const { s, old, arrives } = await connectedEarlier(t)
  await s.platform.db.query('update channels_telegram_bots set updates = $1', [updates])
  assert.equal(await s.renewNext(), false)
  await s.platform.db.query('update channels_telegram_bots set look_at = $1', [s.platform.clock.now()])
  assert.equal(await s.renewNext(), true)
  assert.deepEqual([askedOf(s), (await rowsOf(s)).map(row => [row.updates, row.look_at])], [[], [[updates, null]]])
  assert.equal(await arrives(old), 'accepted')
  s.platform.clock.advance(48 * HOUR)
  assert.equal(await s.renewNext(), false)
})

test('a bot that is pointed back hears of changed messages from then on', async t => {
  const { s, path } = await connectedEarlier(t)
  await s.platform.db.query('update channels_telegram_bots set updates = 2, look_at = $1', [s.platform.clock.now()])
  s.webhooks.set(BOT_TOKEN, { path: `${path.slice(0, -4)}AAAA`, secret: 'ours' })
  assert.equal(await s.renewNext(), true)
  assert.deepEqual(askedOf(s).map(asked => asked['allowed_updates']), [['message', 'edited_message', 'callback_query']])
  assert.equal((await rowsOf(s))[0]?.updates, 3)
})

test('an update that is too large to read is answered as received, so Telegram does not send it again', async t => {
  const { s } = await connectedEarlier(t)
  const res = await postTo(s, webhookOf(s), privateMessage(an, { text: 'a'.repeat(300_000) }))
  assert.deepEqual([res.status, await res.json()], [200, { ok: true }])
})
