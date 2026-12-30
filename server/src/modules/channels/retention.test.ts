import assert from 'node:assert/strict'
import { readdirSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { waitFor } from '../../platform/testing/index.ts'
import type { AccountId } from '../../platform/index.ts'
import { deleteOldText, startDeleting } from './retention.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const DAY = 24 * 60 * 60_000
const WORDS = 'Vui lòng'
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const NOTHING = { inbound: 0, sends: 0, strangers: 0, messages: 0, files: 0 }

type Inbound = { id: string; status: string; payload: unknown; raw_file_key: string | null; text_deleted_at: Date | null; work_item_id: string | null }
type Send = { key: string; status: string; payload: { text?: string }; text_deleted_at: Date | null }

let next = 0
const from = (address: string, raw = NEW) => raw.replace('<CAF1a2b3c4d5@', `<r${++next}@`).replace('<an@khachhang.vn>', `<${address}>`)
const withFile = (raw: string) => {
  const [head = '', ...body] = raw.split('\r\n\r\n')
  const type = /^Content-Type:.*(?:\r\n[ \t].*)*/im.exec(head)?.[0] ?? 'Content-Type: text/plain; charset=utf-8'
  const encoding = /^Content-Transfer-Encoding:.*/im.exec(head)?.[0]
  const outer = head.replace(type, 'Content-Type: multipart/mixed; boundary="outer"').replace(encoding ? `\r\n${encoding}` : '\0', '')
  return `${outer}\r\n\r\n--outer\r\n${type}${encoding ? `\r\n${encoding}` : ''}\r\n\r\n${body.join('\r\n\r\n')}\r\n--outer\r\nContent-Type: text/plain; name="notes.txt"\r\nContent-Disposition: attachment; filename="notes.txt"\r\n\r\nkept attachment\r\n--outer--\r\n`
}
const inbound = async (s: Setup) => (await s.platform.db.query<Inbound>('select id, status, payload, raw_file_key, text_deleted_at, work_item_id from channels_inbound order by seq')).rows
const sends = async (s: Setup) => (await s.platform.db.query<Send>('select key, status, payload, text_deleted_at from channels_sends order by key')).rows
const mailFolder = (s: Setup) => join(s.platform.config.filesDir, 'channels/email')
const rawFiles = (s: Setup): string[] => {
  try {
    return readdirSync(mailFolder(s))
  } catch {
    return []
  }
}
const sweep = (s: Setup) => deleteOldText(s.platform)

async function owner(s: Setup): Promise<AccountId> {
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  return accountId
}

async function answeredMail(s: Setup) {
  const accountId = await owner(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  const raw = withFile(NEW)
  assert.equal((await sendEmail(s, raw)).status, 202)
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [spec] = await computer.claim()
  assert.ok(spec)
  return { accountId, computer, spec, raw }
}

test('a mail and its reply keep their text on day 30 and lose it on day 31, and the item stays whole', async t => {
  const s = await setup(t)
  const { accountId, computer, spec, raw } = await answeredMail(s)
  await computer.finish(spec, 'Đã rà soát hợp đồng.')
  await s.platform.outbox.drain()
  assert.equal(s.platform.mail.sent.length, 1)
  const item = await s.records.get(accountId, 'issues', 'ISS-1')
  const activity = await s.records.list(accountId, 'activity')
  assert.ok(JSON.stringify(item).includes(WORDS))

  s.platform.clock.advance(30 * DAY)
  assert.deepEqual(await sweep(s), NOTHING)
  assert.ok(JSON.stringify((await inbound(s))[0]?.payload).includes(WORDS))
  assert.equal(rawFiles(s).length, 1)

  s.platform.clock.advance(DAY)
  const run = await s.runs.latestForIssue(accountId, 'ISS-1')
  const deleted = await sweep(s)
  assert.deepEqual([deleted.inbound, deleted.sends, deleted.files], [1, 1, 1])
  await s.platform.outbox.drain()
  const [row] = await inbound(s)
  assert.deepEqual([row?.status, row?.work_item_id, row?.payload, row?.raw_file_key], ['processed', 'ISS-1', {}, null])
  assert.ok(row?.text_deleted_at)
  assert.deepEqual((await sends(s)).map(x => [x.status, x.payload, x.text_deleted_at !== null]), [['sent', {}, true]])
  assert.deepEqual(rawFiles(s), [])

  assert.deepEqual(await s.records.get(accountId, 'issues', 'ISS-1'), item)
  assert.deepEqual(await s.records.list(accountId, 'activity'), activity)
  const attached = activity.flatMap(entry => ((entry.data as { attach?: Array<{ fileId: string; name: string }> } | null)?.attach ?? [])).find(file => file.name === 'notes.txt')
  const opened = await s.files.open(accountId, attached?.fileId as Parameters<Setup['files']['open']>[1])
  assert.equal(Buffer.concat(await opened!.stream.toArray()).toString().trim(), 'kept attachment')

  const again = await sendEmail(s, raw)
  assert.deepEqual([again.status, ((await again.json()) as { duplicate: boolean }).duplicate], [200, true])
  assert.equal(await s.handle.processNext(), false)
  assert.deepEqual(rawFiles(s), [])
  assert.deepEqual((await inbound(s)).map(x => x.payload), [{}])
  assert.deepEqual(await sweep(s), NOTHING)
  assert.deepEqual(await s.runs.latestForIssue(accountId, 'ISS-1'), run)
})

test('a held mail keeps its text on day 7 and loses it on day 8, and the same mail again makes no work even from a sender allowed since', async t => {
  const s = await setup(t)
  const raw = from('la@khachhang.vn')
  await sendEmail(s, raw)
  s.platform.clock.advance(7 * DAY)
  assert.equal((await sweep(s)).inbound, 0)
  assert.equal(rawFiles(s).length, 1)
  s.platform.clock.advance(DAY)
  const deleted = await sweep(s)
  assert.deepEqual([deleted.inbound, deleted.files], [1, 1])
  await s.platform.outbox.drain()
  const [row] = await inbound(s)
  assert.deepEqual([row?.status, row?.payload, row?.raw_file_key], ['held', {}, null])

  await signIn(s, 'la@khachhang.vn')
  assert.equal((await sendEmail(s, raw)).status, 200)
  assert.equal(await s.handle.processNext(), false)
  assert.deepEqual(rawFiles(s), [])
})

test('the held list shows a mail on day 6 and no longer on day 8', async t => {
  const s = await setup(t)
  const { headers } = await signIn(s, 'an@khachhang.vn')
  await sendEmail(s, from('an@khachhang.vn').replace('dmarc=pass', 'dmarc=fail'))
  const listed = async () => ((await (await s.app.request('/api/channels/email/held', { headers })).json()) as { held: unknown[] }).held.length
  s.platform.clock.advance(6 * DAY)
  assert.equal(await listed(), 1)
  s.platform.clock.advance(2 * DAY)
  assert.equal(await listed(), 0)
})

test('the same mail delivered twice at once is one row and one raw file, and other bytes under the same Message-ID leave none', async t => {
  const s = await setup(t)
  await owner(s)
  await Promise.all([sendEmail(s, NEW), sendEmail(s, NEW)])
  const [first] = rawFiles(s)
  await sendEmail(s, NEW.replace(/^Subject:/m, 'X-Second-Route: yes\r\nSubject:'))
  assert.deepEqual(rawFiles(s), [first])
  assert.equal((await inbound(s)).length, 1)
})

test('a raw file that two rows share goes with the last of them', async t => {
  const s = await setup(t)
  await sendEmail(s, from('la@khachhang.vn'))
  await s.platform.db.query(
    `insert into channels_inbound (id, channel, source_id, status, reason, kind, raw_file_key, payload, received_at)
     select 'inb_second', channel, 'second', status, reason, kind, raw_file_key, payload, received_at + interval '3 days' from channels_inbound`,
  )
  s.platform.clock.advance(8 * DAY)
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 1, strangers: 1 })
  assert.equal(rawFiles(s).length, 1)
  s.platform.clock.advance(3 * DAY)
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 1, files: 1 })
  await s.platform.outbox.drain()
  assert.deepEqual(rawFiles(s), [])
})

const failCommits = (s: Setup, when = 'true') =>
  s.platform.db.query(
    `create function fail_commit() returns trigger language plpgsql as $$ begin raise exception 'the commit fails'; end $$;
     create constraint trigger fail_commit after update on channels_inbound deferrable initially deferred for each row when (${when}) execute function fail_commit()`,
  )

async function oldMail(s: Setup, count: number, file = (n: number) => n) {
  const keys = Array.from({ length: count }, (_, i) => `channels/email/${file(i + 1)}.eml`)
  await Promise.all([...new Set(keys)].map(key => s.platform.files.put(key, Buffer.from(key))))
  await s.platform.db.query(
    `insert into channels_inbound (id, channel, source_id, account_id, status, kind, payload, received_at, raw_file_key)
     select 'inb_' || n, 'email', n::text, 'acct_x', 'processed', 'new', '{"text":"x"}', $1, key
     from unnest($2::text[]) with ordinality as mail(key, n) order by n`,
    [s.platform.clock.now(), keys],
  )
  s.platform.clock.advance(31 * DAY)
}

async function onlyThirdRemains(s: Setup) {
  await s.platform.outbox.drain()
  const rows = await inbound(s)
  assert.equal(rows.length, 120)
  for (const row of rows) {
    const kept = row.id === 'inb_3'
    assert.deepEqual([row.payload, row.raw_file_key, Boolean(row.text_deleted_at)], kept ? [{ text: 'x' }, 'channels/email/3.eml', false] : [{}, null, true])
  }
  assert.deepEqual(rawFiles(s), ['3.eml'])
}

test('one pass clears the other 119 messages and names only the one that remains, which a later pass clears', async t => {
  const s = await setup(t)
  await oldMail(s, 120)
  await failCommits(s, "new.id = 'inb_3'")
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 119, files: 119 })
  await onlyThirdRemains(s)
  const warnings = s.platform.logs.filter(entry => entry['event'] === 'channels.text_not_deleted')
  assert.deepEqual(warnings.map(entry => [entry['level'], entry['inboundId']]), [['warn', 'inb_3']])
  assert.deepEqual(await sweep(s), NOTHING)
  await onlyThirdRemains(s)
  await s.platform.db.query('drop trigger fail_commit on channels_inbound')
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 1, files: 1 })
  await s.platform.outbox.drain()
  assert.deepEqual(rawFiles(s), [])
})

test('two simultaneous passes count each cleared message once and leave no raw file of it', async t => {
  const s = await setup(t)
  await oldMail(s, 120)
  await failCommits(s, "new.id = 'inb_3'")
  const [a, b] = await Promise.all([sweep(s), sweep(s)])
  assert.equal(a.inbound + b.inbound, 119)
  assert.ok(a.files <= 119 && b.files <= 119)
  await onlyThirdRemains(s)
})

test('one pass reaches the five messages beyond 101 that must stay', async t => {
  const s = await setup(t)
  await oldMail(s, 106)
  await failCommits(s, "new.source_id::int <= 101")
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 5, files: 5 })
  const cleared = (await inbound(s)).filter(row => row.text_deleted_at)
  assert.deepEqual(cleared.map(row => row.id), ['inb_102', 'inb_103', 'inb_104', 'inb_105', 'inb_106'])
})

test('a shared file goes once with two cleared messages and stays if either message still names it', async t => {
  const s = await setup(t)
  await oldMail(s, 4, n => Math.ceil(n / 2))
  await failCommits(s, "new.id = 'inb_3'")
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 3, files: 1 })
  await s.platform.outbox.drain()
  assert.deepEqual((await inbound(s)).map(row => row.raw_file_key), [null, null, 'channels/email/2.eml', null])
  assert.deepEqual(rawFiles(s), ['2.eml'])
})

test('shutdown leaves the messages after the current row for the next pass', async t => {
  const s = await setup(t)
  await oldMail(s, 5)
  await failCommits(s, "new.id = 'inb_3'")
  const stop = new AbortController()
  const log = { ...s.platform.log, warn: () => stop.abort() }
  assert.deepEqual(await deleteOldText({ ...s.platform, shutdown: stop.signal, log }), { ...NOTHING, inbound: 2, files: 2 })
  assert.deepEqual((await inbound(s)).map(row => Boolean(row.text_deleted_at)), [true, true, false, false, false])
})

async function mailInConversation(s: Setup) {
  const { headers } = await signIn(s, 'an@khachhang.vn')
  assert.equal((await sendEmail(s, NEW)).status, 202)
  const { entries } = (await (await s.app.request('/api/bot/history', { headers })).json()) as { entries: Array<{ id: string; author: string }> }
  const mail = entries.filter(entry => entry.author === 'person')
  assert.equal(mail.length, 1)
  const remove = async (path: string) => (await s.app.request(`/api/bot/entries${path}`, { method: 'DELETE', headers })).status
  return { one: () => remove(`/${mail[0]?.id}`), all: () => remove('') }
}

test('the hourly pass keeps the row and its raw file when the commit fails', async t => {
  const s = await setup(t)
  await sendEmail(s, from('la@khachhang.vn'))
  const before = [await inbound(s), rawFiles(s)]
  assert.equal(rawFiles(s).length, 1)
  await failCommits(s)
  s.platform.clock.advance(8 * DAY)
  assert.equal((await sweep(s)).inbound, 0)
  await s.platform.outbox.drain()
  assert.deepEqual([await inbound(s), rawFiles(s)], before)
})

for (const which of ['one', 'all'] as const) {
  const what = which === 'one' ? 'a message' : 'the conversation'
  test(`deleting ${what} keeps the row and its raw file when the commit fails`, async t => {
    const s = await setup(t, { thread: 'on' })
    const remove = await mailInConversation(s)
    const before = [await inbound(s), rawFiles(s)]
    assert.equal(rawFiles(s).length, 1)
    await failCommits(s)
    assert.equal(await remove[which](), 500)
    await s.platform.outbox.drain()
    assert.deepEqual([await inbound(s), rawFiles(s)], before)
  })

  test(`deleting ${what} removes the raw file after the commit`, async t => {
    const s = await setup(t, { thread: 'on' })
    const remove = await mailInConversation(s)
    assert.equal(await remove[which](), which === 'one' ? 200 : 204)
    assert.deepEqual((await inbound(s)).map(row => [row.payload, row.raw_file_key]), [[{}, null]])
    await s.platform.outbox.drain()
    assert.deepEqual(rawFiles(s), [])
  })
}

test('a raw file that could not be removed goes on the next try, and no pass counts it twice', async t => {
  const s = await setup(t)
  await sendEmail(s, from('la@khachhang.vn'))
  const [name] = rawFiles(s)
  s.platform.clock.advance(8 * DAY)
  const old = new Date(s.platform.clock.now().getTime() - 8 * DAY)
  utimesSync(join(mailFolder(s), name!), old, old)
  const { remove } = s.platform.files
  s.platform.files.remove = async () => {
    throw new Error('the disk is away')
  }
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 1, files: 1, strangers: 1 })
  await s.platform.outbox.drain()
  assert.deepEqual(rawFiles(s), [name])
  s.platform.files.remove = remove
  assert.deepEqual(await sweep(s), NOTHING)
  assert.deepEqual(rawFiles(s), [name])
  s.platform.clock.advance(60_000)
  await s.platform.outbox.drain()
  assert.deepEqual(rawFiles(s), [])
})

test('a mail that arrives again before the removal keeps its raw file, which goes when that mail is cleared too', async t => {
  const s = await setup(t)
  const raw = from('la@khachhang.vn')
  await sendEmail(s, raw)
  const names = rawFiles(s)
  s.platform.clock.advance(8 * DAY)
  assert.equal((await sweep(s)).files, 1)
  await s.platform.db.query('delete from channels_inbound')
  assert.equal((await sendEmail(s, raw)).status, 202)
  await s.platform.outbox.drain()
  assert.deepEqual(rawFiles(s), names)
  assert.equal((await inbound(s)).length, 1)
  s.platform.clock.advance(8 * DAY)
  assert.equal((await sweep(s)).files, 1)
  await s.platform.outbox.drain()
  assert.deepEqual(rawFiles(s), [])
})

test('a mail still waiting is not touched, and one that failed five times goes', async t => {
  const s = await setup(t)
  await owner(s)
  await sendEmail(s, NEW)
  for (let tries = 1; tries < 5; tries++) {
    assert.ok(await s.handle.claimNextInbound())
    s.platform.clock.advance(2 * 60_000)
  }
  s.platform.clock.advance(40 * DAY)
  assert.deepEqual(await sweep(s), NOTHING)
  assert.ok(await s.handle.claimNextInbound())
  assert.deepEqual(await sweep(s), NOTHING, 'the fifth try is still running')
  s.platform.clock.advance(2 * 60_000)
  assert.equal(await s.handle.processNext(), false)
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 1, files: 1 })
})

test('a reply still being sent keeps its text and goes out whole, and loses it at the next pass', async t => {
  const s = await setup(t)
  const { computer, spec } = await answeredMail(s)
  await computer.finish(spec, 'Đã rà soát hợp đồng.')
  const { send } = s.platform.mail
  s.platform.mail.send = async () => {
    throw new Error('mail is down')
  }
  await s.platform.outbox.drain()
  s.platform.clock.advance(31 * DAY)
  assert.equal((await sweep(s)).sends, 0)
  s.platform.mail.send = send
  await s.platform.outbox.drain()
  assert.match(s.platform.mail.sent[0]?.text ?? '', /^Đã rà soát hợp đồng\./)
  assert.equal((await sweep(s)).sends, 1)
})

test('a Telegram message, its file name and its replies go after 30 days, and a held one after 7', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  await postUpdate(s, privateMessage(an, { caption: 'Đọc giúp tôi', document: { file_id: 'big', file_unique_id: 'big-1', file_name: 'hop-dong.docx', file_size: 30 * 1024 * 1024 } }, 8001))
  await postUpdate(s, privateMessage({ id: 7000000009 }, { text: 'chào bạn' }, 8002))
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const stored = async () => JSON.stringify([await s.platform.db.query('select payload, outcome from channels_inbound'), await s.platform.db.query('select payload from channels_sends')])
  s.platform.clock.advance(7 * DAY)
  assert.deepEqual(await sweep(s), NOTHING)
  assert.ok((await stored()).includes('chào bạn'))
  s.platform.clock.advance(DAY)
  assert.deepEqual(await sweep(s), { ...NOTHING, inbound: 1 })
  assert.ok(!(await stored()).includes('chào bạn'))
  s.platform.clock.advance(22 * DAY)
  assert.deepEqual(await sweep(s), NOTHING)
  for (const words of ['Đọc giúp tôi', 'hop-dong.docx', 'Nothing has started.']) assert.ok((await stored()).includes(words), words)
  s.platform.clock.advance(DAY)
  assert.equal((await sweep(s)).messages, 1)
  for (const words of ['Đọc giúp tôi', 'hop-dong.docx', 'Nothing has started.']) assert.ok(!(await stored()).includes(words), words)
  await postUpdate(s, privateMessage(an, { text: 'Đọc giúp tôi' }, 8001))
  assert.equal(await s.handle.processNext(), false)
})

test('the address of a stranger who got an answer goes after 2 days, and until then they get one answer a day', async t => {
  const s = await setup(t)
  const answers = () => s.platform.mail.sent.length
  await sendEmail(s, from('ban@khachhang.vn'))
  await s.platform.outbox.drain()
  assert.equal(answers(), 1)
  s.platform.clock.advance(2 * DAY)
  assert.deepEqual(await sweep(s), NOTHING)
  s.platform.clock.advance(60_000)
  assert.deepEqual(await sweep(s), { ...NOTHING, strangers: 1, messages: 1 })
  assert.equal((await s.platform.db.query('select 1 from channels_stranger_replies')).rowCount, 0)
  await sendEmail(s, from('ban@khachhang.vn'))
  await sendEmail(s, from('ban@khachhang.vn'))
  await s.platform.outbox.drain()
  assert.equal(answers(), 2)
})

test('a raw file that no row names goes once it is older than 7 days', async t => {
  const s = await setup(t)
  await sendEmail(s, from('la@khachhang.vn'))
  const [named] = rawFiles(s)
  const now = s.platform.clock.now().getTime()
  for (const [name, days] of [['old', 8], ['fresh', 6]] as const) {
    await s.platform.files.put(`channels/email/${name}.eml`, Buffer.from(name))
    const at = new Date(now - days * DAY)
    utimesSync(join(mailFolder(s), `${name}.eml`), at, at)
  }
  utimesSync(join(mailFolder(s), named!), new Date(now - 8 * DAY), new Date(now - 8 * DAY))
  assert.deepEqual(await sweep(s), { ...NOTHING, files: 1 })
  assert.deepEqual(rawFiles(s).toSorted(), ['fresh.eml', named].toSorted())
})

test('more rows than one batch all go, also when two passes run at the same time', async t => {
  const s = await setup(t)
  await s.platform.db.query(
    `insert into channels_inbound (id, channel, source_id, status, reason, kind, payload, received_at)
     select 'inb_' || n, 'telegram', 'many:' || n, 'ignored', 'empty', 'text', '{"text":"x"}', $1 from generate_series(1, 230) n`,
    [s.platform.clock.now()],
  )
  await s.platform.db.query(
    `insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at)
     select 'channels:reply:run_' || n, 'acct_x', 'ISS-1', 'telegram', 'sent', '{"text":"x"}', $1 from generate_series(1, 230) n`,
    [s.platform.clock.now()],
  )
  s.platform.clock.advance(31 * DAY)
  const both = await Promise.all([sweep(s), sweep(s)])
  assert.deepEqual([both[0].inbound + both[1].inbound, both[0].sends + both[1].sends], [230, 230])
  assert.ok((await inbound(s)).every(row => row.text_deleted_at))
})

const oldRow = (s: Setup, id: string) =>
  s.platform.db.query(
    `insert into channels_inbound (id, channel, source_id, status, reason, kind, payload, received_at) values ($1, 'telegram', $1, 'ignored', 'empty', 'text', '{"text":"x"}', '2026-11-01')`,
    [id],
  )
const isDeleted = async (s: Setup, id: string) => Boolean((await inbound(s)).find(row => row.id === id)?.text_deleted_at)
async function becomesDeleted(s: Setup, id: string): Promise<boolean> {
  for (let i = 0; i < 100 && !(await isDeleted(s, id)); i++) await sleep(50)
  return isDeleted(s, id)
}

async function holdRow(s: Setup, id: string): Promise<() => Promise<void>> {
  const held = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const done = s.platform.db.tx(async tx => {
    await tx.query('select 1 from channels_inbound where id = $1 for update', [id])
    held.resolve()
    await waitFor(`the test to release inbound row ${id}`, release.promise)
  })
  await waitFor(`the copy to lock inbound row ${id}`, held.promise, { during: done }).catch(error => {
    release.resolve()
    throw error
  })
  return () => {
    release.resolve()
    return waitFor(`the copy to unlock inbound row ${id}`, done)
  }
}

test('a server that starts again deletes what grew old while it was down', async t => {
  const first = await setup(t)
  await oldRow(first, 'inb_old')
  const second = await setup(t, { database: first.platform.database, worker: true })
  assert.ok(await becomesDeleted(second, 'inb_old'))
})

test('the first deletion waits for the copy that still holds the old rows', async t => {
  const first = await setup(t)
  await oldRow(first, 'inb_old')
  const letGo = await holdRow(first, 'inb_old')
  const second = await setup(t, { database: first.platform.database, worker: true })
  await sleep(500)
  await letGo()
  assert.ok(await becomesDeleted(second, 'inb_old'))
})

test('a copy that fails or never ends does not keep the deletion from running', async t => {
  const s = await setup(t)
  await oldRow(s, 'inb_failed')
  startDeleting(s.platform, Promise.reject(new Error('The copy failed.')))
  assert.ok(await becomesDeleted(s, 'inb_failed'))
  await oldRow(s, 'inb_free')
  await oldRow(s, 'inb_held')
  const letGo = await holdRow(s, 'inb_held')
  const copy = Promise.withResolvers<void>()
  startDeleting(s.platform, copy.promise, 50)
  assert.ok(await becomesDeleted(s, 'inb_free'))
  assert.equal(await isDeleted(s, 'inb_held'), false)
  await letGo()
  copy.resolve()
  assert.ok(await becomesDeleted(s, 'inb_held'))
})
