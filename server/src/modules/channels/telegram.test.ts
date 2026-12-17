import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { TEST_SITE_ORIGIN } from '../../platform/testing/index.ts'
import {
  account,
  BOT_NAME,
  BOT_TOKEN,
  botName,
  linkBot,
  OTHER_TOKEN,
  postTo,
  postUpdate,
  privateMessage,
  setup,
  startCodeOf,
  update,
  webhookOf,
  type Setup,
  type TelegramUser,
} from './testing/support.ts'

const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const binh: TelegramUser = { id: 7000000002 }

async function expectStatus(res: Response, status: string, reason: string | null, duplicate = false) {
  assert.equal(res.status, 200)
  const body = (await res.json()) as { status: string; reason: string | null; duplicate: boolean }
  assert.deepEqual({ status: body.status, reason: body.reason, duplicate: body.duplicate }, { status, reason, duplicate })
}

async function refusedWith(error: Promise<unknown>, status: number, code: string) {
  await assert.rejects(error, (e: unknown) => e instanceof HttpError && e.status === status && e.code === code)
}

const sends = (s: Setup, token = BOT_TOKEN) => s.telegramCalls.filter(c => c.token === token && c.method === 'sendMessage')

test('the shared bot is gone: its webhook and link routes answer 404', async t => {
  const s = await setup(t)
  const body = privateMessage(an, { text: 'hi' })
  const old = await s.app.request('/api/channels/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'x' }, body: JSON.stringify(body) })
  assert.equal(old.status, 404)
  assert.equal((await s.app.request('/api/channels/telegram/link', { method: 'POST' })).status, 404)
})

test('connecting checks the token with getMe, points its webhook at a private address on the site, and answers the Start link', async t => {
  const s = await setup(t)
  const accountId = account()
  const bot = await s.handle.connectTelegram(accountId, `  ${BOT_TOKEN}\n`)
  assert.deepEqual(s.telegramCalls.map(c => [c.token, c.method]), [[BOT_TOKEN, 'getMe'], [BOT_TOKEN, 'setWebhook']])
  const set = s.telegramCalls[1]?.body ?? {}
  assert.match(String(set['url']), new RegExp(`^${TEST_SITE_ORIGIN.replaceAll('.', '\\.')}/api/channels/telegram/hook/[A-Za-z0-9_-]{32}$`))
  assert.match(String(set['secret_token']), /^[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(set['allowed_updates'], ['message'])
  assert.equal(bot.username, BOT_NAME)
  assert.equal(bot.linked, null)
  assert.match(bot.startUrl ?? '', new RegExp(`^https://t\\.me/${BOT_NAME}\\?start=[A-Za-z0-9_-]{22}$`))
  assert.deepEqual(await s.handle.state(accountId), { email: (await s.handle.state(accountId)).email, telegram: { available: true, bot } })

  const other = await s.handle.connectTelegram(account(), OTHER_TOKEN)
  assert.notEqual(webhookOf(s, OTHER_TOKEN).path, webhookOf(s, BOT_TOKEN).path)
  assert.notEqual(webhookOf(s, OTHER_TOKEN).secret, webhookOf(s, BOT_TOKEN).secret)
  assert.notEqual(startCodeOf(other.startUrl), startCodeOf(bot.startUrl))
})

test('Start with the code binds that chat once; before that nothing is accepted', async t => {
  const s = await setup(t)
  const accountId = account()
  const bot = await s.handle.connectTelegram(accountId, BOT_TOKEN)
  await expectStatus(await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo' })), 'held', 'unknown_sender')
  await expectStatus(await postUpdate(s, privateMessage(an, { text: '/start wrongwrongwrongwrongwr' })), 'held', 'link_code_invalid')
  const start = privateMessage(an, { text: `/start ${startCodeOf(bot.startUrl)}` })
  await expectStatus(await postUpdate(s, start), 'ignored', 'linked')
  await expectStatus(await postUpdate(s, start), 'ignored', 'linked', true)
  await expectStatus(await postUpdate(s, privateMessage(binh, { text: `/start ${startCodeOf(bot.startUrl)}` })), 'held', 'link_code_invalid')
  const state = (await s.handle.state(accountId)).telegram
  assert.deepEqual(state, { available: true, bot: { username: BOT_NAME, connectedAt: '2026-12-16T10:00:00.000Z', linked: { username: 'an_vn', linkedAt: '2026-12-16T10:00:00.000Z' }, startUrl: null } })
  assert.equal(await s.handle.claimNextInbound(), null)
  await expectStatus(await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo' })), 'accepted', null)
  assert.equal((await s.handle.claimNextInbound())?.accountId, accountId)
  await s.platform.outbox.drain()
  assert.match(String(sends(s).find(c => c.body['chat_id'] === an.id && String(c.body['text']).startsWith('Linked.'))?.body['text']), /Linked\./)
})

test('a stranger gets one short refusal however often they write, and creates nothing', async t => {
  const s = await setup(t)
  await linkBot(s, account(), an)
  await s.platform.outbox.drain()
  const before = sends(s).length
  for (const text of ['xin chào', 'làm giúp tôi', '/new việc mới']) await expectStatus(await postUpdate(s, privateMessage(binh, { text })), 'held', 'unknown_sender')
  await expectStatus(await postUpdate(s, update({ from: { id: an.id, is_bot: false }, chat: { id: -100123, type: 'group' }, text: 'hi all' })), 'held', 'not_private')
  await expectStatus(await postUpdate(s, update({ from: { id: 99, is_bot: true }, chat: { id: 99, type: 'private' }, text: 'beep' })), 'held', 'not_private')
  await s.platform.outbox.drain()
  const refusals = sends(s).slice(before)
  assert.deepEqual(refusals.map(c => c.body['chat_id']).toSorted(), [-100123, binh.id].toSorted())
  assert.ok(refusals.every(c => c.body['text'] === 'This bot is private. It only works for the person who connected it to Legan.'))
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('a duplicate update creates nothing, per bot: the same update_id on two bots is two messages', async t => {
  const s = await setup(t)
  const first = account()
  const second = account()
  await linkBot(s, first, an)
  await linkBot(s, second, an, OTHER_TOKEN)
  const body = privateMessage(an, { text: 'Làm báo cáo' }, 424242)
  await expectStatus(await postUpdate(s, body), 'accepted', null)
  await expectStatus(await postUpdate(s, body), 'accepted', null, true)
  await expectStatus(await postUpdate(s, body, OTHER_TOKEN), 'accepted', null)
  const owners = [(await s.handle.claimNextInbound())?.accountId, (await s.handle.claimNextInbound())?.accountId]
  assert.deepEqual(owners.toSorted(), [first, second].toSorted())
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('a bot another account holds is refused, and its webhook is left alone', async t => {
  const s = await setup(t)
  await linkBot(s, account(), an)
  const hook = webhookOf(s)
  const calls = s.telegramCalls.length
  await refusedWith(s.handle.connectTelegram(account(), BOT_TOKEN), 409, 'bot_taken')
  assert.deepEqual(s.telegramCalls.slice(calls).map(c => c.method), ['getMe'])
  assert.deepEqual(webhookOf(s), hook)
  await expectStatus(await postUpdate(s, privateMessage(an, { text: 'vẫn chạy' })), 'accepted', null)
})

test('a second bot replaces the first: the first webhook is removed and its old address is refused', async t => {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  const old = webhookOf(s)
  const next = await s.handle.connectTelegram(accountId, OTHER_TOKEN)
  assert.equal(s.webhooks.has(BOT_TOKEN), false)
  assert.ok(s.telegramCalls.some(c => c.token === BOT_TOKEN && c.method === 'deleteWebhook'))
  assert.equal((await postTo(s, old, privateMessage(an, { text: 'late' }))).status, 404)
  assert.deepEqual([next.username, next.linked], [botName(OTHER_TOKEN), null])
  await s.handle.connectTelegram(account(), BOT_TOKEN)
})

test('connecting the same bot again repairs its webhook and keeps the linked chat', async t => {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  const old = webhookOf(s)
  const again = await s.handle.connectTelegram(accountId, BOT_TOKEN)
  assert.equal(again.linked?.username, 'an_vn')
  assert.notEqual(webhookOf(s).path, old.path)
  assert.equal((await postTo(s, old, privateMessage(an, { text: 'late' }))).status, 404)
  await expectStatus(await postUpdate(s, privateMessage(an, { text: 'vẫn là tôi' })), 'accepted', null)
})

test('when setWebhook fails nothing changes: the first bot keeps working', async t => {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  s.telegramAnswer.next = call => (call.method === 'setWebhook' ? { status: 500, body: { ok: false, error_code: 500, description: 'Internal' } } : null) as never
  await refusedWith(s.handle.connectTelegram(accountId, OTHER_TOKEN), 503, 'telegram_unreachable')
  assert.equal(s.webhooks.has(OTHER_TOKEN), false)
  const state = (await s.handle.state(accountId)).telegram
  assert.equal(state.available && state.bot?.username, BOT_NAME)
  await expectStatus(await postUpdate(s, privateMessage(an, { text: 'vẫn chạy' })), 'accepted', null)
})

test('disconnecting removes the webhook, the token and the chat; late calls are refused', async t => {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  const hook = webhookOf(s)
  assert.equal(await s.handle.disconnectTelegram(accountId), true)
  assert.equal(s.webhooks.has(BOT_TOKEN), false)
  assert.equal(await s.handle.disconnectTelegram(accountId), false)
  assert.equal((await postTo(s, hook, privateMessage(an, { text: 'late' }))).status, 404)
  assert.deepEqual((await s.handle.state(accountId)).telegram, { available: true, bot: null })
  const { rows } = await s.platform.db.query('select 1 from channels_telegram_bots')
  assert.equal(rows.length, 0)
  await s.handle.connectTelegram(account(), BOT_TOKEN)
})

test('disconnecting while Telegram is unreachable still deletes the token, and the old address is refused', async t => {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  const hook = webhookOf(s)
  s.telegramAnswer.next = () => ({ status: 502, body: { ok: false, error_code: 502, description: 'Bad Gateway' } })
  assert.equal(await s.handle.disconnectTelegram(accountId), true)
  assert.equal(s.webhooks.has(BOT_TOKEN), true, 'Telegram still has the webhook')
  assert.equal((await postTo(s, hook, privateMessage(an, { text: 'late' }))).status, 404)
  assert.equal((await s.platform.db.query('select 1 from channels_telegram_bots')).rows.length, 0)
})

test('the token is sealed at rest, the webhook secret is only a hash, and neither shows in logs, answers or sync', async t => {
  const s = await setup(t)
  const accountId = account()
  const bot = await linkBot(s, accountId, an)
  const secret = webhookOf(s).secret
  const { rows } = await s.platform.db.query<{ token_sealed: Buffer; token_key_version: number; secret_hash: string }>('select token_sealed, token_key_version, secret_hash from channels_telegram_bots')
  const row = rows[0]
  assert.ok(row)
  assert.equal(row.token_key_version, 1)
  assert.equal(row.token_sealed.includes(Buffer.from(BOT_TOKEN.split(':')[1] ?? '')), false)
  assert.notEqual(row.secret_hash, secret)
  const tables = await s.platform.db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'public'")
  for (const { table_name: name } of tables.rows) {
    const dump = (await s.platform.db.query<{ row: string }>(`select t::text as row from ${name} t`)).rows.map(r => r.row).join('\n')
    for (const hidden of [BOT_TOKEN, BOT_TOKEN.split(':')[1] ?? '', secret]) {
      assert.equal(dump.includes(hidden), false, `${name} holds a secret`)
      assert.equal(dump.includes(Buffer.from(hidden).toString('hex')), false, `${name} holds a secret in hex`)
    }
  }
  await postUpdate(s, privateMessage(an, { text: 'Bí mật hợp đồng' }))
  await postUpdate(s, privateMessage(binh, { text: 'hi' }))
  await s.handle.disconnectTelegram(accountId)
  const text = JSON.stringify([s.platform.logs, bot, await s.handle.state(accountId)])
  for (const hidden of [BOT_TOKEN, BOT_TOKEN.split(':')[1] ?? '', secret, 'Bí mật']) assert.equal(text.includes(hidden), false, hidden)
  assert.equal(JSON.stringify(s.platform.logs).includes(startCodeOf(bot.startUrl)), false)
})

test('without CHANNELS_TOKEN_KEY Telegram is not available: connect is refused with channel_unavailable', async t => {
  const s = await setup(t, { telegram: false })
  assert.deepEqual((await s.handle.state(account())).telegram, { available: false })
  await refusedWith(s.handle.connectTelegram(account(), BOT_TOKEN), 404, 'channel_unavailable')
  assert.equal(s.telegramCalls.length, 0)
})

test('a token in the wrong shape, a token Telegram rejects and Telegram being down each get their own answer', async t => {
  const s = await setup(t)
  for (const token of ['', 'abc', '12345', 'bot7000123456:AAH-test_token-abcdefghijklmnopqrstuv', '7000123456 AAH-test_token-abcdefghijklmnopqrstuv']) {
    await refusedWith(s.handle.connectTelegram(account(), token), 400, 'token_invalid')
  }
  assert.equal(s.telegramCalls.length, 0)
  s.rejected.add(BOT_TOKEN)
  await refusedWith(s.handle.connectTelegram(account(), BOT_TOKEN), 400, 'token_rejected')
  s.rejected.clear()
  s.telegramAnswer.next = () => ({ status: 500, body: { ok: false, error_code: 500, description: 'Internal' } })
  await refusedWith(s.handle.connectTelegram(account(), BOT_TOKEN), 503, 'telegram_unreachable')
  s.telegramAnswer.next = () => 'hang'
  const started = Date.now()
  const hung = s.handle.connectTelegram(account(), BOT_TOKEN)
  await refusedWith(hung, 503, 'telegram_unreachable')
  assert.ok(Date.now() - started < 15_000)
})

test('a wrong or missing secret header gets 401 and stores nothing', async t => {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  const hook = webhookOf(s)
  const body = privateMessage(an, { text: 'Làm báo cáo' }, 1)
  assert.equal((await postTo(s, hook, body, 'wrong')).status, 401)
  assert.equal((await postTo(s, webhookOf(s), body, webhookOf(s).secret.slice(1))).status, 401)
  const bare = await s.app.request(hook.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal(bare.status, 401)
  assert.equal(await s.handle.claimNextInbound(), null)
  await expectStatus(await postUpdate(s, body), 'accepted', null)
  assert.equal((await s.handle.claimNextInbound())?.accountId, accountId)
  assert.equal((await s.app.request('/api/channels/telegram/hook/nothing-here-at-all-0123456789abc', { method: 'POST', body: '{}' })).status, 404)
})

test('/new is new work, plain text and files are classified, and a reply to a bot message resolves to its item', async t => {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  const botId = Number(BOT_TOKEN.split(':')[0])
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'issue_42', botId, chatId: an.id, telegramMessageId: 9001 })
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'issue_42', botId, chatId: an.id, telegramMessageId: 9001 })

  await postUpdate(s, privateMessage(an, { text: `/new@${BOT_NAME} Soạn slide` }))
  await postUpdate(s, privateMessage(an, { text: 'ok' }))
  await postUpdate(s, privateMessage(an, { text: 'Thêm phần tiền cọc', reply_to_message: { message_id: 9001, from: { id: 1, is_bot: true } } }))
  await postUpdate(s, privateMessage(an, { text: 'quoting myself', reply_to_message: { message_id: 3 } }))
  await postUpdate(s, privateMessage(an, { caption: 'Xem file', document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'a.docx', file_size: 1200 } }))

  const claims = []
  for (let claim = await s.handle.claimNextInbound(); claim; claim = await s.handle.claimNextInbound()) claims.push(claim)
  assert.deepEqual(
    claims.map(c => [c.kind, c.continuesItemId, c.telegram?.message?.kind === 'other' || c.telegram?.message?.kind === 'start' ? null : c.telegram?.message?.text]),
    [
      ['new', null, 'Soạn slide'],
      ['text', null, 'ok'],
      ['reply', 'issue_42', 'Thêm phần tiền cọc'],
      ['text', null, 'quoting myself'],
      ['document', null, 'Xem file'],
    ],
  )
  const doc = claims[4]?.telegram?.message
  assert.equal(doc?.kind === 'document' && doc.file.fileUniqueId, 'U1')
  assert.equal(claims[0]?.telegram?.chatId, an.id)
  assert.equal(claims[0]?.telegram?.botId, botId)
})

test('a reply to a message another bot sent does not continue that item', async t => {
  const s = await setup(t)
  const accountId = account()
  await linkBot(s, accountId, an)
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'issue_42', botId: Number(OTHER_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  await postUpdate(s, privateMessage(an, { text: 'mine now', reply_to_message: { message_id: 9001 } }))
  assert.equal((await s.handle.claimNextInbound())?.continuesItemId, null)
})

test('updates that are not messages are ignored, and an unreadable body is answered without storing', async t => {
  const s = await setup(t)
  await linkBot(s, account(), an)
  await expectStatus(await postUpdate(s, { update_id: 5, edited_message: { message_id: 1 } }), 'ignored', 'unsupported')
  const res = await postUpdate(s, { nothing: true })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true })
})
