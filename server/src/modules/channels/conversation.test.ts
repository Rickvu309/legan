import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, type TestContext } from 'node:test'
import { migrate, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import type { Outgoing, Thread } from './channel.ts'
import { channels } from './index.ts'
import { ALBUM_QUIET_MS, MAX_CLAIM_ATTEMPTS } from './queue.ts'
import { originOf } from './telegram/origin.ts'
import { parseUpdate } from './telegram/telegram.ts'
import { BOT_TOKEN, fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const BOT_ID = Number(BOT_TOKEN.split(':')[0])

type Entry = { id: string; kind: string; subkind: string | null; author: string; origin: string; channel: string; itemId: string | null; text: string | null; content: Record<string, unknown>; heldBack: string | null; belongsTo: string | null }

async function person(t: TestContext, options: Parameters<typeof setup>[1] = {}) {
  const s = await setup(t, options)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  const history = async () => ((await (await s.app.request('/api/bot/history', { headers })).json()) as { entries: Entry[] }).entries.toReversed()
  return { s, accountId, history }
}

async function settle(s: Setup) {
  while (await s.handle.processNext()) {}
  await s.platform.outbox.drain()
}

async function onTelegram(s: Setup, accountId: AccountId) {
  await linkBot(s, accountId, an)
  await s.platform.outbox.drain()
}

test('Telegram: the greeting, the request, the receipt and the result are in the conversation, in order, on their item', async t => {
  const { s, accountId, history } = await person(t)
  await onTelegram(s, accountId)
  const computer = await runner(s, accountId)
  await computer.claim()
  await postUpdate(s, privateMessage(an, { text: 'Write a memo on the new VAT rate' }, 101))
  await settle(s)
  s.platform.clock.advance(1000)
  const [run] = await computer.claim()
  assert.ok(run)
  await computer.finish(run, 'The memo is ready.', [{ path: 'memo.txt', content: 'memo' }])
  await s.platform.outbox.drain()
  const entries = await history()
  assert.deepEqual(entries.map(e => [e.author, e.origin, e.itemId, e.text?.split(/[.\n]/)[0]]), [
    ['legan', 'legan', null, 'Linked'],
    ['person', 'own', 'ISS-1', 'Write a memo on the new VAT rate'],
    ['legan', 'legan', 'ISS-1', 'Got it'],
    ['legan', 'outside', 'ISS-1', 'The memo is ready'],
  ])
  assert.deepEqual(entries.map(e => (e.content['files'] as Array<{ name: string }>).map(f => f.name)), [[], [], [], ['memo.txt']])
  assert.ok(entries.every(e => e.kind === 'message' && e.channel === 'telegram' && e.heldBack === null))

  await postUpdate(s, privateMessage(an, { text: 'Make it shorter', reply_to_message: { message_id: 9000 + s.telegramCalls.findIndex(c => c.body['text'] === String(entries[3]?.text)) + 1 } }, 102))
  await postUpdate(s, privateMessage(an, { text: 'Write a memo on the new VAT rate' }, 101))
  await settle(s)
  const after = await history()
  const reply = after.find(e => e.text === 'Make it shorter')
  assert.deepEqual([reply?.itemId, reply?.belongsTo], ['ISS-1', entries[3]?.id])
  assert.equal(after.filter(e => e.text === 'Write a memo on the new VAT rate').length, 1, 'the same update delivered again adds nothing')
})

test('mail in and out is a card with its subject, address and file names, and its text is nowhere in the record', async t => {
  const { s, accountId, history } = await person(t)
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await settle(s)
  s.platform.clock.advance(1000)
  const [run] = await computer.claim()
  assert.ok(run)
  await computer.finish(run, 'The clause on page two is unusual.')
  await s.platform.outbox.drain()
  const [came, went, ...rest] = await history()
  assert.deepEqual(rest, [])
  assert.deepEqual([came?.kind, came?.subkind, came?.author, came?.origin, came?.itemId, came?.text], ['card', 'mail', 'person', 'outside', 'ISS-1', null])
  assert.equal(came?.content['subject'], 'Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.deepEqual(Object.keys(came?.content ?? {}).toSorted(), ['files', 'from', 'subject'])
  assert.deepEqual([went?.kind, went?.author, went?.origin, went?.itemId, went?.belongsTo, went?.text, went?.content], ['card', 'legan', 'outside', 'ISS-1', came?.id, null, { subject: 'Re: Rà soát hợp đồng thuê nhà trước thứ Sáu', to: 'an@khachhang.vn', files: [] }])
  const kept = JSON.stringify(await history())
  const { rows } = await s.platform.db.query<{ parsed: string }>("select payload->'parsed'->>'text' as parsed from channels_inbound")
  const words = (rows[0]?.parsed ?? '').split('\n').map(line => line.trim()).filter(line => line.length > 20)
  assert.ok(words.length > 0)
  assert.deepEqual(words.filter(line => kept.includes(line)), [])
  assert.ok(!kept.includes('The clause on page two'))
})

test('a message that could not be sent stays in the conversation and says why', async t => {
  const { s, accountId, history } = await person(t)
  await onTelegram(s, accountId)
  s.telegramAnswer.next = call => (call.method === 'sendMessage' ? { status: 403, body: { ok: false, error_code: 403, description: 'Forbidden' } } : { status: 200, body: { ok: true, result: true } })
  await postUpdate(s, privateMessage(an, { text: 'Write a memo' }, 201))
  await settle(s)
  assert.deepEqual((await history()).map(e => e.heldBack), [null, null, 'refused'])
})

const origin = (fields: Record<string, unknown>) => {
  const message = parseUpdate(privateMessage(an, fields))?.message
  assert.ok(message)
  return originOf(message)
}

test('Telegram: an album is one message with all its files on its item, also when a photo arrives twice or late', async t => {
  const { s, accountId, history } = await person(t)
  await onTelegram(s, accountId)
  const photo = (id: number, caption?: string) => postUpdate(s, privateMessage(an, { media_group_id: 'g1', photo: [{ file_id: `f${id}`, file_unique_id: `u${id}` }], ...(caption ? { caption } : {}) }, id))
  await photo(601)
  await photo(602, 'Check these receipts')
  await photo(602)
  s.platform.clock.advance(ALBUM_QUIET_MS + 1)
  await settle(s)
  await photo(603)
  s.platform.clock.advance(ALBUM_QUIET_MS + 1)
  await settle(s)
  const said = (await history()).filter(e => e.author === 'person')
  assert.deepEqual(said.map(e => [e.text, e.itemId, e.origin, (e.content['files'] as unknown[]).length]), [['Check these receipts', 'ISS-1', 'outside', 3]])
})

test('Telegram: a voice message and the answer to it are in the conversation', async t => {
  const { s, accountId, history } = await person(t)
  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { voice: { file_id: 'v', duration: 3 } }, 701))
  await settle(s)
  const [, voice, answer] = await history()
  assert.deepEqual([voice?.author, voice?.origin, voice?.text, voice?.content], ['person', 'outside', null, { files: [], unread: 'voice' }])
  assert.deepEqual([answer?.origin, answer?.text, answer?.belongsTo], ['legan', 'I can’t use voice messages yet. Please write it as text.', voice?.id])
})

test('a message Legan could not read stays in the conversation, with what Legan said about it', async t => {
  const { s, accountId, history } = await person(t)
  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { text: 'Write a memo' }, 801))
  await s.platform.db.query('update channels_inbound set attempts = $1', [MAX_CLAIM_ATTEMPTS])
  await settle(s)
  const [, asked, told] = await history()
  assert.deepEqual([asked?.text, asked?.itemId], ['Write a memo', null])
  assert.deepEqual([told?.author, told?.text, told?.belongsTo], ['legan', 'I could not read your message about “Write a memo”. Please send it again.', asked?.id])
})

test('Telegram: only plain typed text is the person’s own', () => {
  assert.equal(origin({ text: 'Hello' }), 'own')
  assert.equal(origin({ text: 'See example.com', entities: [{ type: 'url', offset: 4, length: 11 }], link_preview_options: { is_disabled: true } }), 'own')
  assert.equal(origin({ text: 'Shorter', reply_to_message: { message_id: 5 } }), 'own')
  assert.equal(origin({ text: 'Bold', entities: [{ type: 'bold', offset: 0, length: 4 }] }), 'own')
  for (const type of ['blockquote', 'expandable_blockquote']) for (const length of [2, 5]) assert.equal(origin({ text: 'Hello', entities: [{ type, offset: 0, length }] }), 'outside', type)
  const file = { file_id: 'f', file_unique_id: 'u' }
  const outside: Array<Record<string, unknown>> = [
    { forward_origin: { type: 'hidden_user' } }, { external_reply: {} }, { quote: { text: 'x' } }, { via_bot: { id: 1 } }, { is_automatic_forward: true }, { story: {} }, { a_field_of_tomorrow: 1 }, { document: file }, { photo: [file] },
  ]
  for (const fields of outside) assert.equal(origin({ text: 'Hello', ...fields }), 'outside', JSON.stringify(fields))
  assert.equal(origin({ caption: 'Hello', document: file }), 'outside')
})

test('a message with no item goes out on both channels: a reply on Telegram starts work, one by mail only gets told how to', async t => {
  const { s, accountId, history } = await person(t)
  await onTelegram(s, accountId)
  const say = async (channel: string, address: unknown) => {
    const thread: Thread<unknown> = { accountId, workItemId: null, channel, address }
    const outgoing: Outgoing = { text: `Hello on ${channel}`, files: [] }
    assert.equal(await s.sender.send(`test:${channel}`, thread, outgoing, 'legan'), 'sent')
  }
  await say('telegram', { chatId: an.id, personMessageId: null })
  await say('email', { to: 'an@khachhang.vn', subject: 'Hello', lastMessageId: null, references: [] })
  const { rows } = await s.platform.db.query<{ channel: string; work_item_id: string | null; telegram_message_id: string | null; email_message_id: string | null }>('select channel, work_item_id, telegram_message_id, email_message_id from channels_outbound order by channel')
  assert.deepEqual(rows.map(r => [r.channel, r.work_item_id]), [['email', null], ['telegram', null]])
  assert.equal(s.platform.mail.sent[0]?.replyTo, 'task@in.legan.app')

  await postUpdate(s, privateMessage(an, { text: 'A reply on Telegram', reply_to_message: { message_id: Number(rows[1]?.telegram_message_id) } }, 301))
  await sendEmail(s, NEW.replace('\nSubject:', `\nIn-Reply-To: ${rows[0]?.email_message_id}\nSubject:`))
  await settle(s)
  const entries = await history()
  const id = (find: (e: Entry) => boolean) => entries.find(find)?.id
  const telegram = entries.find(e => e.text === 'A reply on Telegram')
  const mail = entries.find(e => e.author === 'person' && e.channel === 'email')
  assert.deepEqual([telegram?.belongsTo, telegram?.itemId], [id(e => e.text === 'Hello on telegram'), 'ISS-1'])
  assert.deepEqual([mail?.belongsTo, mail?.itemId], [id(e => e.author === 'legan' && e.channel === 'email' && e.itemId === null), null])
  assert.deepEqual((await s.records.list(accountId, 'issues')).map(issue => issue.id), ['ISS-1'])
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /so I started nothing\. To start work, send a new mail to task@in\.legan\.app/)
})

test('a message finished with no item is finished, once', async t => {
  const { s, accountId, history } = await person(t)
  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { text: 'What is waiting for me?' }, 401))
  const claim = await s.handle.claimNextInbound()
  assert.ok(claim)
  assert.deepEqual([await s.handle.finishInbound(claim, null), await s.handle.finishInbound(claim, null), await s.handle.finishInbound(claim, 'ISS-1')], [true, true, false])
  assert.equal(await s.handle.claimNextInbound(), null)
  assert.equal((await history()).at(-1)?.itemId, null)
})

const OLD = [identity, workspace, files, machines, runs, decks, documents]
const LAST_OLD = 10

test('the migration keeps every old row, replies to old messages find their item, and old messages are copied in once', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'legan-old-channels-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  cpSync(channels.migrations, folder, { recursive: true, filter: file => !file.endsWith('.sql') || Number(file.split('/').at(-1)?.slice(0, 3)) <= LAST_OLD })
  const before = await testPlatform()
  await migrate(before.db, [...OLD, { name: 'channels', migrations: pathToFileURL(`${folder}/`) }])
  const mail = { envelope: { to: 'task@in.legan.app', rawSize: 10 }, parsed: { messageId: '<old.1@khachhang.vn>', from: { address: 'an@khachhang.vn', name: 'An' }, fromCount: 1, subject: 'Old request', date: null, inReplyTo: [], references: [], text: 'Words of an old mail', textTruncated: false, hasHtml: false, attachments: [], attachmentCount: 0, automatic: [] } }
  const chat = (text: string, id: number) => ({ botId: BOT_ID, updateId: id, chatId: an.id, userId: an.id, username: 'an_vn', messageId: id, message: { kind: 'text', text } })
  const inbound = (id: string, channel: string, status: string, item: string | null, payload: unknown, second: number, reason: string | null = null) =>
    before.db.query(
      `insert into channels_inbound (id, channel, source_id, account_id, status, reason, kind, work_item_id, payload, received_at) values ($1, $2, $1, 'acct_old', $3, $4, 'new', $5, $6, $7)`,
      [id, channel, status, reason, item, JSON.stringify(payload), new Date(Date.UTC(2026, 10, 1, 0, 0, second))],
    )
  await inbound('inb_1', 'email', 'processed', 'ISS-1', mail, 1)
  await inbound('inb_2', 'telegram', 'processed', 'ISS-2', chat('An old forward, perhaps', 2), 3)
  await inbound('inb_3', 'email', 'processed', 'ISS-3', {}, 4)
  await inbound('inb_4', 'telegram', 'processed', 'ISS-3', {}, 5)
  await inbound('inb_5', 'email', 'held', null, mail, 6, 'unknown_sender')
  const send = (key: string, channel: string, payload: unknown, second: number) =>
    before.db.query("insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at) values ($1, 'acct_old', 'ISS-2', $2, 'sent', $3, $4)", [key, channel, JSON.stringify(payload), new Date(Date.UTC(2026, 10, 1, 0, 1, second))])
  await send('channels:reply:run_1:0', 'telegram', { kind: 'text', text: 'Part one.' }, 1)
  await send('channels:reply:run_1:1', 'telegram', { kind: 'file', fileId: 'file_1', name: 'memo.docx', caption: 'memo.docx' }, 1)
  await send('channels:reply:run_2', 'email', { to: 'an@khachhang.vn', subject: 'Re: Old request', text: 'Words of an old reply', messageId: '<legan.1@in.legan.app>', inReplyTo: '<old.1@khachhang.vn>', references: [], replyTo: 'x', files: [{ name: 'old.txt' }, { fileId: 'file_2', name: 'new.txt' }] }, 2)
  await send('channels:reply:run_3', 'email', {}, 3)
  await before.db.query("insert into channels_outbound (id, account_id, work_item_id, channel, bot_id, chat_id, telegram_message_id, created_at) values ('out_1', 'acct_old', 'ISS-2', 'telegram', $1, $2, 900, now())", [BOT_ID, an.id])
  await before.close()

  const s = await setup(t, { database: before.database })
  const db = s.platform.db
  const counts = async () => (await db.query('select (select count(*)::int from channels_inbound) as inbound, (select count(*)::int from channels_sends) as sends, (select count(*)::int from channels_outbound) as outbound')).rows[0]
  assert.deepEqual(await counts(), { inbound: 5, sends: 4, outbound: 1 })

  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  for (const table of ['channels_inbound', 'channels_sends', 'channels_outbound']) await db.query(`update ${table} set account_id = $1`, [accountId])
  await Promise.all([s.copy(), s.copy()])
  await s.copy()
  await db.query('update channels_inbound set recorded = false')
  await s.copy()
  const [listed] = await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'old-issue', collection: 'issues', id: 'ISS-2', op: 'put', data: { team: null, title: 'Old request', status: 'done', priority: 'none', assignee: null, creator: null, labels: [] } }])
  assert.equal(listed?.status, 'applied')
  const entries = ((await (await s.app.request('/api/bot/history', { headers })).json()) as { entries: Entry[] }).entries.toReversed()
  assert.deepEqual(entries.map(e => [e.author, e.origin, e.itemId, e.text, e.content, entries.findIndex(p => p.id === e.belongsTo)]), [
    ['person', 'outside', 'ISS-1', null, { subject: 'Old request', from: { address: 'an@khachhang.vn', name: 'An' }, files: [] }, -1],
    ['person', 'outside', 'ISS-2', 'An old forward, perhaps', { files: [] }, -1],
    ['legan', 'outside', 'ISS-2', 'Part one.', { files: [{ fileId: 'file_1', name: 'memo.docx' }] }, -1],
    ['legan', 'outside', 'ISS-2', null, { subject: 'Re: Old request', to: 'an@khachhang.vn', files: ['old.txt', { fileId: 'file_2', name: 'new.txt' }] }, 0],
  ])
  const saved = await (await s.app.request('/api/bot/export', { headers })).text()
  assert.match(saved, /Files: old\.txt, new\.txt/)
  assert.doesNotMatch(saved, /file_2/)
  assert.deepEqual(await counts(), { inbound: 5, sends: 4, outbound: 1 })

  await onTelegram(s, accountId)
  await postUpdate(s, privateMessage(an, { text: 'A reply to an old message', reply_to_message: { message_id: 900 } }, 501))
  assert.equal((await s.handle.claimNextInbound())?.continuesItemId, 'ISS-2')
})

const FORWARD = ['', 'Begin forwarded message:', '', 'From: Mara Quill <mara@northwind-legal.example>', 'Subject: Lease on Pier Street', 'Date: 14 December 2026 at 09:12:00 GMT+7', 'To: An <an@khachhang.vn>', '', 'The landlord wants to end the lease.'].join('\n')

function mailWith(id: string, subject: string, body: string, headers: string[] = []): string {
  return [
    'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn',
    'From: An <an@khachhang.vn>', 'To: task@in.legan.app', `Subject: ${subject}`, `Message-ID: <${id}@khachhang.vn>`, ...headers,
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b1"', '',
    '--b1', 'Content-Type: text/plain; charset=UTF-8', '', body,
    '--b1', 'Content-Type: text/plain; name="lease.txt"', 'Content-Disposition: attachment; filename="lease.txt"', '', 'Clause 4', '--b1--', '',
  ].join('\r\n')
}

test('a mail with no words, Legan’s question what to do with it, and the words that follow are cards in one thread', async t => {
  const { s, accountId, history } = await person(t)
  const computer = await runner(s, accountId)
  await computer.claim()
  const cards = async () => {
    const entries = await history()
    assert.ok(entries.every(e => e.kind === 'card' && e.subkind === 'mail' && e.text === null))
    assert.doesNotMatch(JSON.stringify(entries), /landlord|What should Legan do|Summarise/)
    return entries.map(e => [e.author, e.origin, e.itemId, e.content['subject'], e.content['files'], entries.findIndex(p => p.id === e.belongsTo)])
  }

  await sendEmail(s, mailWith('bare-1', 'Fwd: Lease on Pier Street', FORWARD))
  await settle(s)
  const asked = s.platform.mail.sent.at(-1)
  assert.match(asked?.text ?? '', /What should Legan do with it\?/)
  assert.deepEqual(await computer.claim(), [])
  const question = [
    ['person', 'outside', 'ISS-1', 'Fwd: Lease on Pier Street', ['lease.txt'], -1],
    ['legan', 'legan', 'ISS-1', asked?.subject, [], 0],
  ]
  assert.deepEqual(await cards(), question)

  s.platform.clock.advance(1000)
  const address = asked?.replyTo ?? ''
  await sendEmail(s, mailWith('words-1', 'Re: Lease', 'Summarise it.', [`In-Reply-To: ${asked?.headers?.['Message-ID']}`]), { to: address })
  await settle(s)
  assert.equal((await computer.claim()).length, 1)
  const answered = [...question, ['person', 'outside', 'ISS-1', 'Re: Lease', ['lease.txt'], 1]]
  assert.deepEqual(await cards(), answered)

  s.platform.clock.advance(1000)
  await sendEmail(s, mailWith('bare-2', 'Fwd: Lease on Pier Street', FORWARD), { to: address })
  await settle(s)
  const again = s.platform.mail.sent.at(-1)
  assert.match(again?.text ?? '', /^Legan added this to ISS-1 .* What should Legan do with it\?/)
  assert.deepEqual(await cards(), [
    ...answered,
    ['person', 'outside', 'ISS-1', 'Fwd: Lease on Pier Street', ['lease.txt'], -1],
    ['legan', 'legan', 'ISS-1', again?.subject, [], 3],
  ])
})

test('an old row that cannot be read is skipped and named in the log without its words, and the rows after it are copied', async t => {
  const { s, accountId, history } = await person(t)
  const { db, log } = s.platform
  const warned: unknown[] = []
  t.mock.method(log, 'warn', (event: string, fields: unknown) => warned.push([event, fields]))
  const inbound = (id: string, channel: string, payload: unknown, second: number) =>
    db.query("insert into channels_inbound (id, channel, source_id, account_id, status, kind, work_item_id, payload, received_at) values ($1, $2, $1, $3, 'processed', 'new', 'ISS-1', $4, $5)", [id, channel, accountId, JSON.stringify(payload), new Date(Date.UTC(2026, 10, 1, 0, 0, second))])
  const send = (key: string, payload: unknown, second: number) =>
    db.query("insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at) values ($1, $2, 'ISS-1', 'telegram', 'sent', $3, $4)", [key, accountId, JSON.stringify(payload), new Date(Date.UTC(2026, 10, 1, 0, 1, second))])
  await inbound('inb_broken', 'email', { parsed: { from: { address: 'an@khachhang.vn' }, subject: 'Private words', attachments: 5 } }, 1)
  await inbound('inb_whole', 'telegram', { botId: BOT_ID, chatId: an.id, messageId: 2, message: { kind: 'text', text: 'After the broken one' } }, 2)
  await send('channels:reply:run_1:0', null, 1)
  await send('channels:reply:run_2:0', { kind: 'text', text: 'An answer after the broken one' }, 2)

  await s.copy()
  assert.deepEqual((await history()).map(e => e.text), ['After the broken one', 'An answer after the broken one'])
  assert.deepEqual(warned, [
    ['channels.copy_unreadable', { id: 'inb_broken', error: 'TypeError' }],
    ['channels.copy_unreadable', { id: 'channels:reply:run_1', error: 'TypeError' }],
  ])
  const left = await db.query('select 1 from channels_inbound where not recorded union all select 1 from channels_sends where not recorded')
  assert.equal(left.rows.length, 0)
  await s.copy()
  assert.equal(warned.length, 2)
})
