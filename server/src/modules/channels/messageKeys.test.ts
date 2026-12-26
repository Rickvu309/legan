import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOutbox, MailError, type MailMessage } from '../../platform/index.ts'
import { sha256 } from './crypto.ts'
import { outboxMessages } from '../../platform/testing/index.ts'
import { sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const mail = (from: string, to: string, id: string, headers: string[] = []) => {
  const domain = from.split('@')[1]
  return [`From: <${from}>`, `To: <${to}>`, 'Subject: Hello', `Message-ID: <${id}@${domain}>`, `Authentication-Results: mx.cloudflare.net; dkim=pass header.d=${domain}; dmarc=pass header.from=${domain}`, ...headers, 'Content-Type: text/plain', '', 'Hello', ''].join('\r\n')
}

const answer = (id: string) => mail('an@khachhang.vn', 'task+n@in.legan.app', id, ['In-Reply-To: <mara.quill@northwind.example>'])

function failsOnce(s: Setup) {
  const sent: MailMessage[] = []
  let fails = true
  s.platform.mail.send = async message => {
    if (fails) throw new MailError(500, 'internal_server_error')
    sent.push(message)
  }
  return { sent, works: () => void (fails = false) }
}

test('the answer to an unknown address waits under a new id, and neither its key nor the log names the address, also when sending fails', async t => {
  const s = await setup(t)
  const box = failsOnce(s)
  await sendEmail(s, mail('bao@example.com', 'task@in.legan.app', 'x1'))
  const [waiting] = await outboxMessages(s.platform)
  assert.match(waiting?.key ?? '', /^stranger_\w+$/)
  await s.platform.outbox.drain()
  const failed = s.platform.logs.find(line => line['event'] === 'outbox.handler_failed')
  assert.equal(failed?.['outboxKey'], waiting?.key)
  assert.doesNotMatch(JSON.stringify(s.platform.logs), /example\.com/)
  box.works()
  s.platform.clock.advance(60_000)
  await s.platform.outbox.drain()
  await sendEmail(s, mail('bao@example.com', 'task@in.legan.app', 'x2'))
  await s.platform.outbox.drain()
  assert.deepEqual(box.sent.map(({ to }) => to), ['bao@example.com'])
})

test('an answer that already waits under an older key goes once with the same mail key, and the log does not name its address', async t => {
  const s = await setup(t)
  const box = failsOnce(s)
  const older = 'bao@example.com:1767225600000'
  await s.platform.db.tx(tx => createOutbox(s.platform).add(tx, 'channels.email.stranger', older, { address: 'bao@example.com' }))
  await s.platform.outbox.drain()
  assert.ok(s.platform.logs.some(line => line['event'] === 'outbox.handler_failed' && line['outboxId']))
  box.works()
  s.platform.clock.advance(60_000)
  await s.platform.outbox.drain()
  s.platform.clock.advance(60_000)
  await s.platform.outbox.drain()
  assert.deepEqual(box.sent.map(({ to, idempotencyKey }) => [to, idempotencyKey]), [['bao@example.com', `channels:stranger:${sha256(older)}`]])
  assert.doesNotMatch(JSON.stringify(s.platform.logs), /example\.com/)
})

test('mail that answers a notice Legan does not know is explained once, under a key without its message id', async t => {
  const s = await setup(t)
  await signIn(s, 'an@khachhang.vn')
  await sendEmail(s, answer('n1'), { to: 'task+n@in.legan.app', from: 'an@khachhang.vn' })
  await sendEmail(s, answer('n2'), { to: 'task+n@in.legan.app', from: 'an@khachhang.vn' })
  const told = (await outboxMessages(s.platform)).filter(({ topic }) => topic === 'channels.tell')
  assert.equal(told.length, 1)
  assert.doesNotMatch(told[0]?.key ?? '', /@|quill|northwind/)
})

test('a test platform refuses a message key with an address or words in it', async t => {
  const { platform } = await setup(t)
  for (const key of ['bao@example.com:1', 'Annual report', 'Báo-cáo', '']) await assert.rejects(platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', key, { order: 'none' })), /made of something else/)
  await platform.db.tx(tx => platform.outbox.add(tx, 'note.saved', 'run_01:2026-12-25T09:00:00.000Z', { order: 'none' }))
})
