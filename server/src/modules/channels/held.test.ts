import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const AUTO = fixture('3-auto-reply.eml')
const DAY = 24 * 60 * 60_000
const SUBJECT = 'Rà soát hợp đồng thuê nhà trước thứ Sáu'

let next = 0
const from = (address: string, raw = NEW) => raw.replace('<CAF1a2b3c4d5@', `<m${++next}@`).replace('<an@khachhang.vn>', `<${address}>`)
const failing = (raw: string) => raw.replace('dmarc=pass header.from=khachhang.vn policy.dmarc=reject', 'dmarc=fail header.from=khachhang.vn')
const drain = (s: Setup) => s.platform.outbox.drain()
const strangerReplies = (s: Setup) => s.platform.mail.sent.filter(m => m.subject === 'Legan did not take your request')

async function owner(s: Setup) {
  const signed = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  return signed
}

async function itemAddress(s: Setup, accountId: Parameters<Setup['handle']['replyAddress']>[0]) {
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  await drain(s)
  return s.handle.replyAddress(accountId, 'ISS-1')
}

test('a real stranger writing to the shared address gets one short reply a day that names no account and quotes nothing', async t => {
  const s = await setup(t)
  await owner(s)
  await sendEmail(s, from('ban@khachhang.vn'))
  await drain(s)
  const [reply] = strangerReplies(s)
  assert.equal(reply?.to, 'ban@khachhang.vn')
  assert.equal(reply?.text, 'Legan takes requests by mail only from addresses that a Legan account allows. If you have an account, add this address in Legan under Bot settings, Email, then send your request again.\n\nOpen Email: https://legan.test/app/bot/email')
  assert.ok(!reply?.text.includes('hợp đồng') && !reply?.subject.includes('hợp đồng'))
  assert.ok(!String(reply?.idempotencyKey).includes('ban@'))

  s.platform.clock.advance(DAY - 60_000)
  await sendEmail(s, from('ban@khachhang.vn'))
  await drain(s)
  assert.equal(strangerReplies(s).length, 1, 'no second reply within the day')
  s.platform.clock.advance(120_000)
  await sendEmail(s, from('ban@khachhang.vn'))
  await drain(s)
  assert.equal(strangerReplies(s).length, 2)
})

test('a stranger whose mail fails DMARC, an auto-reply, list mail and a null return path get no reply', async t => {
  const s = await setup(t)
  await owner(s)
  await sendEmail(s, failing(from('gia@khachhang.vn')))
  await sendEmail(s, from('robot@khachhang.vn', AUTO), { to: 'task@in.legan.app' })
  await sendEmail(s, from('tin@khachhang.vn').replace(/^Subject:/m, 'List-Unsubscribe: <mailto:off@khachhang.vn>\r\nSubject:'))
  await sendEmail(s, from('tra@khachhang.vn').replace(/^Subject:/m, 'Return-Path: <>\r\nSubject:'))
  await drain(s)
  assert.deepEqual(strangerReplies(s), [])
})

test('the account sees held mail it can be tied to, never a body, and can start allowing the sender', async t => {
  const s = await setup(t)
  const { accountId, headers } = await owner(s)
  const other = await signIn(s, 'binh@khachhang.vn')
  const address = await itemAddress(s, accountId)
  await sendEmail(s, from('dong.nghiep@khachhang.vn'), { to: address })
  await sendEmail(s, failing(from('an@khachhang.vn')))
  await sendEmail(s, from('la@khachhang.vn'))
  await drain(s)

  const list = await s.app.request('/api/channels/email/held', { headers })
  assert.equal(list.status, 200)
  const { held } = (await list.json()) as { held: Array<Record<string, unknown>> }
  assert.deepEqual(held.map(h => [(h['from'] as { address: string }).address, h['subject'], h['reason']]).toSorted(), [
    ['an@khachhang.vn', SUBJECT, 'dmarc'],
    ['dong.nghiep@khachhang.vn', SUBJECT, 'unknown_sender'],
  ])
  assert.ok(held.every(h => Object.keys(h).toSorted().join() === 'at,from,id,reason,subject'))
  assert.ok(!JSON.stringify(held).includes('Vui lòng'), 'no body text leaves the server')

  const theirs = await s.app.request('/api/channels/email/held', { headers: other.headers })
  assert.deepEqual(((await theirs.json()) as { held: unknown[] }).held, [])

  const stranger = held.find(h => h['reason'] === 'unknown_sender')
  const spoof = held.find(h => h['reason'] === 'dmarc')
  const post = (id: unknown, as = headers) => s.app.request(`/api/channels/email/held/${String(id)}/allow`, { method: 'POST', headers: as })
  assert.equal((await post(stranger?.['id'], other.headers)).status, 404)
  assert.equal((await post(spoof?.['id'])).status, 404)
  const allowed = await post(stranger?.['id'])
  assert.equal(allowed.status, 201)
  const { sender } = (await allowed.json()) as { sender: { address: string; status: string; verifyAddress: string } }
  assert.deepEqual([sender.address, sender.status], ['dong.nghiep@khachhang.vn', 'pending'])
  assert.match(sender.verifyAddress, /^task\+v-[a-z2-7]+@in\.legan\.app$/)
})
