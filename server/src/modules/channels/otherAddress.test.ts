import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { MailMessage } from '../../platform/index.ts'
import { NOT_TAKEN_TOPIC, TELL_TOPIC, type AboutMessage } from './tell.ts'
import { settleAll, texts } from './testing/chatting.ts'
import { arrives, DAY, mailing, MINUTE } from './testing/mailing.ts'
import { runner, sendEmail, setup, signIn } from './testing/support.ts'

const OTHER = 'an@example.com'
const told = (address: string) => `A reply from ${address} wasn’t taken, because Legan doesn’t know this address. Nothing has started. Send it again from an@khachhang.vn, or allow the address in Legan under Bot settings, Email.`

async function afterResult(t: TestContext) {
  const c = await mailing(t)
  const result = await c.finish(await c.started())
  c.clock.advance(DAY)
  c.mails.length = 0
  c.s.telegramCalls.length = 0
  let n = 1
  const reply = (from: string, to = result.replyTo) => c.post(`m${++n}`, 'Thêm mục tiền cọc.', { from, to, answers: result.headers?.['Message-ID'] })
  return { ...c, result, reply }
}

test('a reply to a result from an address Legan does not know is told in the linked chat, once a day, and never to that address', async t => {
  const c = await afterResult(t)
  await c.reply(OTHER)
  await c.reply(OTHER)
  assert.deepEqual(texts(c.s), [told(OTHER)])
  c.clock.advance(DAY + MINUTE)
  await c.reply(OTHER)
  assert.deepEqual(texts(c.s), [told(OTHER), told(OTHER)])
  assert.deepEqual(c.mails, [])
  assert.deepEqual(await c.computer.claim(), [])
})

test('without a linked chat it is told by mail at the sign-in address', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await arrives(s, 'm1', 'Rà soát hợp đồng thuê.', { subject: 'Hợp đồng thuê' })
  await settleAll(s)
  const address = await s.handle.replyAddress(accountId, 'ISS-1')
  s.platform.mail.sent.length = 0
  await arrives(s, 'm2', 'Thêm mục tiền cọc.', { from: OTHER, subject: 'Bí mật', to: address })
  await settleAll(s)
  assert.deepEqual(s.platform.mail.sent.map((mail: MailMessage) => [mail.to, mail.text]), [['an@khachhang.vn', `${told(OTHER)}\n\nOpen Email: ${s.platform.config.taskOrigin}/app/bot/email`]])
  assert.doesNotMatch(JSON.stringify(s.platform.mail.sent), /Bí mật|tiền cọc/)
})

test('at most five addresses a day are told to one person', async t => {
  const c = await afterResult(t)
  for (const n of [1, 2, 3, 4, 5, 6, 7]) await c.reply(`stranger${n}@example.com`)
  assert.deepEqual(texts(c.s), [1, 2, 3, 4, 5].map(n => told(`stranger${n}@example.com`)))
  c.clock.advance(DAY + MINUTE)
  await c.reply('stranger7@example.com')
  assert.equal(texts(c.s).at(-1), told('stranger7@example.com'))
})

for (const [what, header] of [
  ['an automatic reply', 'Auto-Submitted: auto-replied'],
  ['a mail from a list', 'List-Id: <list.example.com>'],
  ['a mail that failed the check of its sender', ''],
] as const) test(`${what} to a reply address is told to nobody`, async t => {
  const c = await afterResult(t)
  const raw = [`Authentication-Results: mx.cloudflare.net; dmarc=${header ? 'pass' : 'fail'} header.from=example.com`, `From: An <${OTHER}>`, `To: ${c.result.replyTo}`, 'Subject: Re: Hợp đồng thuê', 'Message-ID: <a1@example.com>', ...(header ? [header] : []), 'Content-Type: text/plain; charset=utf-8', '', 'Thêm mục tiền cọc.', ''].join('\r\n')
  await sendEmail(c.s, Buffer.from(raw), { to: c.result.replyTo ?? '', from: OTHER })
  await settleAll(c.s)
  assert.deepEqual([texts(c.s), c.mails], [[], []])
})

test('a reply address of nobody is told to nobody, and a new request from an unknown address is answered there', async t => {
  const c = await afterResult(t)
  await c.reply(OTHER, `task+w-${'a'.repeat(16)}@in.legan.app`)
  assert.deepEqual([texts(c.s), c.mails], [[], []])
  await c.post('m9', 'Thêm mục tiền cọc.', { from: OTHER })
  assert.deepEqual([texts(c.s), c.mails.map(mail => mail.to)], [[], [OTHER]])
})

test('an unknown address that answered a result is still answered at the task address the same day', async t => {
  const c = await mailing(t)
  await c.started()
  await c.post('m2', 'Thêm mục tiền cọc.', { from: OTHER, to: await c.s.handle.replyAddress(c.accountId, 'ISS-1') })
  c.mails.length = 0
  await c.post('m3', 'Soạn thư mời.', { from: OTHER, subject: 'Thư mời' })
  assert.deepEqual(c.mails.map(mail => mail.to), [OTHER])
})

test('a reply from an unknown address to two people is told to both', async t => {
  const c = await mailing(t)
  await c.started()
  const { accountId } = await signIn(c.s, 'binh@example.org')
  await (await runner(c.s, accountId)).claim()
  await c.post('b1', 'Soạn thư mời.', { from: 'binh@example.org', subject: 'Thư mời' })
  await c.post('m2', 'Thêm mục tiền cọc.', { from: OTHER, to: await c.s.handle.replyAddress(c.accountId, 'ISS-1') })
  c.mails.length = 0
  await c.post('m3', 'Thêm ngày.', { from: OTHER, to: await c.s.handle.replyAddress(accountId, 'ISS-1') })
  assert.deepEqual(c.mails.map(mail => mail.to), ['binh@example.org'])
})

test('a server from before does not take what is told about an unknown address', async t => {
  const c = await mailing(t)
  await c.started()
  await arrives(c.s, 'm2', 'Thêm mục tiền cọc.', { from: OTHER, to: await c.s.handle.replyAddress(c.accountId, 'ISS-1') })
  assert.deepEqual(await c.s.platform.outbox.waiting([TELL_TOPIC]), [])
  assert.deepEqual((await c.s.platform.outbox.waiting<AboutMessage>([NOT_TAKEN_TOPIC])).map(one => one.accountId), [c.accountId])
})

test('an automatic reply first does not keep a later reply from being told', async t => {
  const c = await afterResult(t)
  const raw = ['Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.com', `From: An <${OTHER}>`, `To: ${c.result.replyTo}`, 'Subject: Re: Hợp đồng thuê', 'Message-ID: <a1@example.com>', 'Auto-Submitted: auto-replied', 'Content-Type: text/plain; charset=utf-8', '', 'Vắng mặt.', ''].join('\r\n')
  await sendEmail(c.s, Buffer.from(raw), { to: c.result.replyTo ?? '', from: OTHER })
  await c.reply(OTHER)
  assert.deepEqual(texts(c.s), [told(OTHER)])
})

const at = (c: Awaited<ReturnType<typeof afterResult>>, days: number, time: string) => {
  const now = c.clock.now()
  const day = new Date(now.getTime() + days * DAY).toISOString().slice(0, 10)
  c.clock.advance(Date.parse(`${day}T${time}:00Z`) - now.getTime())
}

test('an unknown address that writes every 20 hours is told once on each day', async t => {
  const c = await afterResult(t)
  const counts: number[] = []
  for (const [days, time] of [[1, '09:00'], [1, '05:00'], [1, '01:00'], [0, '21:00'], [1, '17:00']] as const) {
    at(c, days, time)
    await c.reply(OTHER)
    counts.push(texts(c.s).length)
  }
  assert.deepEqual(counts, [1, 2, 3, 3, 4])
})

for (const [zone, counts] of [[null, [1, 1, 2]], ['Asia/Ho_Chi_Minh', [1, 2, 2]]] as const) test(`the day of an unknown address is a day ${zone ? 'in the time zone of the person' : 'in UTC when no time zone is known'}`, async t => {
  const c = await afterResult(t)
  if (zone) {
    const { headers } = await signIn(c.s, 'an@khachhang.vn')
    const set = await c.s.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ zone }) })
    assert.equal(set.status, 200)
  }
  const seen: number[] = []
  for (const [days, time] of [[1, '16:30'], [0, '17:30'], [1, '01:00']] as const) {
    at(c, days, time)
    await c.reply(OTHER)
    seen.push(texts(c.s).length)
  }
  assert.deepEqual(seen, counts)
})
