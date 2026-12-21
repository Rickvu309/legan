import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }

const drain = (s: Setup) => s.platform.outbox.drain()
const delivered = async (s: Setup, accountId: AccountId) =>
  (await s.records.list<string>(accountId, 'activity')).filter(r => r.id.startsWith('act-reply-')).map(r => ({ issue: r.data?.['issue'], kind: r.data?.['kind'], text: r.data?.['text'], attach: ((r.data?.['attach'] ?? []) as Array<{ name: string }>).map(a => a.name), delivery: r.data?.['delivery'] }))

async function telegramItem(s: Setup) {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  await drain(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo quý 4' }, 6001))
  await s.handle.processNext()
  await drain(s)
  const [spec] = await computer.claim()
  assert.ok(spec)
  return { accountId, computer, spec }
}

test('a result sent by email is recorded on the item with its files, once', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await s.handle.processNext()
  const [spec] = await computer.claim()
  assert.ok(spec)
  await computer.finish(spec, 'Xong.', [{ path: 'ghi-chu.txt', content: 'ghi chú' }])
  await drain(s)
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${spec.id}:again`, { runId: spec.id, accountId }))
  await drain(s)
  assert.deepEqual(await delivered(s, accountId), [
    { issue: 'ISS-1', kind: 'event', text: 'Sent the result by email.', attach: ['ghi-chu.txt'], delivery: { channel: 'email', what: 'result', outcome: 'sent', reason: null } },
  ])
})

test('a question sent on Telegram is recorded, and a result that cannot go because the bot was disconnected says why', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await telegramItem(s)
  await computer.ask(spec, 'Năm nào?')
  await drain(s)
  await postUpdate(s, privateMessage(an, { text: 'Năm 2026' }, 6002))
  await s.handle.processNext()
  const [next] = await computer.claim()
  assert.ok(next)
  assert.equal(await s.handle.disconnectTelegram(accountId), true)
  await computer.finish(next, 'Xong.')
  await drain(s)
  assert.deepEqual((await delivered(s, accountId)).map(d => [d.text, d.delivery]).toSorted(), [
    ['Could not send the result on Telegram because Telegram is not connected to Legan.', { channel: 'telegram', what: 'result', outcome: 'not_sent', reason: 'not_connected' }],
    ['Sent Legan’s question on Telegram.', { channel: 'telegram', what: 'question', outcome: 'sent', reason: null }],
  ])
})

test('a reply Telegram refuses, and one whose send was cut off, each say so', async t => {
  const s = await setup(t)
  const { accountId, computer, spec } = await telegramItem(s)
  await computer.finish(spec, 'Xong.')
  s.telegramAnswer.next = () => ({ status: 400, body: { ok: false, error_code: 400, description: 'Bad Request' } })
  await drain(s)
  await postUpdate(s, privateMessage(an, { text: 'Thêm phần chi phí' }, 6003))
  await s.handle.processNext()
  await drain(s)
  const [next] = await computer.claim()
  assert.ok(next)
  await computer.finish(next, 'Đã thêm.')
  s.telegramAnswer.next = () => ({ status: 500, body: { ok: false, error_code: 500, description: 'Internal' } })
  await drain(s)
  assert.deepEqual((await delivered(s, accountId)).map(d => d.text).toSorted(), [
    'Could not send the result on Telegram because Telegram refused it.',
    'Legan lost contact with Telegram while sending the result, so it may not have arrived.',
  ])
})
