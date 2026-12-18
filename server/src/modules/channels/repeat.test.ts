import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { REPEAT_WINDOW_MS } from './process.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const AGAIN = NEW.replace('<CAF1a2b3c4d5@', '<CAF1again@')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }

const drain = (s: Setup) => s.platform.outbox.drain()
const items = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'issues')).filter(r => !r.deleted).map(r => r.id).toSorted()
const runCount = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'agentRuns')).length
const comments = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'activity')).filter(r => r.data?.['kind'] === 'comment').length

async function signedIn(s: Setup) {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  return accountId
}

async function say(s: Setup, text: string, id: number) {
  s.telegramCalls.length = 0
  await postUpdate(s, privateMessage(an, { text }, id))
  while (await s.handle.processNext()) {}
  await drain(s)
  return s.telegramCalls.filter(c => c.method === 'sendMessage').map(c => String(c.body['text']))
}

test('the same email sent again within ten minutes joins the first item, starts no run, and the reply says so', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  s.platform.clock.advance(5 * 60_000)

  assert.equal((await sendEmail(s, AGAIN)).status, 202)
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.deepEqual(await items(s, accountId), ['ISS-1'])
  assert.equal(await runCount(s, accountId), 1)
  assert.equal(await comments(s, accountId), 0, 'the repeat adds nothing to the item')
  assert.deepEqual(s.platform.mail.sent.map(m => m.text), ['You already sent this. It is ISS-1 (Rà soát hợp đồng thuê nhà trước thứ Sáu).'])
  const { rows } = await s.platform.db.query<{ status: string; work_item_id: string }>("select status, work_item_id from channels_inbound order by received_at")
  assert.deepEqual(rows.map(r => [r.status, r.work_item_id]), [['processed', 'ISS-1'], ['processed', 'ISS-1']])

  s.platform.clock.advance(REPEAT_WINDOW_MS)
  await sendEmail(s, NEW.replace('<CAF1a2b3c4d5@', '<CAF1later@'))
  while (await s.handle.processNext()) {}
  assert.deepEqual(await items(s, accountId), ['ISS-1', 'ISS-2'], 'after ten minutes the same email is a new request')
})

test('the same Telegram text twice in a row is one request, and the second gets the repeat receipt', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkBot(s, accountId, an)
  await drain(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await say(s, 'Làm báo cáo quý 4', 5001)
  assert.deepEqual(await say(s, 'Làm báo cáo quý 4', 5002), ['You already sent this. It is ISS-1 (Làm báo cáo quý 4).'])
  assert.deepEqual(await items(s, accountId), ['ISS-1'])
  assert.equal(await runCount(s, accountId), 1)
  assert.equal(await comments(s, accountId), 0)
})

test('the same answer to two questions is two answers, not a repeat', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkBot(s, accountId, an)
  await drain(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await say(s, 'Làm báo cáo quý 4', 5101)
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.ask(first, 'Có cần biểu đồ không?')
  await drain(s)
  await say(s, 'Có', 5102)
  const [second] = await computer.claim()
  assert.ok(second)
  await computer.ask(second, 'Có cần bảng không?')
  await drain(s)
  const receipts = await say(s, 'Có', 5103)
  assert.ok(!receipts.some(text => text.startsWith('You already sent this')))
  assert.equal(await runCount(s, accountId), 3)
})
