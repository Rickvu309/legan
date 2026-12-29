import assert from 'node:assert/strict'
import { test } from 'node:test'
import { settleAll } from './testing/chatting.ts'
import { mailing, MINUTE } from './testing/mailing.ts'

type Mailing = Awaited<ReturnType<typeof mailing>>

const OPENS = /\n\nOpen ISS-1 in Legan: \S+$/
const STOPPED = 'Stopped ISS-1 (Hợp đồng thuê). Reply with what to do next.'

const replyTo = (c: Mailing, item = 'ISS-1') => c.s.handle.replyAddress(c.accountId, item)
const told = (c: Mailing) => c.mails.map(mail => mail.text.replace(OPENS, ''))
const stateOf = async (c: Mailing, run: Parameters<Mailing['seen']>[0]) => (await c.seen(run)).state

for (const words of ['Dừng lại', 'Stop', 'dung lai.', 'Stop\n\n-- \nAn', 'Stop\n\nOn Tue, Dec 15, 2026 at 9:12 AM Legan <task@in.legan.app> wrote:\n> Got it.']) test(`${JSON.stringify(words)} as a mail reply stops the work of that issue and is answered once`, async t => {
  const c = await mailing(t)
  const run = await c.started()
  const before = c.mails.length
  await c.post('m2', words, { to: await replyTo(c) })
  await c.computer.claim([])
  await c.s.platform.outbox.drain()
  assert.match(await stateOf(c, run), /^stopp(?:ed|ing)$/)
  assert.deepEqual(told(c).slice(before), [STOPPED])
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
})

test('the messages that wait for the work are stopped with it', async t => {
  const c = await mailing(t)
  const run = await c.started()
  const to = await replyTo(c)
  await c.post('m2', 'Thêm mục tiền cọc.', { to })
  await c.post('m3', 'Stop', { to })
  assert.equal(told(c).at(-1), STOPPED)
  const before = c.mails.length
  assert.equal((await c.computer.events(run, [{ seq: 1, type: 'stopped' }])).status, 200)
  await settleAll(c.s)
  assert.equal(await stateOf(c, run), 'stopped')
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
  assert.equal(c.mails.length, before)
})

test('on an issue that is private meanwhile, stop is told without its name, and thanks stays without an answer', async t => {
  const c = await mailing(t)
  const run = await c.started()
  const to = await replyTo(c)
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  const before = c.mails.length
  await c.post('m2', 'Thanks!', { to })
  assert.equal(c.mails.length, before)
  await c.post('m3', 'Xong chưa?', { to })
  await c.post('m4', 'Stop', { to })
  assert.match(await stateOf(c, run), /^stopp(?:ed|ing)$/)
  assert.deepEqual(c.mails.slice(before).map(mail => mail.text.split('\n')[0]), ['Legan has not finished your request yet. Open Legan to see it.', 'Stopped the work on one of your issues. Open Legan to see it.'])
})

test('a mail that says stop leaves the work of another issue alone', async t => {
  const c = await mailing(t)
  const run = await c.started()
  await c.post('other', 'Soạn thư mời.', { subject: 'Thư mời' })
  await c.post('m2', 'Stop', { to: await replyTo(c, 'ISS-2') })
  assert.match(told(c).at(-1) ?? '', /^Stopped ISS-2 \(Thư mời\)\./)
  assert.equal(await stateOf(c, run), 'running')
  await c.finish(run)
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
})

test('stop with more words, and stop when nothing runs, stay requests', async t => {
  const c = await mailing(t)
  const run = await c.started()
  const to = await replyTo(c)
  await c.post('m2', 'Stop at clause 4.', { to })
  assert.equal(await stateOf(c, run), 'running')
  await c.finish(run)
  const next = await c.claimed()
  assert.equal((await c.seen(next)).message, 'Stop at clause 4.')
  await c.finish(next)
  await c.post('m3', 'Stop', { to })
  assert.equal((await c.seen(await c.claimed())).message, 'Stop')
})

test('stop in answer to a question is the answer', async t => {
  const c = await mailing(t)
  await c.computer.ask(await c.started(), 'Mức cọc 10% được chưa?')
  await c.s.platform.outbox.drain()
  const question = c.mails.at(-1)
  await c.post('m2', 'Stop', { to: question?.replyTo, answers: question?.headers?.['Message-ID'] })
  assert.equal((await c.seen(await c.claimed())).message, 'Stop')
})

test('the next request after a stop starts, and the same stop a minute later stops it too', async t => {
  const c = await mailing(t)
  await c.post('m1', 'Rà soát hợp đồng thuê.', { subject: 'Hợp đồng thuê' })
  const to = await replyTo(c)
  await c.post('m2', 'Stop', { to })
  assert.deepEqual((await c.computer.claim()).map(run => run.id), [])
  await c.post('m3', 'Thêm mục tiền cọc.', { to })
  const next = await c.claimed()
  assert.match((await c.seen(next)).message, /Thêm mục tiền cọc\./)
  c.clock.advance(MINUTE)
  await c.post('m4', 'Stop', { to })
  assert.match(await stateOf(c, next), /^stopp(?:ed|ing)$/)
  assert.equal(told(c).at(-1), STOPPED)
})

test('stop by mail ends work that was asked for in Telegram, and Telegram hears of it', async t => {
  const c = await mailing(t)
  await c.write('Soạn hợp đồng thuê')
  c.s.telegramCalls.length = 0
  await c.post('m1', 'Stop', { to: await replyTo(c) })
  assert.deepEqual((await c.computer.claim()).map(run => run.id), [])
  assert.equal(told(c).at(-1), 'Stopped ISS-1 (Soạn hợp đồng thuê). Reply with what to do next.')
  assert.match(JSON.stringify(c.s.telegramCalls), /The work on ISS-1 .* was stopped\./)
})
