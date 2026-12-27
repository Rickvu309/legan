import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, MailMessage } from '../../platform/index.ts'
import { cutOff, outboxTries } from '../../platform/testing/index.ts'
import { an, history, settleAll } from './testing/chatting.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const STRANGER = 'From: Bao <bao@example.com>\r\nTo: task@in.legan.app\r\nSubject: Hi\r\nMessage-ID: <x1@example.com>\r\nAuthentication-Results: mx.cloudflare.net; dkim=pass header.d=example.com; dmarc=pass header.from=example.com\r\nContent-Type: text/plain\r\n\r\nHello\r\n'

async function working(t: TestContext, by: 'email' | 'telegram') {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  if (by === 'telegram') await linkBot(s, accountId, an)
  const computer = await runner(s, accountId)
  await computer.claim()
  if (by === 'email') await sendEmail(s, fixture('1-new-request.eml'))
  else await postUpdate(s, privateMessage(an, { text: 'Write the report' }, 6001))
  await settleAll(s)
  const [spec] = await computer.claim()
  assert.ok(spec)
  const couldNotRead = async () => {
    const { rows } = await s.platform.db.query<{ id: string }>('select id from channels_inbound order by seq limit 1')
    await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'channels.tell', 'unread', { accountId, inboundId: rows[0]?.id, what: 'failed' }))
  }
  const heldBack = async () => (await history(s, headers)).findLast(entry => entry.author === 'legan')?.heldBack
  return { s, accountId, heldBack, reply: (files: Array<{ path: string; content: string }> = [], text = 'The report is ready.') => computer.finish(spec, text, files), couldNotRead }
}

const UNSURE = { status: 500, body: { ok: false } }
const LONG = `The report is ready. ${'More of it. '.repeat(700)}`
const NOTE = [{ path: 'note.txt', content: 'nine' }]

async function secondServer(t: TestContext, s: Setup): Promise<Setup> {
  const next = await setup(t, { database: s.platform.database })
  next.platform.clock.advance(s.platform.clock.now().getTime() - next.platform.clock.now().getTime() + 60_001)
  next.files.open = s.files.open
  return next
}

function holds({ telegramAnswer }: Setup) {
  const isSending = Promise.withResolvers<void>()
  const answer = Promise.withResolvers<typeof UNSURE | null>()
  telegramAnswer.next = () => {
    telegramAnswer.next = null
    isSending.resolve()
    return answer.promise
  }
  return { isSending: isSending.promise, answers: answer.resolve }
}

const wordsAndFiles = (...servers: Setup[]) => servers.flatMap(one => one.telegramCalls.map(call => (call.method === 'sendDocument' ? 'the file' : String(call.body['text'])))).toSorted()

async function diesWhileSending(t: TestContext, s: Setup): Promise<{ telegram: number; mailKeys: Array<string | undefined> }> {
  const next = await secondServer(t, s)
  const sending = Promise.withResolvers<void>()
  const end = Promise.withResolvers<void>()
  const mailKeys: Array<string | undefined> = []
  const before = s.telegramCalls.length
  s.telegramAnswer.next = async () => {
    sending.resolve()
    await end.promise
    return UNSURE
  }
  s.platform.mail.send = async (message: MailMessage) => {
    mailKeys.push(message.idempotencyKey)
    sending.resolve()
    await end.promise
  }
  next.platform.mail.send = async (message: MailMessage) => void mailKeys.push(message.idempotencyKey)
  const died = s.platform.outbox.drain()
  await sending.promise
  const later = next.telegramCalls.length
  await next.platform.outbox.drain()
  const told = { telegram: s.telegramCalls.length - before + next.telegramCalls.length - later, mailKeys: [...mailKeys] }
  end.resolve()
  await died
  return told
}

const deliveries = async (s: Setup, accountId: AccountId) => (await s.records.list<string>(accountId, 'activity')).filter(({ id }) => id.startsWith('act-reply-')).map(({ data }) => data?.['text'])

test('a reply on Telegram whose server died while sending is not sent again, and the issue says it may not have arrived', async t => {
  const { s, accountId, reply } = await working(t, 'telegram')
  await reply()
  assert.equal((await diesWhileSending(t, s)).telegram, 1)
  assert.deepEqual(await deliveries(s, accountId), ['Legan lost contact with Telegram while sending the result, so it may not have arrived.'])
})

for (const [what, text, files, sends] of [
  ['a short reply', 'The report is ready.', [], 1],
  ['a reply in parts', LONG, [], 3],
  ['a reply with a file', 'The report is ready.', NOTE, 2],
  ['a reply in parts with a file', LONG, NOTE, 4],
] as const) for (const arrives of [true, false]) test(`${what} that a second server gave up ${arrives ? 'is not called lost once it arrives' : 'keeps saying that it may not have arrived when it never does'}, and goes once`, async t => {
  const { s, reply, heldBack } = await working(t, 'telegram')
  const next = await secondServer(t, s)
  await reply([...files], text)
  s.telegramCalls.length = 0
  const first = holds(s)
  const sending = s.platform.outbox.drain()
  await first.isSending
  await next.platform.outbox.drain()
  assert.equal(await heldBack(), 'lost_contact', 'the second server gave it up while the first was still sending')
  first.answers(arrives ? null : UNSURE)
  await sending
  assert.equal(await heldBack(), arrives ? null : 'lost_contact')
  s.platform.clock.advance(120_000)
  await s.platform.outbox.drain()
  const sent = wordsAndFiles(s, next)
  assert.deepEqual([sent.length, new Set(sent).size], [sends, sends])
  assert.equal(await heldBack(), arrives ? null : 'lost_contact')
})

test('a reply in parts is not called lost when two servers each sent a part and the last one arrives', async t => {
  const { s, reply, heldBack } = await working(t, 'telegram')
  const next = await secondServer(t, s)
  await reply(NOTE)
  s.telegramCalls.length = 0
  const words = holds(s)
  const file = holds(next)
  const first = s.platform.outbox.drain()
  await words.isSending
  const second = next.platform.outbox.drain()
  await file.isSending
  words.answers(null)
  await first
  assert.equal(await heldBack(), 'lost_contact', 'the file is still on its way')
  file.answers(null)
  await second
  assert.equal(await heldBack(), null)
  assert.deepEqual(wordsAndFiles(s, next).length, 2)
})

test('a reply with a file that may not have arrived keeps saying so when its issue became private meanwhile and it is looked at again', async t => {
  const { s, accountId, reply, heldBack } = await working(t, 'telegram')
  await reply([...NOTE, { path: 'other.txt', content: 'ten' }])
  s.telegramCalls.length = 0
  s.telegramAnswer.next = async call => {
    if (call.method !== 'sendDocument') return null
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'private', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
    return UNSURE
  }
  const { addActivity } = s.records
  let stopped = 0
  s.records.addActivity = async (...args) => {
    if (!args[2].id.startsWith('act-reply-') || stopped++) return addActivity(...args)
    throw new Error('stopped')
  }
  await s.platform.outbox.drain()
  assert.deepEqual([stopped, await heldBack()], [1, 'lost_contact'])
  s.platform.clock.advance(120_000)
  await s.platform.outbox.drain()
  assert.equal(stopped, 2, 'the reply was looked at again')
  assert.equal(await heldBack(), 'lost_contact')
  assert.equal(s.telegramCalls.length, 2)
})

test('a reply by email whose server died while sending goes again with the same key', async t => {
  const { s, accountId, reply } = await working(t, 'email')
  await reply()
  const { mailKeys } = await diesWhileSending(t, s)
  assert.equal(mailKeys.length, 2)
  assert.ok(mailKeys[0])
  assert.equal(new Set(mailKeys).size, 1)
  assert.deepEqual(await deliveries(s, accountId), ['Sent the result by email.'])
})

test('Legan’s “could not read” whose server died while sending is not sent again on Telegram, and goes again by email with the same key', async t => {
  const chat = await working(t, 'telegram')
  await chat.couldNotRead()
  assert.equal((await diesWhileSending(t, chat.s)).telegram, 1)
  const mail = await working(t, 'email')
  await mail.couldNotRead()
  const { mailKeys } = await diesWhileSending(t, mail.s)
  assert.equal(mailKeys.length, 2)
  assert.ok(mailKeys[0])
  assert.equal(new Set(mailKeys).size, 1)
})

test('the greeting of a linked chat is not sent again when its server died while sending it', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  assert.equal((await diesWhileSending(t, s)).telegram, 1)
})

test('the answer to an unknown address goes again with the same key when its server died while sending it', async t => {
  const s = await setup(t)
  await sendEmail(s, STRANGER)
  const { mailKeys } = await diesWhileSending(t, s)
  assert.equal(mailKeys.length, 2)
  assert.ok(mailKeys[0])
  assert.equal(new Set(mailKeys).size, 1)
})

test('a reply waits for the document of its work when a server died while it took it, and goes at its first try', async t => {
  const { s, accountId, reply } = await working(t, 'telegram')
  const { clock, outbox } = s.platform
  await reply([{ path: 'report.md', content: '# Report\n\nThe result.' }])
  const topics = ['runs.settled.documents', 'runs.settled.channels']
  const attempts = () => outboxTries(s.platform, topics)
  assert.deepEqual(await attempts(), topics.map(topic => ({ topic, attempts: 0, delivered: false })))
  await cutOff(s.platform, 'runs.settled.documents')
  for (let second = 0; second < 60; second += 15) {
    await outbox.drain()
    clock.advance(15_000)
  }
  assert.deepEqual(await attempts(), [{ topic: topics[0], attempts: 1, delivered: false }, { topic: topics[1], attempts: 0, delivered: false }])
  clock.advance(1)
  await outbox.drain()
  assert.deepEqual(await attempts(), [{ topic: topics[0], attempts: 2, delivered: true }, { topic: topics[1], attempts: 1, delivered: true }])
  assert.deepEqual(await deliveries(s, accountId), ['Sent the result on Telegram.'])
})
