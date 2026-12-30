import assert from 'node:assert/strict'
import { test } from 'node:test'
import { settleAll } from './testing/chatting.ts'
import { arrives, idOf, mailing, MINUTE } from './testing/mailing.ts'
import { sendEmail } from './testing/support.ts'

type Mailing = Awaited<ReturnType<typeof mailing>>

const OPENS = /\n\nOpen ISS-1 in Legan: \S+$/
const STOPPED = 'Stopped ISS-1 (Hợp đồng thuê). Reply with what to do next.'
const NOTHING = 'Nothing you started is running on ISS-1 (Hợp đồng thuê). Reply with what to do next.'
const STOPS = /^stopp(?:ed|ing)$/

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

test('stop with more words stays a request', async t => {
  const c = await mailing(t)
  const run = await c.started()
  await c.post('m2', 'Stop at clause 4.', { to: await replyTo(c) })
  assert.equal(await stateOf(c, run), 'running')
  await c.finish(run)
  assert.equal((await c.seen(await c.claimed())).message, 'Stop at clause 4.')
})

test('stop by mail when nothing runs starts nothing and says so, each time', async t => {
  const c = await mailing(t)
  await c.finish(await c.started())
  const before = c.mails.length
  const to = await replyTo(c)
  await c.post('m2', 'Stop', { to })
  await c.post('m3', 'Stop', { to })
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
  assert.deepEqual(told(c).slice(before), [NOTHING, NOTHING])
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  await c.post('m4', 'Stop', { to })
  assert.equal(c.mails.at(-1)?.text.split('\n')[0], 'Nothing you started is running on one of your issues. Open Legan to see it.')
})

test('a second stop by mail while the work is still stopping is not told that nothing is running', async t => {
  const c = await mailing(t)
  const run = await c.started()
  const to = await replyTo(c)
  await c.post('m2', 'Stop', { to })
  assert.equal(await stateOf(c, run), 'stopping')
  const before = c.mails.length
  await c.post('m3', 'Stop', { to })
  assert.deepEqual(told(c).slice(before), [STOPPED])
  assert.equal(await stateOf(c, run), 'stopping')
  await c.computer.events(run, [{ seq: 1, type: 'stopped' }])
  await settleAll(c.s)
  assert.equal(c.mails.length, before + 1)
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
})

test('the same stop sent again by mail once the work has stopped starts nothing', async t => {
  const c = await mailing(t)
  const run = await c.started()
  await c.post('m2', 'Stop', { to: await replyTo(c) })
  await c.computer.events(run, [{ seq: 1, type: 'stopped' }])
  await settleAll(c.s)
  c.clock.advance(MINUTE)
  await c.post('m3', 'Stop', { to: await replyTo(c) })
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
  assert.equal(told(c).at(-1), NOTHING)
})

test('stop by mail with the logo of a signature stops the work', async t => {
  const c = await mailing(t)
  const run = await c.started()
  const to = String(await replyTo(c))
  const raw = [
    'Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=khachhang.vn', 'From: An <an@khachhang.vn>', `To: ${to}`, 'Subject: Re: Hợp đồng thuê', 'Message-ID: <logo@khachhang.vn>', 'MIME-Version: 1.0',
    'Content-Type: multipart/related; boundary=b', '', '--b', 'Content-Type: text/plain; charset=utf-8', '', 'Stop\r\n\r\n-- \r\nAn\r\n[cid:logo1]',
    '--b', 'Content-Type: image/png', 'Content-ID: <logo1>', 'Content-Disposition: inline; filename="image001.png"', 'Content-Transfer-Encoding: base64', '', 'iVBORw0KGgo=', '--b--', '',
  ].join('\r\n')
  await sendEmail(c.s, Buffer.from(raw), { to, from: 'an@khachhang.vn' })
  await settleAll(c.s)
  assert.match(await stateOf(c, run), STOPS)
})

test('stop with a file that was attached stays a request', async t => {
  const c = await mailing(t)
  const run = await c.started()
  await c.post('m2', 'Stop', { to: await replyTo(c), file: 'coc.txt' })
  assert.equal(await stateOf(c, run), 'running')
})

for (const words of ['Please stop', 'Stop now', 'Dừng lại nhé', 'Xin dừng lại', 'Stop\nThanks', '/stop', '/stop please']) test(`${JSON.stringify(words)} by mail stops the work`, async t => {
  const c = await mailing(t)
  const run = await c.started()
  await c.post('m2', words, { to: await replyTo(c) })
  assert.match(await stateOf(c, run), STOPS)
})

for (const words of ['Please stop', 'Stop now', 'Dừng lại nhé']) test(`${JSON.stringify(words)} in Telegram stops the work`, async t => {
  const c = await mailing(t)
  await c.write('Soạn hợp đồng thuê')
  const run = await c.claimed()
  await c.write(words)
  assert.match(await stateOf(c, run), STOPS)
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

const remove = (c: Mailing) => c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'gone', collection: 'issues', id: 'ISS-1', op: 'delete' }])
const live = async (c: Mailing) => (await c.s.records.list(c.accountId, 'issues')).filter(item => !item.deleted).map(item => item.id)
const GONE = 'The issue was deleted. Legan stops any work you started there before your message.'

for (const [what, mail] of [
  ['Legan’s mail', async (c: Mailing) => ({ to: await replyTo(c) })],
  ['the person’s own mail', async () => ({ answers: idOf('m1') })],
] as const) test(`stop in answer to ${what} about an issue that was deleted starts nothing, makes no issue and says so once`, async t => {
  const c = await mailing(t)
  await c.finish(await c.started())
  const how = await mail(c)
  await remove(c)
  const before = c.mails.length
  await c.post('m2', 'Stop', how)
  await settleAll(c.s)
  assert.deepEqual(c.mails.slice(before).map(one => [one.to, one.text]), [['an@khachhang.vn', GONE]])
  assert.deepEqual([await live(c), await c.computer.claim()], [[], []])
})

test('stop in answer to a deleted issue whose work still runs stops that work', async t => {
  const c = await mailing(t)
  const run = await c.started()
  const to = await replyTo(c)
  await remove(c)
  await settleAll(c.s)
  const before = c.mails.length
  await c.post('m2', 'Stop', { to })
  assert.match(await stateOf(c, run), STOPS)
  await c.computer.events(run, [{ seq: 1, type: 'stopped' }])
  await settleAll(c.s)
  assert.deepEqual(c.mails.slice(before).map(one => one.text), [GONE])
  assert.deepEqual([await live(c), await c.computer.claim()], [[], []])
})

test('stop in a new mail that answers nothing stays a new request', async t => {
  const c = await mailing(t)
  await c.post('m1', 'Stop', { subject: 'Stop' })
  assert.deepEqual(await live(c), ['ISS-1'])
})

const asked = async (c: Mailing, run: Parameters<Mailing['seen']>[0]) => (await c.seen(run)).message

async function unread(c: Mailing, name: string, text: string, to: string) {
  await arrives(c.s, name, text, { to })
  await c.s.platform.db.query("update channels_inbound set attempts = 1, claimed_until = $1 where status = 'accepted'", [new Date(c.clock.now().getTime() + MINUTE)])
}

async function readAgain(c: Mailing) {
  c.clock.advance(2 * MINUTE)
  await c.computer.claim([])
  await settleAll(c.s)
}

test('stop also ends an earlier mail to the issue that is still to be read, and its words stay in the issue', async t => {
  const c = await mailing(t)
  await c.finish(await c.started())
  const to = await replyTo(c)
  await unread(c, 'm2', 'Thêm mục tiền cọc.', to)
  const before = c.mails.length
  await c.post('m3', 'Stop', { to })
  await readAgain(c)
  assert.deepEqual(told(c).slice(before), [STOPPED])
  assert.deepEqual((await c.computer.claim()).map(run => run.id), [])
  assert.match(JSON.stringify(await c.s.records.list(c.accountId, 'activity')), /Thêm mục tiền cọc/)
  await c.post('m4', 'Thêm mục tiền cọc.', { to })
  assert.equal(await asked(c, await c.claimed()), 'Thêm mục tiền cọc.')
})

test('stop leaves a mail to another issue, a new mail and a later mail that are still to be read', async t => {
  const c = await mailing(t)
  await c.finish(await c.started())
  await c.post('n1', 'Soạn thư mời.', { subject: 'Thư mời' })
  await c.finish(await c.claimed())
  await unread(c, 'm2', 'Thêm ngày.', await replyTo(c, 'ISS-2'))
  await unread(c, 'n2', 'Viết biên bản.', 'task@in.legan.app')
  await c.post('m3', 'Stop', { to: await replyTo(c) })
  await c.post('m4', 'Thêm mục tiền cọc.', { to: await replyTo(c) })
  const later = await c.claimed()
  assert.equal(await asked(c, later), 'Thêm mục tiền cọc.')
  await c.finish(later)
  await readAgain(c)
  assert.deepEqual((await Promise.all((await c.computer.claim()).map(async run => (await c.seen(run)).issueId))).toSorted(), ['ISS-2', 'ISS-3'])
})

test('a mail that stop ended while it was still to be read makes no issue when its issue was deleted', async t => {
  const c = await mailing(t)
  await c.finish(await c.started())
  const to = await replyTo(c)
  await unread(c, 'm2', 'Thêm mục tiền cọc.', to)
  await remove(c)
  await c.post('m3', 'Stop', { to })
  await readAgain(c)
  assert.deepEqual([await live(c), (await c.computer.claim()).map(run => run.id)], [[], []])
})

async function stopHeldUp(c: Mailing) {
  await c.finish(await c.started())
  const to = await replyTo(c)
  c.clock.advance(1000)
  await arrives(c.s, 'm2', 'Stop', { to })
  assert.ok(await c.s.handle.claimNextInbound())
  c.clock.advance(1000)
  await c.post('m3', 'Thêm mục tiền cọc.', { to })
  return c.claimed()
}

async function twoMinutesLater(c: Mailing, run: Awaited<ReturnType<Mailing['claimed']>>) {
  for (const _ of [1, 2]) {
    c.clock.advance(MINUTE)
    await c.computer.claim([run.id])
  }
  await settleAll(c.s)
}

test('a stop that is read late leaves the work that a newer mail started, and says that Legan works on it', async t => {
  const c = await mailing(t)
  const run = await stopHeldUp(c)
  const before = c.mails.length
  await twoMinutesLater(c, run)
  assert.equal(await stateOf(c, run), 'running')
  assert.deepEqual(told(c).slice(before), ['Legan is still working on ISS-1 (Hợp đồng thuê).'])
})

async function heldUpAfter(c: Mailing, first: Awaited<ReturnType<Mailing['claimed']>>, goesOn: (to: string) => Promise<unknown>) {
  const to = await replyTo(c)
  c.clock.advance(1000)
  await arrives(c.s, 'm2', 'Stop', { to })
  assert.ok(await c.s.handle.claimNextInbound())
  c.clock.advance(1000)
  await goesOn(to)
  const run = await c.claimed()
  assert.notEqual(run.id, first.id)
  const before = c.mails.length
  await twoMinutesLater(c, run)
  return { state: await stateOf(c, run), told: told(c).slice(before) }
}

const GOES_ON = { state: 'running', told: ['Legan is still working on ISS-1 (Hợp đồng thuê).'] }

test('a stop that is read late leaves the work that a newer mail took on with its answer', async t => {
  const c = await mailing(t)
  const first = await c.started()
  await c.computer.ask(first, 'Khoản nào?')
  await settleAll(c.s)
  assert.deepEqual(await heldUpAfter(c, first, to => c.post('m3', 'Khoản 4.', { to })), GOES_ON)
})

test('a stop that is read late leaves the work that the person tried again after it', async t => {
  const c = await mailing(t)
  const first = await c.started()
  await c.computer.fail(first, 'The disk is full.')
  await settleAll(c.s)
  assert.deepEqual(await heldUpAfter(c, first, () => c.s.runs.rerun(c.accountId, first.id as Parameters<typeof c.s.runs.rerun>[1])), GOES_ON)
})

test('a stop ends work that the person’s answer took on before it', async t => {
  const c = await mailing(t)
  const first = await c.started()
  await c.computer.ask(first, 'Khoản nào?')
  await settleAll(c.s)
  const to = await replyTo(c)
  await c.post('m2', 'Khoản 4.', { to })
  const run = await c.claimed()
  await c.post('m3', 'Stop', { to })
  assert.match(await stateOf(c, run), STOPS)
  assert.equal(told(c).at(-1), STOPPED)
})

test('a stop that is read late about an issue deleted meanwhile leaves the work that a newer mail started, and names only the work before it', async t => {
  const c = await mailing(t)
  const run = await stopHeldUp(c)
  await remove(c)
  const before = c.mails.length
  await twoMinutesLater(c, run)
  assert.equal(await stateOf(c, run), 'running')
  assert.deepEqual(told(c).slice(before), [GONE])
  assert.deepEqual(await live(c), [])
})

test('a stop that is read late is no answer to a question of work that a newer mail started', async t => {
  const c = await mailing(t)
  const run = await stopHeldUp(c)
  await c.computer.ask(run, 'Khoản nào?')
  await twoMinutesLater(c, run)
  assert.equal(await stateOf(c, run), 'waiting_input')
  assert.deepEqual((await c.computer.claim()).map(next => next.id), [])
})

test('a stop that waits for its hour leaves work on the issue that began in the app meanwhile', async t => {
  const c = await mailing(t, { perHour: { work: 1, chat: 60 } })
  const first = await c.started()
  c.clock.advance(1000)
  await c.post('m2', 'Stop', { to: await replyTo(c) })
  await c.finish(first)
  c.clock.advance(1000)
  await c.s.runs.start(c.accountId, { sessionId: 'ses-app', agent: 'claude', issueId: 'ISS-1', title: 'Hợp đồng thuê', message: 'Kiểm tra khoản 4.' })
  const run = await c.claimed()
  for (let minute = 0; minute < 61; minute++) {
    c.clock.advance(MINUTE)
    await c.computer.claim([run.id])
  }
  await settleAll(c.s)
  assert.equal(await stateOf(c, run), 'running')
  assert.equal(told(c).at(-1), 'Legan is still working on ISS-1 (Hợp đồng thuê).')
})

test('stop by mail stops work on the issue that the person began in the app before it', async t => {
  const c = await mailing(t)
  await c.finish(await c.started())
  c.clock.advance(1000)
  await c.s.runs.start(c.accountId, { sessionId: 'ses-app', agent: 'claude', issueId: 'ISS-1', title: 'Hợp đồng thuê', message: 'Kiểm tra khoản 4.' })
  const run = await c.claimed()
  c.clock.advance(1000)
  await c.post('m2', 'Stop', { to: await replyTo(c) })
  assert.match(await stateOf(c, run), STOPS)
  assert.equal(told(c).at(-1), STOPPED)
})
