import assert from 'node:assert/strict'
import { cpSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { startModules } from '../../platform/index.ts'
import { countAccount, eraseAccount, outboxMessages, testPlatform } from '../../platform/testing/index.ts'
import { documents, type DocumentsHandle } from '../documents/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { an, settleAll, texts } from './testing/chatting.ts'
import { fixture, linkBot, MODULES, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const REPORT = '# Lease review\n\nThree points.\n'
const WITH_FILE = [['Done.\n\nAttached: Lease review.docx.', ['Lease review.docx']]]
const NOT_READY = [['Done.\n\nThe Word or PowerPoint file was not ready, so Legan’s working file is attached instead. Open the work item in Legan for the document.\n\nAttached: report.md.', ['report.md']]]
const FIXED = 'Work on one of your issues is done. Open Legan to see it.'
const DELETED = 'You deleted the issue Legan was working on, so nothing from it is sent.'
const MINUTE = 60

type Taking = Awaited<ReturnType<DocumentsHandle['resultTries']>>

async function working(t: TestContext) {
  const report: { taking: Taking; asked: number } = { taking: { failures: 0, waits: 1 }, asked: 0 }
  const late = new Set<string>()
  const { start } = documents
  t.mock.method(documents, 'start', (...args: Parameters<typeof start>) => {
    const made = start(...args)
    const { agentOutcome, resultTries, exportFor } = made
    made.agentOutcome = async (accountId, runId) => (late.has(runId) ? null : agentOutcome(accountId, runId))
    made.resultTries = async (accountId, runId) => (late.has(runId) ? report.taking : resultTries(accountId, runId))
    made.exportFor = async (...asked) => {
      report.asked++
      return exportFor(...asked)
    }
    return made
  })
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, fixture('1-new-request.eml'))
  await settleAll(s)
  const claimed = async (): Promise<RunSpec> => {
    const [spec] = await computer.claim()
    assert.ok(spec)
    return spec
  }
  const spec = await claimed()
  s.platform.mail.sent.length = 0
  const mails = (of: Setup = s) => of.platform.mail.sent.map(mail => [mail.text, (mail.attachments ?? []).map(file => file.filename)])
  const passes = async (seconds: number, of: Setup = s) => {
    for (let left = seconds; left > 0; left -= 5) {
      of.platform.clock.advance(5_000)
      await of.platform.outbox.drain()
    }
  }
  const finishes = async (run: RunSpec = spec) => {
    late.add(run.id)
    await computer.finish(run, 'Done.', [{ path: 'report.md', content: REPORT }])
    await s.platform.outbox.drain()
  }
  const waiting = async () => (await outboxMessages(s.platform)).filter(message => !message.delivered).map(({ topic, key }) => [topic, key])
  return { s, waiting, accountId, computer, spec, claimed, report, late, mails, passes, finishes }
}

test('five minutes after the run ended the reply goes out with the working file and says so', async t => {
  const c = await working(t)
  await c.finishes()
  await c.passes(5 * MINUTE - 5)
  assert.deepEqual(c.mails(), [])
  await c.passes(5)
  assert.deepEqual(c.mails(), NOT_READY)
  c.late.clear()
  await c.passes(10 * MINUTE)
  assert.equal(c.mails().length, 1)
})

test('a reply does not wait for a report that failed again and again', async t => {
  const c = await working(t)
  c.report.taking = { failures: 6, waits: 0 }
  await c.finishes()
  assert.deepEqual(c.mails(), NOT_READY)
})

test('a server that starts while a reply waits keeps the end of the wait', async t => {
  const c = await working(t)
  await c.finishes()
  await c.passes(3 * MINUTE)
  await c.s.platform.outbox.stop()
  const next = await setup(t, { database: c.s.platform.database })
  cpSync(c.s.platform.config.filesDir, next.platform.config.filesDir, { recursive: true })
  next.platform.clock.advance(c.s.platform.clock.now().getTime() - next.platform.clock.now().getTime())
  await c.passes(2 * MINUTE - 5, next)
  assert.deepEqual(c.mails(next), [])
  await c.passes(5, next)
  assert.deepEqual([c.mails(next), c.mails()], [NOT_READY, []])
})

test('an issue that becomes private while its reply waits is not told in it', async t => {
  const c = await working(t)
  await c.finishes()
  await c.passes(MINUTE)
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'private', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  c.late.clear()
  await c.passes(MINUTE)
  assert.deepEqual(c.mails(), [[FIXED, []]])
  assert.equal(c.report.asked, 0)
})

test('an issue that is deleted while its reply waits is told as deleted without a longer wait and leaves nothing waiting', async t => {
  const c = await working(t)
  await c.finishes()
  await c.passes(MINUTE)
  assert.equal((await c.waiting()).length, 1)
  const [gone] = await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'issues', id: 'ISS-1' }])
  assert.equal(gone?.status, 'applied')
  await c.passes(MINUTE)
  assert.deepEqual([c.mails(), await c.waiting()], [[[DELETED, []]], []])
  assert.equal(c.report.asked, 0)
  c.late.clear()
  await c.passes(10 * MINUTE)
  assert.equal(c.mails().length, 1)
})

test('an account that is erased while its reply waits sends nothing and leaves nothing waiting', async t => {
  const c = await working(t)
  await c.finishes()
  await c.passes(MINUTE)
  assert.equal((await c.waiting()).length, 1)
  const own = await testPlatform({ database: c.s.platform.database, start: c.s.platform.clock.now() })
  t.after(() => own.close())
  const files = c.s.platform.files
  const handles = startModules(MODULES, { ...own, files })
  await eraseAccount({ db: own.db, log: own.log, files }, handles, c.accountId, { settleMs: 0, stopMs: 0 })
  c.late.clear()
  await c.passes(10 * MINUTE)
  assert.deepEqual([c.mails(), await c.waiting()], [[], []])
  assert.deepEqual(await countAccount(own, handles, c.accountId), { rows: {}, rawMails: 0 })
})

test('a chat that is disconnected while its reply waits gets nothing', async t => {
  const c = await working(t)
  await linkBot(c.s, c.accountId, an)
  await postUpdate(c.s, privateMessage(an, { text: 'Write the report' }))
  await settleAll(c.s)
  await c.finishes(await c.claimed())
  await c.passes(MINUTE)
  assert.equal(await c.s.handle.disconnectTelegram(c.accountId), true)
  c.s.telegramCalls.length = 0
  c.late.clear()
  await c.passes(MINUTE)
  assert.deepEqual(texts(c.s), [])
})

test('a result asked for by mail and by chat goes out on both, once and with its file', async t => {
  const c = await working(t)
  await linkBot(c.s, c.accountId, an)
  await postUpdate(c.s, privateMessage(an, { text: 'Look at the lease' }))
  await settleAll(c.s)
  const first = await c.claimed()
  const to = await c.s.handle.replyAddress(c.accountId, 'ISS-2')
  await sendEmail(c.s, fixture('2-reply.eml').replace('task+w-7kq2xz9mpa@in.legan.app', to), { to })
  await settleAll(c.s)
  const { rows } = await c.s.platform.db.query<{ id: string }>("select telegram_message_id::text as id from channels_outbound where work_item_id = 'ISS-2' and channel = 'telegram'")
  await postUpdate(c.s, privateMessage(an, { text: 'And the deposit', reply_to_message: { message_id: Number(rows[0]?.id), chat: { id: an.id } } }))
  await settleAll(c.s)
  await c.computer.finish(first, 'Read it.')
  await settleAll(c.s)
  const next = await c.claimed()
  c.s.platform.mail.sent.length = 0
  c.s.telegramCalls.length = 0
  await c.finishes(next)
  await c.passes(MINUTE)
  assert.deepEqual([c.mails(), c.s.telegramCalls], [[], []])
  c.late.clear()
  await c.passes(MINUTE)
  assert.deepEqual(c.mails(), WITH_FILE)
  assert.deepEqual(c.s.telegramCalls.map(call => call.method), ['sendMessage', 'sendDocument'])
})

test('a reply that waits holds up no other reply, of its own account or of another', async t => {
  const c = await working(t)
  await linkBot(c.s, c.accountId, an)
  await postUpdate(c.s, privateMessage(an, { text: 'What is a lease?' }))
  const { accountId } = await signIn(c.s, 'binh@khachhang.vn')
  const others = await runner(c.s, accountId)
  await others.claim()
  await sendEmail(c.s, fixture('1-new-request.eml').replaceAll('an@khachhang.vn', 'binh@khachhang.vn').replace('<CAF1a2b3c4d5@', '<binh1@'))
  await settleAll(c.s)
  const own = await c.claimed()
  const [other] = await others.claim()
  assert.ok(other)
  c.s.platform.mail.sent.length = 0
  c.s.telegramCalls.length = 0
  await c.finishes()
  await c.computer.finish(own, 'A contract to use a place.')
  await others.finish(other, 'Read it.')
  await c.s.platform.outbox.drain()
  assert.ok(texts(c.s).some(text => text.startsWith('A contract to use a place.')))
  assert.deepEqual(c.s.platform.mail.sent.map(mail => [mail.to, mail.text]), [['binh@khachhang.vn', 'Read it.']])
})

test('the next work on an issue starts while the reply before it still waits', async t => {
  const c = await working(t)
  const to = await c.s.handle.replyAddress(c.accountId, 'ISS-1')
  await sendEmail(c.s, fixture('2-reply.eml').replace('task+w-7kq2xz9mpa@in.legan.app', to), { to })
  await settleAll(c.s)
  assert.deepEqual(await c.computer.claim([c.spec.id]), [])
  c.s.platform.mail.sent.length = 0
  await c.finishes()
  const next = await c.claimed()
  assert.notEqual(next.id, c.spec.id)
  assert.deepEqual(c.mails(), [])
  c.late.clear()
  await c.passes(MINUTE)
  assert.deepEqual(c.mails().map(([, files]) => files), [['Lease review.docx']])
})
