import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { migrate, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import type { RunView } from '../runs/index.ts'
import { ALBUM_AFTER_RESTART_MS, ALBUM_QUIET_MS, CLAIM_LEASE_MS, MAX_CLAIM_ATTEMPTS } from './queue.ts'
import { TELL_TOPIC, type Tell } from './tell.ts'
import { BOT_TOKEN, fixture, linkBot, postTo, postUpdate, privateMessage, runner, sendEmail, setup, signIn, webhookOf, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const HOUR = 60 * 60_000

const drain = (s: Setup) => s.platform.outbox.drain()
const texts = (s: Setup) => s.telegramCalls.filter(c => c.method === 'sendMessage').map(c => String(c.body['text']))
const issues = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'issues')).filter(r => !r.deleted)
const runIds = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'agentRuns')).map(r => r.id as RunView['id'])
const statuses = async (s: Setup) => (await s.platform.db.query<{ status: string }>("select status from channels_inbound where reason is distinct from 'linked' order by seq")).rows.map(r => r.status)

async function work(s: Setup) {
  while (await s.handle.processNext()) {}
  await drain(s)
}

async function ready(s: Setup) {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  await drain(s)
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0
  const computer = await runner(s, accountId)
  await computer.claim()
  return { accountId, computer }
}

const photo = (n: number, fields: Record<string, unknown> = {}) =>
  privateMessage(an, { media_group_id: 'album-1', photo: [{ file_id: `small-${n}`, file_unique_id: `s${n}` }, { file_id: `P${n}`, file_unique_id: `p${n}` }], ...fields }, n)

const clip = (n: number, caption?: string) => privateMessage(an, { media_group_id: 'album-1', video: { file_id: `M${n}`, file_unique_id: `m${n}` }, ...(caption ? { caption } : {}) }, n)

const fetched = (s: Setup) => s.telegramCalls.filter(c => c.method === 'getFile').map(c => c.body['file_id'])

for (const [field, value, answer] of [
  ['voice', { file_id: 'V', file_unique_id: 'v', duration: 3 }, 'I can’t use voice messages yet. Please write it as text.'],
  ['audio', { file_id: 'A', file_unique_id: 'a', duration: 3 }, 'I can’t use audio files yet. Please write it as text.'],
  ['video', { file_id: 'M', file_unique_id: 'm', duration: 3 }, 'I can’t use videos yet. Please write it as text.'],
  ['video_note', { file_id: 'N', file_unique_id: 'n', duration: 3 }, 'I can’t use video messages yet. Please write it as text.'],
  ['sticker', { file_id: 'S', file_unique_id: 's', emoji: '👍' }, 'I can’t use stickers yet. Please write it as text.'],
  ['location', { latitude: 10.77, longitude: 106.7 }, 'I can’t use locations yet. Please write it as text.'],
] as const) {
  test(`Telegram: ${field} gets one clear answer and starts nothing`, async t => {
    const s = await setup(t)
    const { accountId } = await ready(s)
    const update = privateMessage(an, { [field]: value }, 41)
    await postUpdate(s, update)
    await postUpdate(s, update)
    await work(s)
    assert.deepEqual(texts(s), [answer])
    assert.deepEqual(s.telegramCalls[0]?.body['reply_parameters'], { message_id: 41, allow_sending_without_reply: true })
    assert.equal((await issues(s, accountId)).length, 0)
  })
}

test('Telegram: an album is one request with every photo, in the order it was sent, whatever order it arrives in', async t => {
  const s = await setup(t)
  const { accountId, computer } = await ready(s)
  for (const update of [photo(3), photo(1), photo(2, { caption: 'So sánh ba hóa đơn này' }), photo(1)]) await postUpdate(s, update)
  await work(s)
  assert.equal((await issues(s, accountId)).length, 0, 'the album may not be complete yet')
  s.platform.clock.advance(ALBUM_QUIET_MS)
  await work(s)
  assert.deepEqual((await issues(s, accountId)).map(i => i.data?.['title']), ['So sánh ba hóa đơn này'])
  assert.deepEqual(fetched(s), ['P1', 'P2', 'P3'])
  const [spec, ...others] = await computer.claim()
  assert.equal(others.length, 0)
  assert.equal(spec?.inputs.length, 3)
  assert.equal(texts(s).length, 1)
  assert.deepEqual(await statuses(s), ['processed', 'processed', 'processed'])
  await work(s)
  assert.equal((await runIds(s, accountId)).length, 1)
})

test('Telegram: a video in an album is answered once, and its caption still reaches the photos’ request', async t => {
  const s = await setup(t)
  const { accountId, computer } = await ready(s)
  for (const update of [clip(1, 'Mô tả công trình'), clip(2), photo(3), photo(4)]) await postUpdate(s, update)
  await drain(s)
  assert.deepEqual(texts(s), ['I can’t use videos yet. Please write it as text.'])
  s.platform.clock.advance(ALBUM_QUIET_MS)
  await work(s)
  assert.deepEqual((await issues(s, accountId)).map(i => i.data?.['title']), ['Mô tả công trình'])
  assert.equal((await computer.claim())[0]?.inputs.length, 2)
})

test('Telegram: an album that a server restart cuts in two is still one request', async t => {
  const first = await setup(t)
  const { accountId } = await ready(first)
  first.platform.clock.advance(-1_000)
  await postUpdate(first, photo(1, { caption: 'So sánh hai hóa đơn này' }))
  const hook = webhookOf(first)
  const database = /@[^/]*\/([^?]+)/.exec(first.platform.config.databaseUrl.reveal())?.[1] ?? ''
  await first.platform.close()

  const second = await setup(t, { database })
  second.platform.clock.advance(ALBUM_QUIET_MS)
  await work(second)
  assert.equal((await issues(second, accountId)).length, 0, 'Telegram may still hold the rest of the album')
  await postTo(second, hook, photo(2))
  second.platform.clock.advance(ALBUM_AFTER_RESTART_MS)
  await work(second)
  assert.equal((await issues(second, accountId)).length, 1)
  assert.equal((await runIds(second, accountId)).length, 1)
  assert.deepEqual(fetched(second), ['P1', 'P2'])
})

test('Telegram: a photo that arrives after its album was taken goes to the same item and starts no second run beside the first', async t => {
  const s = await setup(t)
  const { accountId, computer } = await ready(s)
  await postUpdate(s, photo(1, { caption: 'So sánh hai hóa đơn này' }))
  s.platform.clock.advance(ALBUM_QUIET_MS)
  await work(s)
  assert.equal((await computer.claim()).length, 1)
  await postUpdate(s, photo(2))
  s.platform.clock.advance(ALBUM_QUIET_MS)
  await work(s)
  assert.deepEqual((await issues(s, accountId)).map(i => i.id), ['ISS-1'])
  assert.equal((await runIds(s, accountId)).length, 1)
  assert.match(texts(s).at(-1) ?? '', /^Legan is still working on ISS-1 .* Your message is saved on it, and Legan starts on it when the current work finishes\.$/)
})

test('Telegram: a late photo waits while its album is still being tried, and a retry keeps the album it started with', async t => {
  const s = await setup(t)
  const { accountId } = await ready(s)
  await postUpdate(s, photo(1, { caption: 'So sánh hai hóa đơn này' }))
  s.platform.clock.advance(ALBUM_QUIET_MS)
  s.telegramAnswer.next = () => ({ status: 500, body: { ok: false, error_code: 500, description: 'Internal' } })
  assert.equal(await s.handle.processNext(), true)
  await postUpdate(s, photo(2))
  s.platform.clock.advance(ALBUM_QUIET_MS)
  assert.equal(await s.handle.processNext(), false)
  s.platform.clock.advance(CLAIM_LEASE_MS)
  await work(s)
  assert.deepEqual((await issues(s, accountId)).map(i => i.id), ['ISS-1'])
  assert.deepEqual(fetched(s), ['P1', 'P1', 'P2'])
  assert.deepEqual(await statuses(s), ['processed', 'processed'])
})

test('Telegram: a second "yes" right after the first is a message of its own, and the same update twice is not', async t => {
  const s = await setup(t)
  const { accountId, computer } = await ready(s)
  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo quý 4' }, 61))
  await work(s)
  assert.equal((await computer.claim()).length, 1)
  for (const update of [privateMessage(an, { text: 'Có' }, 62), privateMessage(an, { text: 'Có' }, 63), privateMessage(an, { text: 'Có' }, 63)]) {
    await postUpdate(s, update)
    await work(s)
  }
  assert.ok(!texts(s).some(text => text.startsWith('You already sent this')))
  const said = (await s.records.list<string>(accountId, 'activity')).filter(r => r.data?.['kind'] === 'comment' && r.data['text'] === 'Có')
  assert.equal(said.length, 2)
  assert.equal((await issues(s, accountId)).length, 1)
})

test('Telegram: the same file sent twice within ten minutes is still answered once', async t => {
  const s = await setup(t)
  const { accountId } = await ready(s)
  const file = { caption: 'Tóm tắt file này', document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'hop-dong.docx', file_size: 19 } }
  for (const id of [71, 72]) {
    await postUpdate(s, privateMessage(an, file, id))
    await work(s)
  }
  assert.equal((await runIds(s, accountId)).length, 1)
  assert.equal(texts(s).at(-1), 'You already sent this. It is ISS-1 (Tóm tắt file này).')
})

async function failEveryTry(s: Setup) {
  for (let i = 0; i < MAX_CLAIM_ATTEMPTS; i++) {
    s.telegramAnswer.next = () => ({ status: 500, body: { ok: false, error_code: 500, description: 'Internal' } })
    assert.equal(await s.handle.processNext(), true)
    s.platform.clock.advance(CLAIM_LEASE_MS)
  }
  s.telegramAnswer.next = null
}

test('Telegram: a message that fails five times is answered once, by name, and never tried again', async t => {
  const s = await setup(t)
  const { accountId } = await ready(s)
  await postUpdate(s, privateMessage(an, { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'hop-dong.docx', file_size: 19 } }, 81))
  await failEveryTry(s)
  for (let i = 0; i < 3; i++) await work(s)
  assert.deepEqual(texts(s), ['I could not read your message about “hop-dong.docx”. Please send it again.'])
  assert.deepEqual(await statuses(s), ['failed'])
  assert.equal((await issues(s, accountId)).length, 0)
})

test('email: a message that fails five times is answered once, in its own thread, and an answer to that makes work', async t => {
  const s = await setup(t)
  const { accountId } = await ready(s)
  await sendEmail(s, NEW)
  await s.platform.db.query("update channels_inbound set attempts = $1 where channel = 'email'", [MAX_CLAIM_ATTEMPTS])
  for (let i = 0; i < 3; i++) await work(s)
  assert.deepEqual(s.platform.mail.sent.map(m => [m.to, m.from, m.subject, m.text, m.headers?.['In-Reply-To']]), [
    ['an@khachhang.vn', 'Legan <task@in.legan.app>', 'Re: Rà soát hợp đồng thuê nhà trước thứ Sáu', 'I could not read your message about “Rà soát hợp đồng thuê nhà trước thứ Sáu”. Please send it again.', '<CAF1a2b3c4d5@mail.khachhang.vn>'],
  ])
  assert.deepEqual(await statuses(s), ['failed'])
  const [told] = s.platform.mail.sent
  const ids = `In-Reply-To: ${told?.headers?.['Message-ID'] ?? '<told@in.legan.app>'}\r\nReferences: ${told?.headers?.['References']}`
  await sendEmail(s, NEW.replace(/^Message-ID: .*$/m, `Message-ID: <again@mail.khachhang.vn>\r\n${ids}`))
  await work(s)
  assert.equal((await issues(s, accountId)).length, 1)
})

test('above the hourly limit messages wait, the person is told once on each channel, and they start when the hour frees up', async t => {
  const s = await setup(t, { perHour: { work: 2, chat: 60 } })
  const { accountId } = await ready(s)
  for (const n of [1, 2, 3, 4]) {
    await postUpdate(s, privateMessage(an, { text: `/new Việc ${n}` }, 90 + n))
    await work(s)
    s.platform.clock.advance(60_000)
  }
  const told = () => texts(s).filter(text => text.startsWith('That is a lot of requests'))
  assert.equal((await issues(s, accountId)).length, 2)
  assert.deepEqual(told(), ['That is a lot of requests for one hour. Legan keeps the ones above 2 and starts them by itself, oldest first. You do not need to send them again.'])
  await sendEmail(s, NEW)
  await work(s)
  await work(s)
  assert.equal(s.platform.mail.sent.length, 1)
  assert.match(s.platform.mail.sent[0]?.text ?? '', /^That is a lot of requests/)

  s.platform.clock.advance(HOUR)
  await work(s)
  assert.deepEqual((await issues(s, accountId)).map(i => i.data?.['title']).toSorted(), ['Việc 1', 'Việc 2', 'Việc 3', 'Việc 4'])
  assert.equal(told().length, 1)
})

test('one person at the limit does not hold up another, and chat turns are counted apart from work', async t => {
  const s = await setup(t, { perHour: { work: 1, chat: 60 } })
  const { accountId } = await ready(s)
  await s.platform.db.query("insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at, kind) values ('chat-1', $1, 'ISS-0', 'inb-0', $2, 'chat')", [accountId, s.platform.clock.now()])
  await postUpdate(s, privateMessage(an, { text: '/new Việc 1' }, 95))
  await postUpdate(s, privateMessage(an, { text: '/new Việc 2' }, 96))
  const { accountId: other } = await signIn(s, 'binh@khachhang.vn')
  await sendEmail(s, NEW.replaceAll('an@khachhang.vn', 'binh@khachhang.vn'), { from: 'binh@khachhang.vn' })
  await work(s)
  assert.deepEqual((await issues(s, accountId)).map(i => i.data?.['title']), ['Việc 1'])
  assert.equal((await issues(s, other)).length, 1)
})

test('the limit does not hold a message whose work had already begun when it was cut off', async t => {
  const s = await setup(t, { perHour: { work: 1, chat: 60 } })
  const { accountId } = await ready(s)
  await postUpdate(s, privateMessage(an, { text: 'Việc 1' }, 98))
  await s.handle.processNext()
  await s.platform.db.query("update channels_inbound set status = 'accepted', work_item_id = null where status = 'processed'")
  await work(s)
  assert.deepEqual(await statuses(s), ['processed'])
  assert.equal((await runIds(s, accountId)).length, 1)
  assert.ok(!texts(s).some(text => text.startsWith('That is a lot of requests')))
})

test('what is queued to tell a person carries the account it belongs to', async t => {
  const s = await setup(t, { perHour: { work: 1, chat: 60 } })
  const { accountId } = await ready(s)
  for (const id of [111, 112, 113]) await postUpdate(s, privateMessage(an, { text: `/new Việc ${id}` }, id))
  await s.platform.db.query('update channels_inbound set attempts = $1 where source_id like $2', [MAX_CLAIM_ATTEMPTS, '%:113'])
  while (await s.handle.processNext()) {}
  const queued = await s.platform.outbox.waiting<Tell>([TELL_TOPIC])
  assert.deepEqual(queued.map(q => [q.what, q.accountId]).toSorted(), [['failed', accountId], ['limit', accountId]])
})

test('a mail with no words that arrives while an album waits goes along with one run, not two', async t => {
  const s = await setup(t)
  const { accountId, computer } = await ready(s)
  await postUpdate(s, privateMessage(an, { text: 'So sánh hóa đơn' }, 121))
  await work(s)
  const next = async () => {
    const [spec] = await computer.claim()
    assert.ok(spec)
    await computer.finish(spec, 'Xong.')
    await drain(s)
    return spec.inputs.map(i => i.path)
  }
  await next()
  const { rows } = await s.platform.db.query<{ telegram_message_id: string }>("select telegram_message_id from channels_outbound where work_item_id = 'ISS-1' order by telegram_message_id desc limit 1")
  const reply = { reply_to_message: { message_id: Number(rows[0]?.telegram_message_id) } }
  await postUpdate(s, photo(122, { caption: 'Thêm hóa đơn này', ...reply }))
  const address = await s.handle.replyAddress(accountId, 'ISS-1')
  const [head = ''] = NEW.split('\r\n\r\n')
  const bare = `${head.replace(/^Subject:.*(?:\r\n[ \t].*)*/m, 'Subject: Re: x').replace(/^Content-Type:.*(?:\r\n[ \t].*)*/m, 'Content-Type: text/plain; name="ghi-chu.txt"\r\nContent-Disposition: attachment; filename="ghi-chu.txt"')}\r\n\r\nkept\r\n`
  await sendEmail(s, bare, { to: address })
  await work(s)
  assert.equal((await computer.claim()).length, 0, 'a mail with no words starts no run')
  s.platform.clock.advance(ALBUM_QUIET_MS)
  await work(s)
  const inputs = [await next()]
  for (const id of [123, 124]) {
    await postUpdate(s, privateMessage(an, { text: `Ý ${id}`, ...reply }, id))
    await work(s)
    inputs.push(await next())
  }
  assert.equal(inputs.flat().filter(path => path === 'inputs/ghi-chu.txt').length, 1)
  assert.equal(inputs[0]?.some(path => path.endsWith('.jpg') || path.endsWith('.docx')), true)
})

test('Telegram: when it says how long to wait, the answer goes out after that time and not before, once', async t => {
  const s = await setup(t)
  await ready(s)
  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo quý 4' }, 97))
  while (await s.handle.processNext()) {}
  s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests: retry after 45', parameters: { retry_after: 45 } } })
  await drain(s)
  assert.equal(texts(s).length, 1)
  s.platform.clock.advance(44_000)
  await drain(s)
  assert.equal(texts(s).length, 1, 'Telegram asked for 45 seconds')
  s.platform.clock.advance(1_000)
  await drain(s)
  await drain(s)
  assert.equal(texts(s).length, 2, 'one refused, one sent')
})

const albums = async (s: Setup) => (await s.platform.db.query<{ album: string | null }>("select album from channels_inbound where kind <> 'start' order by seq")).rows.map(row => row.album)

test('Telegram: an album sent before its chat was linked is one request once Telegram sends it again', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await s.handle.connectTelegram(accountId, BOT_TOKEN)
  const sent = [photo(1, { caption: 'So sánh hai hóa đơn này' }), photo(2)]
  for (const update of sent) await postUpdate(s, update)
  assert.deepEqual(await statuses(s), ['held', 'held'])
  assert.deepEqual(await albums(s), [null, null])
  await linkBot(s, accountId, an)
  for (const update of sent) await postUpdate(s, update)
  assert.equal(new Set(await albums(s)).size, 1)
  assert.match((await albums(s))[0] ?? '', /album-1$/)
  s.platform.clock.advance(ALBUM_QUIET_MS)
  await work(s)
  assert.deepEqual((await issues(s, accountId)).map(i => i.data?.['title']), ['So sánh hai hóa đơn này'])
  assert.deepEqual(fetched(s), ['P1', 'P2'])
})

test('the album of a row without an account is emptied by the migration, and nothing else changes', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const all = new URL('./migrations/', import.meta.url)
  const dir = mkdtempSync(join(tmpdir(), 'legan-channels-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(all, dir, { recursive: true, filter: from => !from.endsWith('013_album_without_account.sql') })
  await migrate(platform.db, [{ name: 'channels', migrations: pathToFileURL(`${dir}/`) }])
  await platform.db.query(
    `insert into channels_inbound (id, channel, source_id, account_id, status, reason, kind, payload, received_at, album)
     values ('linked', 'telegram', 'a', 'acct', 'processed', null, 'document', '{"chatId": 1}', now(), '9:1:g'),
            ('stranger', 'telegram', 'b', null, 'held', 'unknown_sender', 'document', '{"chatId": 2}', now(), '9:2:g'),
            ('single', 'telegram', 'c', null, 'held', 'unknown_sender', 'text', '{"chatId": 3}', now(), null)`,
  )
  const rows = async () => (await platform.db.query<{ id: string; album: string | null }>('select * from channels_inbound order by id')).rows
  const before = await rows()
  await migrate(platform.db, [{ name: 'channels', migrations: all }])
  assert.deepEqual(await rows(), before.map(row => (row.id === 'stranger' ? { ...row, album: null } : row)))
  assert.deepEqual((await rows()).map(row => row.album), ['9:1:g', null, null])
})

test('a message that had already failed five times before this version is closed without a word', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const all = new URL('./migrations/', import.meta.url)
  const dir = mkdtempSync(join(tmpdir(), 'legan-channels-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(all, dir, { recursive: true, filter: from => !/\/\d+_[^/]*\.sql$/.test(from) || basename(from) < '010' })
  await migrate(platform.db, [{ name: 'channels', migrations: pathToFileURL(`${dir}/`) }])
  await platform.db.query(
    `insert into channels_inbound (id, channel, source_id, account_id, status, kind, payload, received_at, attempts)
     values ('old', 'email', 'a', 'acct', 'accepted', 'new', '{}', now(), 5), ('open', 'email', 'b', 'acct', 'accepted', 'new', '{}', now(), 4)`,
  )
  await migrate(platform.db, [{ name: 'channels', migrations: all }])
  const { rows } = await platform.db.query('select id, status from channels_inbound order by id')
  assert.deepEqual(rows, [{ id: 'old', status: 'failed' }, { id: 'open', status: 'accepted' }])
  platform.outbox.on(TELL_TOPIC, async () => assert.fail('nobody is told'))
  assert.equal(await platform.outbox.drain(), 0)
})
