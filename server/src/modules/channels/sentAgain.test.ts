import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { MailError, type MailMessage } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { replyKey } from './keys.ts'
import { createQueue } from './queue.ts'
import { createSendKit } from './send.ts'
import { inThisOrder } from './testing/holding.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const FIXED = 'Work on one of your issues is done. Open Legan to see it.'
const LATER = 11 * 60_000
const REFUSED = new MailError(429, 'daily_quota_exceeded')

type Try = { text: string; key: string; files: string[]; id: string }

async function mailbox(t: TestContext) {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await s.platform.outbox.drain()
  const tries: Try[] = []
  const answers: Array<Error | (() => Promise<unknown>)> = []
  s.platform.mail.send = async (message: MailMessage) => {
    tries.push({ text: message.text, key: message.idempotencyKey ?? '', files: (message.attachments ?? []).map(file => file.filename), id: message.headers?.['Message-ID'] ?? '' })
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    await answer?.()
  }
  const settle = async () => {
    while (await s.handle.processNext()) {}
    await s.platform.outbox.drain()
  }
  let change = 0
  const isPrivate = (id: string, importedPrivate: boolean) => s.records.mutate(accountId, 'browser', [{ mutationId: `change-${++change}`, op: 'patch', collection: 'issues', id, data: { importedPrivate } }])
  const again = async () => {
    s.platform.clock.advance(LATER)
    await s.platform.outbox.drain()
  }
  const deliveries = async () => (await s.records.list(accountId, 'activity')).map(record => record.data as unknown as { delivery?: { channel: string; outcome: string }; attach?: Array<{ name: string }> } | null).flatMap(data => (data?.delivery ? [[data.delivery.channel, data.delivery.outcome, (data.attach ?? []).map(file => file.name)]] : []))
  const delivery = async (run: string) => {
    const record = (await s.records.list(accountId, 'activity')).find(one => one.id === `act-reply-${run}`)
    assert.ok(record)
    const { delivery: to, attach } = record.data as unknown as { delivery: { channel: string; outcome: string }; attach?: Array<{ name: string }> }
    return [to.channel, to.outcome, (attach ?? []).map(file => file.name)]
  }
  const told = async (run: string) => (await s.records.list<string>(accountId, 'activity')).find(one => one.id === `act-reply-${run}`)?.data?.['text']
  const history = async () => ((await (await s.app.request('/api/bot/history', { headers })).json()) as { entries: Array<{ id: string; author: string; kind: string; channel: string; heldBack: string | null; content: { files: Array<string | { name: string }> } }> }).entries
  const held = async () => (await history()).flatMap(entry => entry.heldBack ?? [])
  const remove = async (id: string) => (await s.app.request(`/api/bot/entries/${id}`, { method: 'DELETE', headers })).status
  const mailed = async () => (await history()).find(entry => entry.kind === 'card' && entry.author === 'legan')
  const card = async () => (await mailed())?.content.files.map(file => typeof file === 'string' ? file : file.name)
  return { s, accountId, tries, answers, settle, isPrivate, again, deliveries, delivery, told, held, mailed, card, history, remove }
}

async function byMail(t: TestContext) {
  const c = await mailbox(t)
  await linkBot(c.s, c.accountId, an)
  const computer = await runner(c.s, c.accountId)
  await computer.claim()
  await sendEmail(c.s, NEW)
  await c.settle()
  const claimed = async () => {
    const [spec] = await computer.claim()
    assert.ok(spec)
    return spec
  }
  const work = await claimed()
  c.tries.length = 0
  c.s.telegramCalls.length = 0
  return { ...c, computer, claimed, work }
}

type Case = Awaited<ReturnType<typeof byMail>>

const rent = (c: Case, work: RunSpec = c.work) => c.computer.finish(work, 'The rent is nine.', [{ path: 'rent.txt', content: 'nine' }])
const said = (c: Pick<Case, 'tries'>) => c.tries.map(({ text, files }) => [text, files])
const OWN = ['The rent is nine.\n\nAttached: rent.txt.', ['rent.txt']]

test('a result mail that was refused and is tried again follows its issue’s state', async t => {
  const c = await byMail(t)
  c.answers.push(REFUSED)
  await c.computer.finish(c.work, 'The rent is nine.', [{ path: 'rent.txt', content: 'nine' }])
  await c.settle()
  assert.deepEqual(await c.card(), ['rent.txt'])
  assert.match(c.tries[0]?.text ?? '', /^The rent is nine\./)
  await c.isPrivate('ISS-1', true)
  await c.again()
  assert.deepEqual(c.tries.slice(1).map(({ text, files }) => ({ text, files })), [{ text: FIXED, files: [] }])
  assert.deepEqual(await c.card(), [])
})

test('a result mail that was refused and is tried again follows the state of what its work was given', async t => {
  const c = await byMail(t)
  await c.computer.finish(c.work, 'Read it.')
  await c.settle()
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'given', op: 'put', collection: 'issues', id: 'ABC-1', data: { title: 'Rent', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  await c.s.runs.start(c.accountId, { startedBy: c.accountId, sessionId: c.work.sessionId, issueId: 'ISS-1', agent: 'claude', message: 'Use the rent', sources: ['ABC-1'] })
  const next = await c.claimed()
  c.tries.length = 0
  c.answers.push(REFUSED)
  await rent(c, next)
  await c.settle()
  await c.isPrivate('ABC-1', true)
  await c.again()
  assert.deepEqual(said(c), [OWN, [FIXED, []]])
})

for (const [when, answers] of [
  ['nobody answered', [new MailError(null, 'no answer in 10000 ms')]],
  ['the service had a fault', [new MailError(500, 'internal_server_error')]],
  ['the service was still busy with it', [new MailError(409, 'concurrent_idempotent_requests')]],
  ['the service gave up waiting', [new MailError(408, 'timeout')]],
  ['the server stopped halfway', [new Error('stopped')]],
  ['nobody answered and the next try was refused', [new MailError(null, 'no answer in 10000 ms'), REFUSED]],
  ['one try was refused and nobody answered the next', [REFUSED, new MailError(null, 'no answer in 10000 ms')]],
] as const) test(`a mail without a certain answer is never followed by one with other words: ${when}`, async t => {
  const c = await byMail(t)
  c.answers.push(...answers)
  await rent(c)
  await c.settle()
  for (const _ of answers.slice(1)) await c.again()
  assert.deepEqual(said(c), answers.map(() => OWN))
  await c.isPrivate('ISS-1', true)
  await c.again()
  await c.isPrivate('ISS-1', false)
  await c.again()
  assert.deepEqual(said(c), answers.map(() => OWN))
  assert.deepEqual(new Set(c.tries.map(one => one.key)).size, 1)
  assert.deepEqual(await c.held(), ['lost_contact'])
  assert.deepEqual(await c.card(), ['rent.txt'])
  assert.deepEqual(await c.deliveries(), [['email', 'unknown', []]])
})

test('a mail on a readable issue is sent again with the same words, file and key, whatever the first answer was', async t => {
  for (const answer of [REFUSED, new MailError(null, 'no answer in 10000 ms')]) {
    const c = await byMail(t)
    c.answers.push(answer, answer)
    await rent(c)
    await c.settle()
    await c.again()
    await c.again()
    await c.again()
    assert.deepEqual(said(c), [OWN, OWN, OWN])
    assert.deepEqual([new Set(c.tries.map(one => one.key)).size, new Set(c.tries.map(one => one.id)).size], [1, 1])
    assert.deepEqual(await c.deliveries(), [['email', 'sent', ['rent.txt']]])
  }
})

test('the fixed words have their own key, and are sent again as they are', async t => {
  const c = await byMail(t)
  c.answers.push(REFUSED, new MailError(null, 'no answer in 10000 ms'), REFUSED)
  await rent(c)
  await c.settle()
  await c.isPrivate('ISS-1', true)
  await c.again()
  await c.again()
  await c.again()
  await c.again()
  assert.deepEqual(said(c), [OWN, [FIXED, []], [FIXED, []], [FIXED, []]])
  const [first, ...rest] = c.tries.map(one => one.key)
  assert.deepEqual(rest, [`${first}:closed`, `${first}:closed`, `${first}:closed`])
  assert.deepEqual(await c.held(), [])
  assert.deepEqual(await c.deliveries(), [['email', 'sent', []]])
})

test('when the issue is shared again, the person gets the fixed words that were due, and the result with its file is in Legan', async t => {
  const c = await byMail(t)
  await c.isPrivate('ISS-1', true)
  c.answers.push(REFUSED)
  await rent(c)
  await c.settle()
  await c.isPrivate('ISS-1', false)
  await c.again()
  await c.again()
  assert.deepEqual(said(c), [[FIXED, []], [FIXED, []]])
  assert.deepEqual(await c.deliveries(), [['email', 'sent', []]])
  const run = await c.s.runs.get(c.accountId, c.work.id)
  assert.deepEqual([run?.text, run?.files.map(file => file.path)], ['The rent is nine.', ['rent.txt']])
})

test('a mail that was refused goes out in its own words when the issue is shared again before the next try', async t => {
  const c = await byMail(t)
  c.answers.push(REFUSED)
  await rent(c)
  await c.settle()
  await c.isPrivate('ISS-1', true)
  await c.isPrivate('ISS-1', false)
  await c.again()
  assert.deepEqual(said(c), [OWN, OWN])
})

test('a Word file goes only with the words it belongs to', async t => {
  const c = await byMail(t)
  c.answers.push(REFUSED)
  await c.computer.finish(c.work, 'The rent is nine.', [{ path: 'report.md', content: '# Rent\n\nNine.\n' }])
  await c.settle()
  if (!c.tries.length) await c.again()
  assert.deepEqual(said(c), [['The rent is nine.\n\nAttached: Rent.docx.', ['Rent.docx']]])
  await c.isPrivate('ISS-1', true)
  await c.again()
  assert.deepEqual(said(c).slice(1), [[FIXED, []]])
  assert.deepEqual(await c.deliveries(), [['email', 'sent', []]])
})

test('no Word file is made for a mail while the issue is private', async t => {
  const c = await byMail(t)
  await c.isPrivate('ISS-1', true)
  await c.computer.finish(c.work, 'The rent is nine.', [{ path: 'report.md', content: '# Rent\n\nNine.\n' }])
  await c.settle()
  assert.deepEqual(said(c), [[FIXED, []]])
  const { id } = await c.s.files.put(c.accountId, { name: 'none yet', body: Buffer.from('x'), source: 'export', outside: false, idempotencyKey: `channels:export:${c.work.id}` })
  assert.equal((await c.s.files.meta(c.accountId, id))?.name, 'none yet')
})

async function bothAsk(t: TestContext, last: 'email' | 'telegram') {
  const c = await byMail(t)
  await c.computer.finish(c.work, 'Read it.')
  await c.settle()
  await postUpdate(c.s, privateMessage(an, { text: 'Look at the lease' }))
  await c.settle()
  const first = await c.claimed()
  const to = await c.s.handle.replyAddress(c.accountId, 'ISS-2')
  const mail = () => sendEmail(c.s, `Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn\r\nFrom: An <an@khachhang.vn>\r\nTo: ${to}\r\nSubject: Re: Lease\r\nMessage-ID: <more@mail.khachhang.vn>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nAdd the deposit.\r\n`, { to })
  const { rows } = await c.s.platform.db.query<{ id: string }>("select telegram_message_id::text as id from channels_outbound where work_item_id = 'ISS-2' and channel = 'telegram'")
  const chat = () => postUpdate(c.s, privateMessage(an, { text: 'And the notice period.', reply_to_message: { message_id: Number(rows[0]?.id), chat: { id: an.id } } }))
  for (const write of last === 'email' ? [chat, mail] : [mail, chat]) {
    await write()
    await c.settle()
  }
  await c.computer.finish(first, 'Read it.')
  await c.settle()
  const next = await c.claimed()
  assert.deepEqual([/Add the deposit/.test(next.prompt), /And the notice period/.test(next.prompt)], [true, true])
  c.tries.length = 0
  c.s.telegramCalls.length = 0
  const chats = () => c.s.telegramCalls.map(call => (call.method === 'sendMessage' ? call.body['text'] : call.method))
  return { ...c, next, chats, asked: Number(rows[0]?.id) }
}

for (const last of ['email', 'telegram'] as const) test(`each channel reads the state just before its own send: ${last} goes first`, async t => {
  const c = await bothAsk(t, last)
  if (last === 'email') c.answers.push(() => c.isPrivate('ISS-2', true))
  else c.s.telegramAnswer.next = async call => {
    if (call.method === 'sendDocument') await c.isPrivate('ISS-2', true)
    return null
  }
  await rent(c, c.next)
  await c.settle()
  const own = { email: [OWN], telegram: [OWN[0], 'sendDocument'] }
  const fixed = { email: [[FIXED, []]], telegram: [FIXED] }
  assert.deepEqual(said(c), last === 'email' ? own.email : fixed.email)
  assert.deepEqual(c.chats(), last === 'telegram' ? own.telegram : fixed.telegram)
})

test('when only the mail has to be tried again, Telegram is not told a second time, and the mail follows the state', async t => {
  const c = await bothAsk(t, 'telegram')
  c.answers.push(REFUSED)
  await rent(c, c.next)
  await c.settle()
  await c.isPrivate('ISS-2', true)
  await c.again()
  assert.deepEqual(c.chats(), [OWN[0], 'sendDocument'])
  assert.deepEqual(said(c), [OWN, [FIXED, []]])
})

test('a Telegram message in parts follows the state on the next try', async t => {
  const c = await bothAsk(t, 'telegram')
  const long = `The rent is nine. ${'More of it. '.repeat(700)}`
  let parts = 0
  c.s.telegramAnswer.next = () => (++parts === 2 ? { status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 } } } : null)
  await c.computer.finish(c.next, long)
  await c.settle()
  assert.equal(c.chats().length, 2)
  await c.isPrivate('ISS-2', true)
  await c.again()
  assert.equal(c.chats().length, 2)
  assert.deepEqual(said(c), [[FIXED, []]])
})

const whileFilesLoad = (c: Case, act: () => Promise<unknown>) => {
  const open = c.s.files.open.bind(c.s.files)
  c.s.files.open = async (...args) => {
    c.s.files.open = open
    await act()
    return open(...args)
  }
}

test('a mail whose issue becomes private while its files load goes out in the fixed words alone', async t => {
  const c = await byMail(t)
  whileFilesLoad(c, () => c.isPrivate('ISS-1', true))
  await rent(c)
  await c.settle()
  assert.deepEqual(said(c), [[FIXED, []]])
  assert.deepEqual(await c.card(), [])
  assert.deepEqual(await c.deliveries(), [['email', 'sent', []]])
})

test('no other words follow a mail that may have arrived when its issue becomes private while its files load again', async t => {
  const c = await byMail(t)
  c.answers.push(new MailError(null, 'no answer in 10000 ms'))
  await rent(c)
  await c.settle()
  whileFilesLoad(c, () => c.isPrivate('ISS-1', true))
  await c.again()
  assert.deepEqual(said(c), [OWN])
  assert.deepEqual(await c.held(), ['lost_contact'])
  assert.deepEqual(await c.deliveries(), [['email', 'unknown', []]])
})

const LONG = `The rent is nine. ${'More of it. '.repeat(700)}`
const TOLD = 'Read it.'
const BUSY = { status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 } } }
const PART = 'Sent part of the result on Telegram. Legan held back the rest because it can no longer be shared.'
const FILES = ['rent.txt', 'deposit.txt'].map(path => ({ path, content: 'nine' }))
const filesOf = (c: Case) => c.s.telegramCalls.filter(call => call.method === 'sendDocument').map(call => /filename="([^"]+)"/.exec(call.raw.toString('latin1'))?.[1])
const cardFiles = async (c: Case) => (await c.history()).find(entry => entry.channel === 'telegram' && entry.author === 'legan')?.content.files.map(file => (typeof file === 'string' ? file : file.name))
const rentIn = (c: Case & { next: RunSpec }, text: string) => c.computer.finish(c.next, text, FILES.slice(0, 1))
const during = (c: Case, part: number, act: () => Promise<unknown>) => {
  let parts = 0
  c.s.telegramAnswer.next = async () => {
    if (++parts === part) await act()
    return null
  }
}

for (const [what, text, files, part, arrives, named] of [
  ['the file after its text', TOLD, FILES.slice(0, 1), 1, 1, []],
  ['the second file', TOLD, FILES, 2, 2, ['rent.txt']],
  ['the next part of a long text', LONG, [], 1, 1, []],
  ['the file after a long text', LONG, FILES.slice(0, 1), 2, 2, []],
] as const) test(`a Telegram message in parts stops where its issue becomes private: ${what}`, async t => {
  const c = await bothAsk(t, 'telegram')
  during(c, part, () => c.isPrivate('ISS-2', true))
  await c.computer.finish(c.next, text, [...files])
  await c.settle()
  assert.equal(c.chats().length, arrives)
  assert.ok(!c.chats().includes(FIXED))
  assert.deepEqual(filesOf(c), named)
  assert.deepEqual(await cardFiles(c), named)
  assert.deepEqual(await c.delivery(c.next.id), ['telegram', 'part', []])
  assert.equal(await c.told(c.next.id), PART)
  await c.again()
  assert.equal(c.chats().length, arrives)
})

test('the issue says that only part of a result went when something its work was given became private, and names nothing else', async t => {
  const c = await bothAsk(t, 'telegram')
  await c.computer.finish(c.next, TOLD)
  await c.settle()
  await c.s.records.mutate(c.accountId, 'browser', [{ mutationId: 'given', op: 'put', collection: 'issues', id: 'ABC-1', data: { title: 'Salary', team: null, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [] } }])
  await c.s.runs.start(c.accountId, { startedBy: c.accountId, sessionId: c.next.sessionId, issueId: 'ISS-2', agent: 'claude', message: 'Use the salary', sources: ['ABC-1'] })
  await c.computer.finish(await c.claimed(), TOLD)
  await c.settle()
  await postUpdate(c.s, privateMessage(an, { text: 'And the total.', reply_to_message: { message_id: c.asked, chat: { id: an.id } } }))
  await c.settle()
  const work = await c.claimed()
  c.s.telegramCalls.length = 0
  during(c, 1, () => c.isPrivate('ABC-1', true))
  await c.computer.finish(work, LONG, FILES)
  await c.settle()
  assert.equal(c.chats().length, 1)
  assert.deepEqual(await c.delivery(work.id), ['telegram', 'part', []])
  assert.equal(await c.told(work.id), PART)
  assert.ok(!c.chats().includes(FIXED))
})

for (const [what, long] of [['a file', false], ['a long text', true]] as const) test(`the issue says that only part of a result went when it became private before the next try: ${what}`, async t => {
  const c = await bothAsk(t, 'telegram')
  let parts = 0
  c.s.telegramAnswer.next = () => (++parts === 2 ? BUSY : null)
  await c.computer.finish(c.next, long ? LONG : TOLD, long ? [] : FILES)
  await c.settle()
  assert.equal(c.chats().length, 2)
  await c.isPrivate('ISS-2', true)
  await c.again()
  assert.equal(c.chats().length, 2)
  assert.deepEqual(await c.delivery(c.next.id), ['telegram', 'part', []])
  assert.equal(await c.told(c.next.id), PART)
})

for (const goes of ['email', 'telegram'] as const) test(`a result that arrived whole keeps its sentence when its issue becomes private before that is noted, with ${goes} last`, async t => {
  const c = await bothAsk(t, goes)
  const add = c.s.records.addActivity.bind(c.s.records)
  let stopped = 0
  c.s.records.addActivity = async (...args) => {
    if (!args[2].id.startsWith('act-reply-') || stopped++) return add(...args)
    throw new Error('stopped')
  }
  await c.computer.finish(c.next, LONG, FILES)
  await c.settle()
  assert.equal(stopped, 1)
  const before = c.chats().length
  await c.isPrivate('ISS-2', true)
  await c.again()
  const lines = [await c.told(c.next.id), await c.told(`${c.next.id}:${goes === 'email' ? 'telegram' : 'email'}`)]
  assert.equal(lines[0], `Sent the result ${goes === 'email' ? 'by email' : 'on Telegram'}.`)
  assert.ok(!lines.includes(PART))
  if (goes === 'telegram') assert.equal(c.chats().length, before)
})

for (const [which, part, text] of [['first', 1, 'The rent is nine.'], ['second', 2, LONG]] as const) test(`a Telegram message whose ${which} part may have arrived keeps saying so when its issue becomes private`, async t => {
  const c = await bothAsk(t, 'telegram')
  let parts = 0
  c.s.telegramAnswer.next = async () => {
    if (++parts < part) return null
    await c.isPrivate('ISS-2', true)
    return { status: 500, body: { ok: false, error_code: 500, description: 'Internal' } }
  }
  await rentIn(c, text)
  await c.settle()
  assert.equal(c.chats().length, part)
  assert.ok(!c.chats().includes(FIXED))
  assert.deepEqual(await c.delivery(c.next.id), ['telegram', 'unknown', []])
  assert.deepEqual(await cardFiles(c), [])
})

test('the card of a Telegram message names only the files that went when its issue is private on the next try', async t => {
  const c = await bothAsk(t, 'telegram')
  let parts = 0
  c.s.telegramAnswer.next = () => (++parts === 3 ? BUSY : null)
  await c.computer.finish(c.next, TOLD, FILES)
  await c.settle()
  await c.isPrivate('ISS-2', true)
  await c.again()
  assert.equal(c.chats().length, 3)
  assert.deepEqual(await cardFiles(c), ['rent.txt'])
})

test('a Telegram message that arrived whole is not followed by the fixed words, and its card names only the files that went', async t => {
  const c = await bothAsk(t, 'telegram')
  const { meta } = c.s.files
  c.s.files.meta = async (...args) => {
    const file = await meta(...args)
    return file && file.name === 'deposit.txt' ? { ...file, size: 60 * 1024 * 1024 } : file
  }
  c.answers.push(REFUSED)
  await c.computer.finish(c.next, TOLD, FILES)
  await c.settle()
  assert.equal(c.chats().length, 2)
  await c.isPrivate('ISS-2', true)
  await c.again()
  assert.equal(c.chats().length, 2)
  assert.deepEqual(await cardFiles(c), ['rent.txt'])
})

test('a Telegram message whose issue becomes private before its first part goes out in the fixed words alone', async t => {
  const c = await bothAsk(t, 'telegram')
  const meta = c.s.files.meta.bind(c.s.files)
  let closes = true
  c.s.files.meta = async (...args) => {
    if (closes) await c.isPrivate('ISS-2', true)
    closes = false
    return meta(...args)
  }
  await rent(c, c.next)
  await c.settle()
  assert.deepEqual(c.chats(), [FIXED])
})

test('no part of a result follows the fixed words, also when its issue is shared again', async t => {
  const c = await bothAsk(t, 'telegram')
  await c.isPrivate('ISS-2', true)
  c.answers.push(REFUSED)
  await c.computer.finish(c.next, LONG, FILES)
  await c.settle()
  assert.deepEqual(c.chats(), [FIXED])
  await c.isPrivate('ISS-2', false)
  await c.again()
  assert.deepEqual(c.chats(), [FIXED])
  assert.deepEqual(said(c), [[FIXED, []], [FIXED, []]])
})

for (const busy of [0, 2, 3]) test(`a Telegram message in parts on a shared issue arrives whole and once${busy ? `, also when part ${busy} has to wait` : ''}`, async t => {
  const c = await bothAsk(t, 'telegram')
  let parts = 0
  c.s.telegramAnswer.next = () => (++parts === busy ? BUSY : null)
  await c.computer.finish(c.next, LONG, FILES)
  await c.settle()
  await c.again()
  const all = c.chats()
  assert.equal(all.length, busy ? 6 : 5)
  const arrived = all.filter((_, at) => at !== busy - 1)
  assert.equal(arrived.slice(0, 3).join(' ').match(/More of it\./g)?.length, 700)
  assert.equal(new Set(arrived.slice(0, 3)).size, 3)
  assert.deepEqual(filesOf(c), ['rent.txt', 'deposit.txt'])
})

test('two servers that look at one refused mail at the same time count both tries', async t => {
  const c = await byMail(t)
  c.answers.push(REFUSED)
  await rent(c)
  await c.settle()
  const { s } = c
  const kit = createSendKit(s.platform, s.files, createQueue(s.platform, s.conversation), s.conversation)
  const key = replyKey(c.work.id, null)
  const again = () => kit.again<{ closed?: true }>(c.accountId, key, {})
  const both = await inThisOrder(s.platform, tx => tx.query('select 1 from channels_sends where key = $1 for update', [key]), [again, again])
  assert.deepEqual(both.map(one => (one as { status: string }).status), ['sending', 'sending'])
  await kit.refused(key)
  assert.equal((await kit.again(c.accountId, key, { closed: true })).status, 'unknown')
})

test('a mail that is deleted while it is tried again is deleted, and the try ends', async t => {
  const c = await byMail(t)
  c.answers.push(REFUSED)
  await rent(c)
  await c.settle()
  const { s } = c
  const kit = createSendKit(s.platform, s.files, createQueue(s.platform, s.conversation), s.conversation)
  const key = replyKey(c.work.id, null)
  const { id } = (await c.mailed()) ?? {}
  const [tried, gone] = await inThisOrder(s.platform, tx => tx.query('select 1 from channels_sends where key = $1 for update', [key]), [
    () => kit.again(c.accountId, key, { closed: true }),
    () => c.remove(id ?? ''),
  ])
  assert.deepEqual([(tried as { status: string }).status, gone], ['sending', 200])
  c.tries.length = 0
  await c.again()
  assert.deepEqual([c.tries, await c.card()], [[], undefined])
})

test('two servers that try one mail count both tries', async t => {
  const c = await byMail(t)
  const address = { to: 'an@khachhang.vn', subject: 'Lease', lastMessageId: null, references: [] }
  const other = () => c.s.sender.sendRecorded(replyKey(c.work.id, null), { accountId: c.accountId, workItemId: 'ISS-1', channel: 'email', address }, { text: 'The rent is nine.', files: [] })
  c.answers.push(async () => {
    await assert.rejects(other())
    throw REFUSED
  }, new MailError(null, 'no answer in 10000 ms'))
  await rent(c)
  await c.settle()
  assert.deepEqual(said(c), [OWN, OWN])
  await c.isPrivate('ISS-1', true)
  await c.again()
  assert.deepEqual(said(c), [OWN, OWN])
  assert.deepEqual(await c.held(), ['lost_contact'])
})

test('a receipt by mail that was refused follows its issue’s state on the next try', async t => {
  const c = await mailbox(t)
  c.answers.push(REFUSED)
  await sendEmail(c.s, NEW)
  await c.settle()
  assert.match(c.tries[0]?.text ?? '', /^Legan saved your request as work item ISS-1/)
  await c.isPrivate('ISS-1', true)
  await c.again()
  assert.deepEqual(said(c).slice(1), [['Work on one of your issues has started. Open Legan to see it.', []]])
})

test('a mail about work that has not started and was refused follows its issue’s state on the next try', async t => {
  const c = await mailbox(t)
  const computer = await runner(c.s, c.accountId)
  await computer.claim()
  await sendEmail(c.s, NEW)
  await c.settle()
  c.tries.length = 0
  c.answers.push(REFUSED)
  c.s.platform.clock.advance(60_000)
  for (let i = 0; i < 6; i++) await c.s.runs.sweep()
  await c.settle()
  assert.match(c.tries[0]?.text ?? '', /^ISS-1 .* has not started yet\./)
  await c.isPrivate('ISS-1', true)
  await c.again()
  assert.equal(c.tries.length, 2)
  assert.match(c.tries[1]?.text ?? '', /^Work on one of your issues has not started yet\./)
  assert.doesNotMatch(c.tries[1]?.text ?? '', /ISS-1/)
})
