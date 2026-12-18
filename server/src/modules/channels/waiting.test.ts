import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import type { RunView } from '../runs/index.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const REPLY = fixture('2-reply.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const NO_COMPUTER = 'No computer is connected to Legan yet, so it starts by itself once you connect one in Settings, Computers.'
const ALL_OFFLINE = 'None of your computers is online right now, so it starts by itself as soon as one is back online.'
const OFFLINE_AFTER = 60_000
const open = (id: string) => `\n\nOpen ${id} in Legan: https://legan.test/an-legal/issue/${id}`

const drain = (s: Setup) => s.platform.outbox.drain()
const texts = (s: Setup) => s.telegramCalls.filter(c => c.method === 'sendMessage').map(c => String(c.body['text']))
const onlyRun = async (s: Setup, accountId: AccountId) => {
  const [record] = await s.records.list(accountId, 'agentRuns')
  return (await s.runs.get(accountId, record?.id as RunView['id'])) as RunView
}

async function account(s: Setup) {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  return accountId
}

async function telegram(s: Setup, accountId: AccountId) {
  await linkBot(s, accountId, an)
  await drain(s)
  s.telegramCalls.length = 0
}

async function offlineComputer(s: Setup, accountId: AccountId) {
  const computer = await runner(s, accountId)
  await computer.claim()
  s.platform.clock.advance(OFFLINE_AFTER)
  return computer
}

async function deliver(s: Setup, update: unknown) {
  await postUpdate(s, update)
  while (await s.handle.processNext()) {}
  await drain(s)
}

test('Telegram with no computer: one message says it is saved and starts by itself, a redelivery and a restart send nothing more, and the result still comes back', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const update = privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 701)
  await deliver(s, update)
  assert.deepEqual(texts(s), [`Got it. This is a new task, ISS-1 (Làm báo cáo tháng 12). ${NO_COMPUTER}`])
  const waiting = await onlyRun(s, accountId)
  assert.deepEqual([waiting.state, waiting.queuedCause], ['queued', 'no_computer'])
  assert.match(waiting.queuedReason ?? '', /No computer is connected yet/)
  const record = (await s.records.get(accountId, 'agentRuns', waiting.id))?.data
  assert.deepEqual([record?.['queuedCause'], record?.['queuedReason']], ['no_computer', waiting.queuedReason])

  await deliver(s, update)
  const { rows } = await s.platform.db.query<{ outcome: unknown }>('select outcome from channels_inbound')
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'channels.notice', 'restarted', rows[0]?.outcome))
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  await drain(s)
  assert.equal(texts(s).length, 1)

  const computer = await runner(s, accountId)
  const [spec] = await computer.claim()
  assert.equal(spec?.id, waiting.id)
  await computer.finish(spec as never, 'Báo cáo xong.')
  await drain(s)
  assert.deepEqual(texts(s).slice(1), ['Báo cáo xong.'])
})

test('the waiting message names the menu, Settings, Computers, and links to the workspace’s Computers page on both channels', async t => {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const made = await s.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'An Legal', slug: 'an-legal' }) })
  assert.equal(made.status, 201)
  s.platform.mail.sent.length = 0
  const add = `${NO_COMPUTER}\n\nAdd a computer: https://legan.test/an-legal/settings/agents/computer`
  await telegram(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 731))
  assert.deepEqual(texts(s), [`Got it. This is a new task, ISS-1 (Làm báo cáo tháng 12). ${add}${open('ISS-1')}`])
  assert.equal((await onlyRun(s, accountId)).queuedReason, 'No computer is connected yet. Connect one in Settings, Computers, and the work begins.')

  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.equal(s.platform.mail.sent.at(-1)?.text, `Legan saved your request as work item ISS-2 (Rà soát hợp đồng thuê nhà trước thứ Sáu). ${add}${open('ISS-2')}`)
})

test('email with no computer: one reply in the same thread, and the same email again sends nothing', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.equal(s.platform.mail.sent.length, 1)
  const [notice] = s.platform.mail.sent
  assert.equal(notice?.text, `Legan saved your request as work item ISS-1 (Rà soát hợp đồng thuê nhà trước thứ Sáu). ${NO_COMPUTER}`)
  assert.equal(notice?.subject, 'Re: Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.equal(notice?.headers?.['In-Reply-To'], '<CAF1a2b3c4d5@mail.khachhang.vn>')
  assert.equal((await onlyRun(s, accountId)).queuedCause, 'no_computer')
  assert.equal((await sendEmail(s, NEW)).status, 200)
  while (await s.handle.processNext()) {}
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  await drain(s)
  assert.equal(s.platform.mail.sent.length, 1)
})

test('a computer that is paired but offline reads differently: turn one on, not connect one', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await offlineComputer(s, accountId)
  await telegram(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Soạn thư mời họp' }, 711))
  assert.deepEqual(texts(s), [`Got it. This is a new task, ISS-1 (Soạn thư mời họp). ${ALL_OFFLINE}`])
  assert.equal((await onlyRun(s, accountId)).queuedCause, 'all_offline')

  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text), [`Legan saved your request as work item ISS-2 (Rà soát hợp đồng thuê nhà trước thứ Sáu). ${ALL_OFFLINE}`])
})

test('follow-ups on a waiting item are saved with a short receipt on Telegram and by email, never the notice again', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  await deliver(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 721))
  await deliver(s, privateMessage(an, { text: 'Thêm phần chi phí' }, 722))
  await deliver(s, privateMessage(an, { text: 'Và phần doanh thu' }, 723))
  const receipt = 'Your message is saved on ISS-1 (Làm báo cáo tháng 12), which has not started yet. When its current request is done, reply again and Legan will act on this message. To make this a new task instead, send /new and your request.'
  assert.deepEqual(texts(s), [`Got it. This is a new task, ISS-1 (Làm báo cáo tháng 12). ${NO_COMPUTER}`, receipt, receipt])
  assert.equal((await s.records.list(accountId, 'agentRuns')).length, 1)

  await sendEmail(s, NEW)
  while (await s.handle.processNext()) {}
  await drain(s)
  const address = await s.handle.replyAddress(accountId, 'ISS-2')
  await sendEmail(s, REPLY.replace('task+w-7kq2xz9mpa@in.legan.app', address), { to: address })
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text.split('.')[0]), ['Legan saved your request as work item ISS-2 (Rà soát hợp đồng thuê nhà trước thứ Sáu)', 'Your message is saved on ISS-2 (Rà soát hợp đồng thuê nhà trước thứ Sáu), which has not started yet'])
})

test('a request taken while a computer looked online gets one late message when that computer turns out to be offline', async t => {
  const s = await setup(t)
  const accountId = await account(s)
  await telegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await deliver(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 731))
  assert.deepEqual(texts(s), ['Got it. This is a new task, ISS-1 (Làm báo cáo tháng 12), and Legan is working on it.'])
  s.platform.clock.advance(OFFLINE_AFTER)
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  await drain(s)
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  await drain(s)
  assert.deepEqual(texts(s).slice(1), [`ISS-1 (Làm báo cáo tháng 12) has not started yet. ${ALL_OFFLINE}`])
  const [spec] = await computer.claim()
  await computer.finish(spec as never, 'Báo cáo xong.')
  await drain(s)
  assert.deepEqual(texts(s).slice(2), ['Báo cáo xong.'])
})
