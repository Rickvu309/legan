import assert from 'node:assert/strict'
import { test } from 'node:test'
import { account, BOT_NAME, postUpdate, privateMessage, setup, update, type Setup, type TelegramUser } from './testing/support.ts'

const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const binh: TelegramUser = { id: 7000000002 }

async function expectStatus(res: Response, status: string, reason: string | null, duplicate = false) {
  assert.equal(res.status, 200)
  const body = (await res.json()) as { status: string; reason: string | null; duplicate: boolean }
  assert.deepEqual({ status: body.status, reason: body.reason, duplicate: body.duplicate }, { status, reason, duplicate })
}

async function link(s: Setup, user: TelegramUser) {
  const accountId = account()
  const { url } = await s.handle.createTelegramLink(accountId)
  const code = new URL(url).searchParams.get('start') ?? ''
  await expectStatus(await postUpdate(s, privateMessage(user, { text: `/start ${code}` })), 'ignored', 'linked')
  return accountId
}

test('Telegram is off without its settings: the webhook answers 404 and linking is not available', async t => {
  const s = await setup(t, { telegram: false })
  assert.equal((await postUpdate(s, privateMessage(an, { text: 'hi' }))).status, 404)
  assert.deepEqual((await s.handle.state(account())).telegram, { available: false })
  await assert.rejects(s.handle.createTelegramLink(account()), /Telegram is not available/)
})

test('a wrong or missing secret header gets 401 and stores nothing', async t => {
  const s = await setup(t)
  const accountId = await link(s, an)
  const body = privateMessage(an, { text: 'Làm báo cáo' }, 1)
  assert.equal((await postUpdate(s, body, 'wrong')).status, 401)
  const bare = await s.app.request('/api/channels/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal(bare.status, 401)
  assert.equal(await s.handle.claimNextInbound(), null)
  await expectStatus(await postUpdate(s, body), 'accepted', null)
  assert.equal((await s.handle.claimNextInbound())?.accountId, accountId)
})

test('a message from someone who never linked is held', async t => {
  const s = await setup(t)
  await expectStatus(await postUpdate(s, privateMessage(binh, { text: 'Làm báo cáo' })), 'held', 'unknown_sender')
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('/start with a link code links the sender, and the code works once and expires after 10 minutes', async t => {
  const s = await setup(t)
  const accountId = account()
  const { url, expiresAt } = await s.handle.createTelegramLink(accountId)
  assert.match(url, new RegExp(`^https://t\\.me/${BOT_NAME}\\?start=[A-Za-z0-9_-]{22}$`))
  assert.equal(expiresAt, '2026-12-16T10:10:00.000Z')
  const code = new URL(url).searchParams.get('start')
  const start = privateMessage(an, { text: `/start ${code}` })
  await expectStatus(await postUpdate(s, start), 'ignored', 'linked')
  await expectStatus(await postUpdate(s, start), 'ignored', 'linked', true)
  await expectStatus(await postUpdate(s, privateMessage(binh, { text: `/start ${code}` })), 'held', 'link_code_invalid')
  const state = await s.handle.state(accountId)
  assert.deepEqual(state.telegram, { available: true, botName: BOT_NAME, linked: { username: 'an_vn', linkedAt: '2026-12-16T10:00:00.000Z' } })

  const later = account()
  const expired = await s.handle.createTelegramLink(later)
  s.platform.clock.advance(10 * 60_000 + 1)
  await expectStatus(await postUpdate(s, privateMessage(binh, { text: `/start ${new URL(expired.url).searchParams.get('start')}` })), 'held', 'link_code_invalid')
  await expectStatus(await postUpdate(s, privateMessage(binh, { text: '/start' })), 'held', 'link_code_invalid')
  assert.deepEqual((await s.handle.state(later)).telegram, { available: true, botName: BOT_NAME, linked: null })
})

test('a new link code replaces the last one, and unlinking holds the next message', async t => {
  const s = await setup(t)
  const accountId = account()
  const first = await s.handle.createTelegramLink(accountId)
  await s.handle.createTelegramLink(accountId)
  await expectStatus(await postUpdate(s, privateMessage(an, { text: `/start ${new URL(first.url).searchParams.get('start')}` })), 'held', 'link_code_invalid')
  const linked = await link(s, an)
  assert.equal(await s.handle.unlinkTelegram(linked), true)
  assert.equal(await s.handle.unlinkTelegram(linked), false)
  await expectStatus(await postUpdate(s, privateMessage(an, { text: 'still there?' })), 'held', 'unknown_sender')
})

test('a repeated update_id is dropped and still answers 200', async t => {
  const s = await setup(t)
  await link(s, an)
  const body = privateMessage(an, { text: 'Làm báo cáo' })
  await expectStatus(await postUpdate(s, body), 'accepted', null)
  await expectStatus(await postUpdate(s, body), 'accepted', null, true)
  assert.ok(await s.handle.claimNextInbound())
  assert.equal(await s.handle.claimNextInbound(), null)
})

test('/new is new work, plain text and files are classified, and a reply to a bot message resolves to its item', async t => {
  const s = await setup(t)
  const accountId = await link(s, an)
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'issue_42', chatId: an.id, telegramMessageId: 9001 })
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'issue_42', chatId: an.id, telegramMessageId: 9001 })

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
})

test('another account cannot continue an item through a forged reply, and group chats are held', async t => {
  const s = await setup(t)
  const owner = await link(s, an)
  await link(s, binh)
  await s.handle.recordSent(owner, { channel: 'telegram', workItemId: 'issue_42', chatId: an.id, telegramMessageId: 9001 })
  await postUpdate(s, privateMessage(binh, { text: 'mine now', reply_to_message: { message_id: 9001 } }))
  const claim = await s.handle.claimNextInbound()
  assert.equal(claim?.continuesItemId, null)
  assert.notEqual(claim?.accountId, owner)
  await expectStatus(await postUpdate(s, update({ from: { id: an.id, is_bot: false }, chat: { id: -100123, type: 'group' }, text: 'hi all' })), 'held', 'not_private')
})

test('updates that are not messages are ignored, and an unreadable body is answered without storing', async t => {
  const s = await setup(t)
  await expectStatus(await postUpdate(s, { update_id: 5, edited_message: { message_id: 1 } }), 'ignored', 'unsupported')
  const res = await postUpdate(s, { nothing: true })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true })
})

test('logs carry no message text, link codes or the webhook secret', async t => {
  const s = await setup(t)
  await link(s, an)
  await postUpdate(s, privateMessage(an, { text: 'Bí mật hợp đồng' }))
  const text = JSON.stringify(s.platform.logs)
  for (const secret of ['Bí mật', 'start=', 'tg-webhook-secret', 'an_vn']) assert.equal(text.includes(secret), false, secret)
})
