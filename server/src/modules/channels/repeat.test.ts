import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { markRun } from '../runs/testing/chosen.ts'
import { newestInChat, REPEAT_WINDOW_MS } from './process.ts'
import { account, fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const AGAIN = NEW.replace('<CAF1a2b3c4d5@', '<CAF1again@')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }

const drain = (s: Setup) => s.platform.outbox.drain()
const items = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'issues')).filter(r => !r.deleted).map(r => r.id).toSorted()
const runCount = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'agentRuns')).length
const comments = async (s: Setup, accountId: AccountId) => (await s.records.list<string>(accountId, 'activity')).filter(r => r.data?.['kind'] === 'comment').length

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

const csvMail = (messageId: string, csv: string) =>
  [
    'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn header.s=s1 header.b=abc; spf=pass smtp.mailfrom=an@khachhang.vn; dmarc=pass header.from=khachhang.vn policy.dmarc=reject',
    'From: An <an@khachhang.vn>',
    'To: task@in.legan.app',
    'Subject: Doanh thu quý 4',
    'Date: Tue, 15 Dec 2026 09:12:00 +0700',
    `Message-ID: <${messageId}@mail.khachhang.vn>`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    'Tổng hợp giúp tôi file này.',
    '--b1',
    'Content-Type: text/csv; name="report.csv"',
    'Content-Disposition: attachment; filename="report.csv"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(csv).toString('base64'),
    '--b1--',
    '',
  ].join('\r\n')

async function inputText(s: Setup, accountId: AccountId, fileId: string) {
  const opened = await s.files.open(accountId, fileId as never)
  assert.ok(opened)
  const chunks: Buffer[] = []
  for await (const chunk of opened.stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString()
}

test('a corrected file with the same name, size and words is new work, and its run gets the corrected file', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, csvMail('CSV1', 'quy,doanh thu\nQ4,1200\n'))
  while (await s.handle.processNext()) {}
  await drain(s)
  const [first] = await computer.claim()
  assert.ok(first)
  s.platform.clock.advance(2 * 60_000)

  await sendEmail(s, csvMail('CSV2', 'quy,doanh thu\nQ4,1300\n'))
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.equal(await runCount(s, accountId), 2)
  const [second] = await computer.claim([first.id])
  assert.ok(second)
  const csv = second.inputs.find(i => i.path.endsWith('report.csv'))
  assert.ok(csv)
  assert.equal(await inputText(s, accountId, csv.fileId), 'quy,doanh thu\nQ4,1300\n')
})

test('the same file sent twice to the same place within ten minutes is answered once', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, csvMail('CSV1', 'quy,doanh thu\nQ4,1200\n'))
  while (await s.handle.processNext()) {}
  await drain(s)
  s.platform.clock.advance(2 * 60_000)
  await sendEmail(s, csvMail('CSV2', 'quy,doanh thu\nQ4,1200\n'))
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.deepEqual(await items(s, accountId), ['ISS-1'])
  assert.equal(await runCount(s, accountId), 1)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text), ['You already sent this. It is ISS-1 (Doanh thu quý 4).'])
})

test('the same reply to two different tasks reaches each task and starts a run on each', async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  await linkBot(s, accountId, an)
  await drain(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await say(s, 'Làm báo cáo quý 4', 5201)
  await say(s, '/new Soạn slide giới thiệu', 5202)
  const started = await computer.claim()
  assert.equal(started.length, 2)
  for (const run of started) await computer.finish(run, 'Xong. Gửi luôn nhé?')
  await drain(s)
  const lastSent = async (item: string) =>
    Number((await s.platform.db.query<{ telegram_message_id: string }>('select telegram_message_id from channels_outbound where work_item_id = $1 order by telegram_message_id desc limit 1', [item])).rows[0]?.telegram_message_id)
  const [toFirst, toSecond] = [await lastSent('ISS-1'), await lastSent('ISS-2')]

  const reply = async (messageId: number, id: number) => {
    s.telegramCalls.length = 0
    await postUpdate(s, privateMessage(an, { text: 'Yes, go ahead.', reply_to_message: { message_id: messageId } }, id))
    while (await s.handle.processNext()) {}
    await drain(s)
    return s.telegramCalls.filter(c => c.method === 'sendMessage').map(c => String(c.body['text']))
  }
  await reply(toFirst, 5203)
  s.platform.clock.advance(2 * 60_000)
  const receipts = await reply(toSecond, 5204)
  assert.ok(!receipts.some(text => text.startsWith('You already sent this')))
  const said = (await s.records.list<string>(accountId, 'activity')).filter(r => r.data?.['kind'] === 'comment' && r.data['source']).map(r => [r.data?.['issue'], r.data?.['text']]).toSorted()
  assert.deepEqual(said, [['ISS-1', 'Yes, go ahead.'], ['ISS-2', 'Yes, go ahead.']])
  const next = await computer.claim()
  const asked = await Promise.all(next.map(async r => s.runs.get(accountId, r.id).then(v => [v?.issueId, v?.message])))
  assert.deepEqual(asked.toSorted(), [['ISS-1', 'Yes, go ahead.'], ['ISS-2', 'Yes, go ahead.']])
  assert.equal(await runCount(s, accountId), 4)
})

for (const starter of ['owner', 'implicit owner', 'colleague alone', 'shared session']) {
  for (const chat of [true, false]) test(`${chat ? 'chat placement keeps active work' : 'a repeated email reaches only the sender’s question'} (${starter})`, async t => {
    const s = await setup(t)
    const accountId = await signedIn(s)
    const computer = await runner(s, accountId)
    await computer.claim()
    if (chat) {
      await linkBot(s, accountId, an)
      await drain(s)
      await say(s, 'Check the dates', 9001)
    } else {
      await sendEmail(s, NEW)
      while (await s.handle.processNext()) {}
      await drain(s)
    }
    const [first] = await computer.claim()
    assert.ok(first)
    const mine = starter === 'owner' || starter === 'implicit owner'
    if (starter === 'shared session') await computer.finish(first, 'Done.')
    else await computer.ask(first, 'Which month?')
    await drain(s)
    const other = account()
    if (starter === 'implicit owner') await markRun(s.platform.db, first.id, { startedBy: null })
    if (starter === 'colleague alone') await markRun(s.platform.db, first.id, { startedBy: other })
    s.platform.clock.advance(1000)
    if (starter !== 'colleague alone') {
      await s.runs.start(accountId, { startedBy: accountId, sessionId: mine ? 'other' : first.sessionId, issueId: 'ISS-1', message: 'Check the dates' })
      const [later] = await computer.claim()
      assert.ok(later)
      if (mine) await computer.finish(later, 'Done.')
      else await computer.ask(later, 'Which month?')
      await drain(s)
      await markRun(s.platform.db, later.id, { startedBy: other })
    }
    if (chat) {
      const newest = newestInChat(s.platform, s.records, s.runs)
      assert.equal((await newest(accountId, 'telegram', an.id))?.working, true)
    } else {
      s.platform.mail.sent.length = 0
      await sendEmail(s, AGAIN)
      while (await s.handle.processNext()) {}
      await drain(s)
      assert.equal(s.platform.mail.sent.some(m => m.text.startsWith('You already sent this')), !mine)
    }
  })
}

for (const active of ['sender', 'colleague']) test(`a repeated retry waits for the active run of the ${active}`, async t => {
  const s = await setup(t)
  const accountId = await signedIn(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await linkBot(s, accountId, an)
  await drain(s)
  await say(s, 'Check the dates', 9010)
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Done.')
  await drain(s)
  const { rows } = await s.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound where work_item_id = $1', ['ISS-1'])
  const reply = async (id: number) => {
    s.telegramCalls.length = 0
    await postUpdate(s, privateMessage(an, { text: 'Try again', reply_to_message: { message_id: Number(rows[0]?.id) } }, id))
    while (await s.handle.processNext()) {}
    await drain(s)
  }
  s.platform.clock.advance(1000)
  await reply(9011)
  const [retry] = await computer.claim()
  assert.ok(retry)
  await s.platform.db.query("update channels_inbound set outcome = outcome || jsonb_build_object('again', $1::text) where kind = 'reply'", [first.id])
  if (active === 'colleague') await computer.finish(retry, 'Done.')
  s.platform.clock.advance(1000)
  const later = await s.runs.start(accountId, { startedBy: accountId, sessionId: 'other', issueId: 'ISS-1', message: 'Check the figures' })
  if (active === 'sender') {
    const [run] = await computer.claim([retry.id])
    assert.ok(run)
    await computer.finish(run, 'Done.')
  }
  await markRun(s.platform.db, later.id, { startedBy: account() })
  await reply(9012)
  assert.ok(s.telegramCalls.some(call => String(call.body['text']).startsWith('You already sent this')))
})
