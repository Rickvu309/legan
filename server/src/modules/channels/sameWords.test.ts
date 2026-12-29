import assert from 'node:assert/strict'
import { test } from 'node:test'
import { an, settleAll, texts } from './testing/chatting.ts'
import { arrives, mailing, MINUTE } from './testing/mailing.ts'
import { postUpdate, privateMessage } from './testing/support.ts'

for (const minutes of [3, 11]) test(`the same words in answer to a newer result, ${minutes} minutes later, are a new request`, async t => {
  const c = await mailing(t)
  const first = await c.finish(await c.started())
  await c.post('m2', 'Ngắn hơn nữa.', { to: first.replyTo, answers: first.headers?.['Message-ID'] })
  const next = await c.claimed()
  c.clock.advance(minutes * MINUTE)
  const second = await c.finish(next, 'Bản ngắn hơn.')
  c.mails.length = 0
  await c.post('m3', 'Ngắn hơn nữa.', { to: second.replyTo, answers: second.headers?.['Message-ID'] })
  assert.deepEqual(c.mails.map(mail => mail.text).filter(text => text.startsWith('You already sent this')), [])
  assert.equal((await c.seen(await c.claimed())).message, 'Ngắn hơn nữa.')
})

test('the same words in answer to the same result are one request', async t => {
  const c = await mailing(t)
  const { replyTo: to, headers } = await c.finish(await c.started())
  const answer = { to, answers: headers?.['Message-ID'] }
  await c.post('m2', 'Ngắn hơn nữa.', answer)
  c.clock.advance(MINUTE)
  await c.post('m3', 'Ngắn hơn nữa.', answer)
  assert.equal(await arrives(c.s, 'm3', 'Ngắn hơn nữa.', answer), 200)
  await settleAll(c.s)
  assert.equal(c.mails.filter(mail => mail.text.startsWith('You already sent this')).length, 1)
  await c.finish(await c.claimed())
  assert.deepEqual(await c.computer.claim(), [])
})

test('the same file with the same words in answer to a newer message in Telegram is a new request', async t => {
  const c = await mailing(t)
  const document = { file_id: 'F1', file_unique_id: 'U1', file_name: 'coc.docx', file_size: 19 }
  const send = async (id: number, repliesTo: number) => {
    await postUpdate(c.s, privateMessage(an, { document, caption: 'Dùng file này.', reply_to_message: { message_id: repliesTo } }, id))
    await settleAll(c.s)
  }
  await c.write('Soạn hợp đồng thuê')
  await c.computer.finish(await c.claimed(), 'Xong.')
  await settleAll(c.s)
  const first = await c.lastOnTelegram()
  await send(801, first)
  const next = await c.claimed()
  await send(802, first)
  assert.match(texts(c.s).at(-1) ?? '', /^You already sent this\./)
  await c.computer.finish(next, 'Xong rồi.')
  await settleAll(c.s)
  await send(803, await c.lastOnTelegram())
  assert.equal((await c.computer.claim()).length, 1)
})
