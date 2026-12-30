import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Secret, startModules, type AccountId, type ModuleHandle, type Platform } from '../../platform/index.ts'
import { countAccount, eraseAccount, outboxMessages, ownsAddress, testPlatform, type EraseOptions, waitFor } from '../../platform/testing/index.ts'
import { deleteOldText } from './retention.ts'
import { RAW_FILE_TOPIC } from './store.ts'
import { BOT_TOKEN, fixture, linkBot, MODULES, OTHER_TOKEN, postTo, postUpdate, privateMessage, runner, sendEmail, setup, signIn, TOKEN_KEY, webhookOf, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const OWNER = { id: 501, username: 'an' }
const STRANGER = { id: 777, username: 'la' }

let next = 0
const mailFrom = (address: string) => NEW.replace('<CAF1a2b3c4d5@', `<e${++next}@`).replace('<an@khachhang.vn>', `<${address}>`)

async function eraser(t: TestContext, s: Setup, afterStop = async () => {}) {
  const platform = await testPlatform({ database: s.platform.database, start: s.platform.clock.now(), channels: { ...s.platform.config.channels, tokenKey: new Secret(new Uint8Array(TOKEN_KEY)) } })
  t.after(() => platform.close())
  const handles: ModuleHandle[] = [{ erase: { stop: afterStop } }, ...startModules(MODULES, { ...platform, files: s.platform.files })]
  const own = { db: platform.db, log: platform.log, files: s.platform.files }
  return {
    handles,
    db: platform.db,
    recordLocks: platform.recordLocks,
    logs: platform.logs,
    outbox: platform.outbox,
    count: (accountId: AccountId) => countAccount(own, handles, accountId),
    erase: (accountId: AccountId, options: EraseOptions = {}) => eraseAccount(own, handles, accountId, { settleMs: 0, stopMs: 0, ...options }),
    confirms: (accountId: AccountId, address: string) => ownsAddress(own, handles, accountId, createHash('sha256').update(address).digest('hex')),
  }
}

const inbound = async (s: Setup, where: string) =>
  (await s.platform.db.query<{ id: string; source_id: string; raw_file_key: string | null }>(`select id, source_id, raw_file_key from channels_inbound where ${where} order by seq`)).rows
const onDisk = (s: Setup, key: string | null | undefined) => key !== null && key !== undefined && existsSync(join(s.platform.config.filesDir, key))

test('strangers’ messages to the erased account’s bot go, and those to another account’s bot stay', async t => {
  const s = await setup(t)
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  await linkBot(s, an.accountId, OWNER)
  await linkBot(s, binh.accountId, { id: 502, username: 'binh' }, OTHER_TOKEN)
  await postUpdate(s, privateMessage(STRANGER, { text: 'to An' }))
  await postUpdate(s, privateMessage(STRANGER, { text: 'to Binh' }), OTHER_TOKEN)
  const hook = webhookOf(s)
  const { erase } = await eraser(t, s)
  await erase(an.accountId)

  assert.deepEqual((await inbound(s, "status = 'held'")).map(row => row.source_id.split(':')[0]), [OTHER_TOKEN.split(':')[0]])
  assert.equal(s.webhooks.has(BOT_TOKEN), false, 'Telegram was told')
  assert.equal(s.webhooks.has(OTHER_TOKEN), true)
  const late = await postTo(s, hook, privateMessage(OWNER, { text: 'too late' }))
  assert.equal(late.status, 404)
  assert.deepEqual(await inbound(s, `account_id = '${an.accountId}'`), [])
})

test('a stranger’s message to a bot that nobody linked goes with the account', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  await s.handle.connectTelegram(an.accountId, BOT_TOKEN)
  await postUpdate(s, privateMessage(STRANGER, { text: 'hello?' }))
  assert.equal((await inbound(s, "status = 'held'")).length, 1)
  await s.platform.db.query("update channels_inbound set payload = '{}', sender = null")
  const { erase } = await eraser(t, s)
  await erase(an.accountId)
  assert.deepEqual(await inbound(s, 'true'), [], 'also once its text was deleted')
})

test('a second address somebody’s work came from goes from its run, its session and every other table', async t => {
  const s = await setup(t)
  const [binh, dung] = [await signIn(s, 'binh@khachhang.vn'), await signIn(s, 'dung@khachhang.vn')]
  const { verifyAddress } = await s.handle.addSender(binh.accountId, 'an@khachhang.vn')
  await sendEmail(s, mailFrom('an@khachhang.vn'), { to: verifyAddress! })
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  await sendEmail(s, mailFrom('dung@khachhang.vn'))
  while (await s.handle.processNext());
  await s.platform.outbox.drain()
  const holding = async (address: string) => {
    const { rows: tables } = await s.platform.db.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1")
    const found = await Promise.all(tables.map(async ({ name }) => ((await s.platform.db.query(`select 1 from "${name}" t where strpos(to_jsonb(t)::text, $1) > 0 limit 1`, [address])).rows.length ? [name] : [])))
    return found.flat()
  }
  const sessions = async (accountId: AccountId) => JSON.stringify((await s.records.list(accountId, 'agentSessions')).map(({ data }) => data))
  const before = await holding('an@khachhang.vn')
  assert.ok(before.filter(name => name.startsWith('runs_')).length >= 2, before.join(', '))
  assert.match(await sessions(binh.accountId), /"startedFrom":"an@khachhang\.vn"/)
  const { erase } = await eraser(t, s)
  await erase(binh.accountId)
  assert.deepEqual(await holding('an@khachhang.vn'), [])
  assert.equal(await sessions(binh.accountId), '[]')
  assert.match(await sessions(dung.accountId), /"startedFrom":"dung@khachhang\.vn"/)
})

test('every message the server queued about the account goes, delivered or waiting, and the other account’s stay', async t => {
  const s = await setup(t)
  const queue = async () => (await outboxMessages(s.platform)).map(({ topic, delivered, payload }) => ({ topic, delivered, text: JSON.stringify(payload) }))
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  await s.platform.outbox.drain()
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  const work = async (address: string) => {
    await sendEmail(s, mailFrom(address))
    await s.handle.processNext()
  }
  await work('an@khachhang.vn')
  await work('binh@khachhang.vn')
  await s.platform.outbox.drain()
  await work('an@khachhang.vn')
  await work('binh@khachhang.vn')
  const about = (rows: Awaited<ReturnType<typeof queue>>, ...marks: string[]) => rows.filter(row => marks.some(mark => row.text.includes(mark)))
  const before = await queue()
  const mine = about(before, an.accountId, 'an@khachhang.vn')
  const others = about(before, binh.accountId)
  assert.equal(mine.length + others.length, before.length, 'every message names its account or an address')
  for (const rows of [mine, others]) assert.deepEqual([...new Set(rows.map(row => row.delivered))].toSorted(), [false, true])
  assert.ok(mine.some(row => !row.text.includes(an.accountId)), 'the reply to the stranger names only the address')

  const { erase } = await eraser(t, s)
  await erase(an.accountId)
  assert.deepEqual(await queue(), others)
})

test('raw mail goes with its account, except a file that another account’s mail shares', async t => {
  const s = await setup(t)
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  await sendEmail(s, mailFrom('binh@khachhang.vn'))
  await sendEmail(s, mailFrom('an@khachhang.vn'), { to: 'nobody@in.legan.app' })
  const [own, shared, unowned] = await inbound(s, "payload->'parsed'->'from'->>'address' = 'an@khachhang.vn'")
  const [others] = await inbound(s, `account_id = '${binh.accountId}'`)
  assert.ok([own, shared, unowned, others].every(row => onDisk(s, row?.raw_file_key)))
  await s.platform.db.query('update channels_inbound set raw_file_key = $1 where account_id = $2', [shared?.raw_file_key, binh.accountId])

  const { count, erase } = await eraser(t, s)
  assert.equal((await count(an.accountId)).rawMails, 2)
  await erase(an.accountId)
  assert.deepEqual([own, shared, unowned].map(row => onDisk(s, row?.raw_file_key)), [false, true, false])
  assert.equal((await inbound(s, 'true')).length, 1)
  assert.equal((await inbound(s, `account_id = '${binh.accountId}'`)).length, 1)
  await erase(binh.accountId)
  assert.equal(onDisk(s, shared?.raw_file_key), false)
  assert.deepEqual((await outboxMessages(s.platform)).filter(row => row.topic === RAW_FILE_TOPIC), [])
})

test('raw mail cleared before the erase goes with its account while its removal still waits, and the other account’s waits on', async t => {
  const s = await setup(t, { thread: 'on' })
  const people = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')] as const
  const clear = async (address: string, headers: Record<string, string>) => {
    await sendEmail(s, mailFrom(address))
    const [row] = await inbound(s, 'raw_file_key is not null')
    assert.equal((await s.app.request('/api/bot/entries', { method: 'DELETE', headers })).status, 204)
    return row?.raw_file_key
  }
  const removed = await clear('an@khachhang.vn', people[0].headers)
  await s.platform.outbox.drain()
  assert.equal(onDisk(s, removed), false)
  const [own, others] = [await clear('an@khachhang.vn', people[0].headers), await clear('binh@khachhang.vn', people[1].headers)]
  assert.deepEqual([own, others].map(key => onDisk(s, key)), [true, true])

  const { count, erase } = await eraser(t, s)
  await erase(people[0].accountId)
  assert.deepEqual([own, others].map(key => onDisk(s, key)), [false, true])
  assert.deepEqual(await count(people[0].accountId), { rows: {}, rawMails: 0 })
  const waiting = await s.platform.outbox.waiting<{ key: string }>([RAW_FILE_TOPIC])
  assert.deepEqual(waiting.map(({ key }) => key), [own, others], 'the entry of the erased account may still wait')
  assert.doesNotMatch(JSON.stringify(await outboxMessages(s.platform)), new RegExp(`${people[0].accountId}|an@khachhang`), 'and names no account and no address')
  await s.platform.outbox.drain()
  assert.deepEqual(await s.platform.outbox.waiting([RAW_FILE_TOPIC]), [])
  assert.equal(onDisk(s, others), false)
})

test('an account is not erased while the file of its deleted mail can’t be removed, and the next try removes both', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  await signIn(s, 'binh@khachhang.vn')
  for (const address of ['an@khachhang.vn', 'binh@khachhang.vn']) await sendEmail(s, mailFrom(address))
  const [own, theirs] = await inbound(s, 'true')
  await s.platform.db.query("update channels_inbound set status = 'processed'")
  s.platform.clock.advance(31 * 24 * 60 * 60_000)
  const { count, erase } = await eraser(t, s)
  const removing = t.mock.method(s.platform.files, 'remove', async () => { throw new Error('the disk is away') })
  assert.equal((await deleteOldText(s.platform)).inbound, 2)
  await s.platform.outbox.drain()
  assert.deepEqual([own, theirs].map(row => onDisk(s, row?.raw_file_key)), [true, true])

  const besidesSignIn = async () => Object.entries((await count(an.accountId)).rows).filter(([table]) => !table.startsWith('identity_'))
  const before = await besidesSignIn()
  await assert.rejects(erase(an.accountId), /the disk is away/)
  assert.deepEqual(await besidesSignIn(), before)
  assert.ok(before.length > 0)
  assert.equal((await signIn(s, 'an@khachhang.vn')).accountId, an.accountId, 'the person was only signed out')
  assert.equal(onDisk(s, own?.raw_file_key), true)
  removing.mock.restore()
  await erase(an.accountId)
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  assert.deepEqual([own, theirs].map(row => onDisk(s, row?.raw_file_key)), [false, true])
  assert.equal((await inbound(s, 'true')).length, 1)
})

test('raw mails from one address that moved to another account: an erase takes only those of its own account', async t => {
  const s = await setup(t)
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  const address = 'team@khachhang.vn'
  const sendAs = async (accountId: AccountId) => {
    const { verifyAddress } = await s.handle.addSender(accountId, address)
    await sendEmail(s, mailFrom(address), { to: verifyAddress! })
    await sendEmail(s, mailFrom(address))
    const [row, ...more] = await inbound(s, `account_id = '${accountId}' and status = 'accepted'`)
    assert.equal(more.length, 0)
    assert.equal(onDisk(s, row?.raw_file_key), true)
    return row?.raw_file_key
  }
  const own = await sendAs(an.accountId)
  assert.equal(await s.handle.removeSender(an.accountId, address), true)
  const theirs = await sendAs(binh.accountId)
  await s.platform.db.query("update channels_inbound set status = 'processed' where status = 'accepted'")
  s.platform.clock.advance(31 * 24 * 60 * 60_000)
  await deleteOldText(s.platform)
  assert.deepEqual([own, theirs].map(key => onDisk(s, key)), [true, true])

  const { count, erase } = await eraser(t, s)
  await erase(an.accountId)
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  assert.deepEqual([own, theirs].map(key => onDisk(s, key)), [false, true])
  await s.platform.outbox.drain()
  assert.equal(onDisk(s, theirs), false)
})

test('the file of a mail that is cleared between the stop and the delete of the rows goes with the next round of the outbox', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  const [own] = await inbound(s, 'true')
  await s.platform.db.query("update channels_inbound set status = 'processed'")
  s.platform.clock.advance(31 * 24 * 60 * 60_000)
  const { count, erase } = await eraser(t, s, async () => assert.equal((await deleteOldText(s.platform)).inbound, 1))
  await erase(an.accountId)
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  await s.platform.outbox.drain()
  assert.equal(onDisk(s, own?.raw_file_key), false)
})

for (const change of ['confirmed', 'taken away']) test(`mail held for an address of the person goes with its file (${change === 'confirmed' ? 1 : 2})`, async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  await s.handle.addSender(an.accountId, 'la@khachhang.vn')
  await sendEmail(s, mailFrom('la@khachhang.vn'), { to: 'nobody@in.legan.app' })
  const confirm = (at: string) => s.platform.db.query(`update channels_email_senders set verified_at = ${at} where address = 'la@khachhang.vn'`)
  if (change === 'taken away') await confirm('created_at')
  const [held] = await inbound(s, 'account_id is null')
  assert.ok(onDisk(s, held?.raw_file_key))
  let changed = 0
  const { count, erase, handles } = await eraser(t, s)
  handles.push({ erase: { async close(_, __, closing) {
    if (closing?.again && !changed) changed = (await confirm(change === 'confirmed' ? 'created_at' : 'null')).rowCount
  } } })
  await erase(an.accountId)
  assert.equal(changed, 1)
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  assert.deepEqual(await inbound(s, 'account_id is null'), [])
  await s.platform.outbox.drain()
  assert.equal(onDisk(s, held?.raw_file_key), false)
})

test('an address the person never proved, or another account owns, erases nothing', async t => {
  const s = await setup(t)
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  await s.handle.addSender(an.accountId, 'la@khachhang.vn')
  await sendEmail(s, mailFrom('la@khachhang.vn'))
  await s.handle.addSender(an.accountId, 'binh@khachhang.vn')
  await s.platform.db.query("update channels_email_senders set verified_at = created_at where address = 'binh@khachhang.vn'")
  await sendEmail(s, mailFrom('binh@khachhang.vn'), { to: 'nobody@in.legan.app' })
  assert.equal((await inbound(s, 'account_id is null')).length, 2)
  const { erase } = await eraser(t, s)
  await erase(an.accountId)
  assert.equal((await inbound(s, 'account_id is null')).length, 2)
  assert.equal((await s.app.request('/api/auth/session', { headers: binh.headers })).status, 200)
})

test('beside a running server: the person is signed out, their run stops, their computer is cut off, and nothing comes back', async t => {
  const s = await setup(t)
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  const [computer, other] = [await runner(s, an.accountId), await runner(s, binh.accountId)]
  await computer.claim()
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [run] = await computer.claim()
  assert.ok(run)
  await computer.events(run, [{ seq: 1, type: 'started' }])
  await computer.upload(run, 'half.docx', 'half a result', true)
  const stream = await s.app.request('/api/sync/stream', { headers: an.headers })
  assert.equal(stream.status, 200)
  const reader = stream.body?.getReader()
  t.after(() => reader?.cancel())

  const { count, erase } = await eraser(t, s)
  const erasing = erase(an.accountId, { stopMs: 20_000, settleMs: 200 })
  for (const end = Date.now() + 10_000; ; await new Promise(resolve => setTimeout(resolve, 20))) {
    if ((await s.runs.get(an.accountId, run.id))?.state === 'stopping') break
    assert.ok(Date.now() < end, 'the run was not asked to stop')
  }
  assert.equal((await computer.events(run, [{ seq: 2, type: 'stopped' }])).status, 200, 'the computer can still say that it stopped')
  await erasing

  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  assert.equal(onDisk(s, an.accountId), false)
  s.platform.clock.advance(6_000)
  assert.equal((await s.app.request('/api/auth/session', { headers: an.headers })).status, 401)
  assert.equal((await s.app.request('/api/channels', { headers: an.headers })).status, 401)
  assert.equal((await computer.events(run, [{ seq: 3, type: 'text', text: 'late' }])).status, 401)
  await s.platform.outbox.drain()
  await s.runs.sweep()
  await s.machines.sweep()
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 }, 'the running server wrote nothing again')
  assert.deepEqual(await other.claim(), [])
  assert.equal((await s.app.request('/api/auth/session', { headers: binh.headers })).status, 200)
})

function heldBody(label: string) {
  const { promise: reading, resolve: begun } = Promise.withResolvers<void>()
  const { promise: content, resolve: send } = Promise.withResolvers<string>()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      begun()
      controller.enqueue(new TextEncoder().encode(await waitFor(`the erase to release the ${label} body`, content)))
      controller.close()
    },
  }, { highWaterMark: 0 })
  const read = (request: Response | Promise<Response>) => waitFor(`the ${label} to start reading its body`, reading, { during: Promise.resolve(request) })
  return { body, read, send }
}

test('an upload and a run report started before the erase cannot restore data after it', async t => {
  const s = await setup(t)
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  const computer = await runner(s, an.accountId)
  await computer.claim()
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  await s.handle.processNext()
  await s.platform.outbox.drain()
  const [run] = await computer.claim()
  assert.ok(run)
  const [upload, report] = [heldBody('upload'), heldBody('report')]
  t.after(() => {
    upload.send('')
    report.send('')
  })
  const uploading = s.app.request('/api/files', { method: 'POST', headers: { ...an.headers, 'content-type': 'multipart/form-data; boundary=b' }, body: upload.body, duplex: 'half' } as RequestInit)
  const reporting = s.app.request(`/api/runner/runs/${run.id}/events`, { method: 'POST', headers: { authorization: `Bearer ${computer.token}`, 'content-type': 'application/json' }, body: report.body, duplex: 'half' } as RequestInit)
  await Promise.all([upload.read(uploading), report.read(reporting)])

  const { count, erase } = await eraser(t, s)
  const others = await count(binh.accountId)
  const channels = () => s.app.request('/api/channels', { headers: an.headers })
  assert.equal((await channels()).status, 200)
  await erase(an.accountId)
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  upload.send('--b\r\nContent-Disposition: form-data; name="file"; filename="late.txt"\r\nContent-Type: text/plain\r\n\r\nlate\r\n--b--\r\n')
  report.send(JSON.stringify({ leaseToken: run.leaseToken, events: [{ seq: 1, type: 'started' }] }))
  const refused = await uploading
  assert.equal(refused.status, 404)
  assert.equal(((await refused.json()) as { error: { code: string } }).error.code, 'not_found')
  assert.equal((await reporting).status, 404, 'a report finds no run to write to')
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  if (onDisk(s, an.accountId)) assert.deepEqual(readdirSync(join(s.platform.config.filesDir, an.accountId)), [])
  assert.equal((await channels()).status, 404)
  s.platform.clock.advance(6_000)
  assert.equal((await channels()).status, 401)

  assert.deepEqual(await erase(an.accountId), { rows: {}, rawMails: 0 })
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  assert.equal(onDisk(s, an.accountId), false)
  assert.deepEqual(await count(binh.accountId), others)
})

test('someone who signs up again with the same address keeps the new account when the erase runs again', async t => {
  const s = await setup(t)
  const old = await signIn(s, 'an@khachhang.vn')
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  const { count, erase } = await eraser(t, s)
  await erase(old.accountId)
  s.platform.clock.advance(120_000)
  const fresh = await signIn(s, 'an@khachhang.vn')
  assert.notEqual(fresh.accountId, old.accountId)
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  const before = await count(fresh.accountId)
  await erase(old.accountId)
  assert.deepEqual(await count(fresh.accountId), before)
  assert.ok(before.rawMails === 1)
})

test('the sign-in address of another account does not confirm an erase, though it is a verified sender of this one', async t => {
  const s = await setup(t)
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  for (const address of ['binh@khachhang.vn', 'an.work@khachhang.vn']) {
    const { verifyAddress } = await s.handle.addSender(an.accountId, address)
    assert.equal((await sendEmail(s, mailFrom(address), { to: verifyAddress ?? '' })).status, 202)
  }
  assert.equal((await s.platform.db.query('select 1 from channels_email_senders where account_id = $1 and verified_at is not null', [an.accountId])).rowCount, 3)
  const { confirms } = await eraser(t, s)
  assert.equal(await confirms(an.accountId, 'binh@khachhang.vn'), false)
  assert.equal(await confirms(an.accountId, 'an.work@khachhang.vn'), false, 'only the address the person signs in with')
  assert.equal(await confirms(an.accountId, 'an@khachhang.vn'), true)
  assert.equal(await confirms(binh.accountId, 'binh@khachhang.vn'), true)
})

test('mail that arrives just before the rows are deleted leaves no file', async t => {
  const s = await setup(t)
  const [an, binh] = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')]
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  await sendEmail(s, mailFrom('binh@khachhang.vn'))
  const { erase, handles } = await eraser(t, s)
  let arrived = 0
  handles.push({ erase: { async close(_, __, closing) {
    if (closing?.again && !arrived) {
      arrived = (await sendEmail(s, mailFrom('an@khachhang.vn'))).status
    }
  } } })
  await erase(an.accountId)
  assert.equal(arrived, 202)
  const [kept] = await inbound(s, `account_id = '${binh.accountId}'`)
  assert.deepEqual(readdirSync(join(s.platform.config.filesDir, 'channels/email')).map(name => `channels/email/${name}`), [kept?.raw_file_key])
  assert.equal((await inbound(s, 'true')).length, 1)
})

test('when Telegram does not forget the bot, the erase ends and says what the person can do', async t => {
  const left = [/^Telegram was not told to forget the person's bot\. .*BotFather.*\/revoke/]
  for (const fault of ['refused', 'unreadable'] as const) {
    const s = await setup(t)
    const an = await signIn(s, 'an@khachhang.vn')
    await linkBot(s, an.accountId, OWNER)
    if (fault === 'refused') s.telegramAnswer.next = () => ({ status: 500, body: { ok: false, error_code: 500, description: 'no' } })
    else await s.platform.db.query("update channels_telegram_bots set token_sealed = 'x'")
    const notes: string[] = []
    const { count, erase } = await eraser(t, s)
    await erase(an.accountId, { tell: note => void notes.push(note) })
    assert.equal(notes.length, left.length, fault)
    for (const [i, pattern] of left.entries()) assert.match(notes[i] ?? '', pattern)
    assert.doesNotMatch(notes.join(), new RegExp(`${BOT_TOKEN.split(':')[0]}|${BOT_TOKEN.split(':')[1]}`))
    assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  }
})

test('a raw mail goes once, after its rows are gone and its removal is queued', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  const [mail] = await inbound(s, 'true')
  const { erase, recordLocks } = await eraser(t, s)
  const stop = recordLocks([
    { kind: 'delete', sql: /delete from channels_inbound/ },
    { kind: 'file', sql: /pg_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/ },
  ])
  const seen: unknown[] = []
  const remove = s.platform.files.remove
  t.mock.method(s.platform.files, 'remove', async (key: string) => {
    seen.push({ key, rows: (await inbound(s, 'true')).length, waiting: await s.platform.outbox.waiting([RAW_FILE_TOPIC]) })
    await remove(key)
  })
  await erase(an.accountId)
  assert.deepEqual(stop().map(tx => tx.kinds).filter(kinds => kinds.length), [['delete'], ['file']])
  assert.deepEqual(seen, [{ key: mail?.raw_file_key, rows: 0, waiting: [{ order: 'none', key: mail?.raw_file_key, inboundId: mail?.id }] }])
})

test('receiving a cleared mail again leaves the original row without a file', async t => {
  const s = await setup(t, { thread: 'on' })
  const an = await signIn(s, 'an@khachhang.vn')
  const body = mailFrom('an@khachhang.vn')
  await sendEmail(s, body)
  const [mail] = await inbound(s, 'true')
  assert.ok(mail?.raw_file_key)
  assert.equal((await s.app.request('/api/bot/entries', { method: 'DELETE', headers: an.headers })).status, 204)
  await s.platform.outbox.drain()
  assert.equal((await sendEmail(s, body)).status, 200)
  assert.deepEqual(await inbound(s, 'true'), [{ ...mail, raw_file_key: null }])
  assert.equal(onDisk(s, mail.raw_file_key), false)
})

const rawMessages = async (s: Setup) => (await outboxMessages(s.platform)).filter(row => row.topic === RAW_FILE_TOPIC)

test('the server finishes a failed mail removal while the erase finishes the other files', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  for (let i = 0; i < 3; i++) await sendEmail(s, mailFrom('an@khachhang.vn'))
  const [first, second, last] = await inbound(s, 'true')
  assert.ok(first && second && last)
  await s.platform.db.query('update channels_inbound set raw_file_key = $1 where id = $2', [first.raw_file_key, second.id])
  const { count, erase, logs } = await eraser(t, s)
  const notes: string[] = []
  const remove = s.platform.files.remove
  const disk = t.mock.method(s.platform.files, 'remove', async (key: string) => {
    if (key === first.raw_file_key) throw new Error(key)
    await remove(key)
  })
  await erase(an.accountId, { tell: note => void notes.push(note) })
  disk.mock.restore()
  assert.deepEqual(logs.filter(line => line['event'] === 'account.file_not_removed'), [
    { time: s.platform.clock.now().toISOString(), level: 'error', event: 'account.file_not_removed', error: 'Error' },
  ])
  assert.deepEqual(notes, ['1 raw mail file could not be removed yet. The server keeps trying.'])
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  assert.equal(onDisk(s, last.raw_file_key), false)
  assert.equal(onDisk(s, first.raw_file_key), true)
  const messages = await rawMessages(s)
  const id = messages[0]?.key
  assert.ok(id === first.id || id === second.id)
  assert.deepEqual(messages, [{ topic: RAW_FILE_TOPIC, key: id, delivered: false, payload: { order: 'none', key: first.raw_file_key, inboundId: id } }])
  await s.platform.outbox.drain()
  assert.equal(onDisk(s, first.raw_file_key), false)
})

const interrupt = { step(name: string) {
  if (name === 'removing raw mail') throw new Error('interrupted')
} }

test('the server finishes mail removal when the erase ends immediately after the commit', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  const [mail] = await inbound(s, 'true')
  const { erase, count } = await eraser(t, s)
  await assert.rejects(erase(an.accountId, interrupt), /interrupted/)
  assert.deepEqual(await count(an.accountId), { rows: {}, rawMails: 0 })
  assert.equal(onDisk(s, mail?.raw_file_key), true)
  await s.platform.outbox.drain()
  assert.equal(onDisk(s, mail?.raw_file_key), false)
})

for (const together of [false, true]) test(together ? 'two concurrent erases each queue the shared mail' : 'a second erase queues shared mail even after the server handled the first message', async t => {
  const s = await setup(t)
  const people = [await signIn(s, 'an@khachhang.vn'), await signIn(s, 'binh@khachhang.vn')] as const
  for (const address of ['an@khachhang.vn', 'binh@khachhang.vn']) await sendEmail(s, mailFrom(address))
  const rows = await inbound(s, 'true')
  const key = rows[0]?.raw_file_key
  await s.platform.db.query('update channels_inbound set raw_file_key = $1', [key])
  const { erase } = await eraser(t, s)
  const stop = ({ accountId }: typeof people[number]) => assert.rejects(erase(accountId, interrupt), /interrupted/)
  if (together) await Promise.all(people.map(stop))
  else {
    await stop(people[0])
    await s.platform.outbox.drain()
    assert.equal(onDisk(s, key), true)
    assert.equal((await rawMessages(s))[0]?.delivered, true)
    await stop(people[1])
  }
  assert.deepEqual((await rawMessages(s)).map(row => row.key).toSorted(), rows.map(row => row.id).toSorted())
  await s.platform.outbox.drain()
  assert.equal(onDisk(s, key), false)
})

test('a pass that cannot empty a held row keeps the raw mail, its row and the original queue', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  await signIn(s, 'binh@khachhang.vn')
  for (const address of ['an@khachhang.vn', 'binh@khachhang.vn']) await sendEmail(s, mailFrom(address))
  const rows = await inbound(s, 'true')
  const { erase, handles, outbox } = await eraser(t, s)
  const queued = t.mock.method(outbox, 'addAll')
  handles.push({ erase: { empties: [{ table: 'channels_inbound', where: 'true', set: { sender: null } }] } })
  const removed = t.mock.method(s.platform.files, 'remove')
  await s.platform.db.tx(async tx => {
    await tx.query('select id from channels_inbound where id = $1 for update', [rows[1]?.id])
    await assert.rejects(erase(an.accountId), /after 5 passes/)
  })
  assert.deepEqual(await inbound(s, 'true'), rows)
  assert.deepEqual(await rawMessages(s), [])
  assert.equal(queued.mock.calls.filter(call => call.arguments[1] === RAW_FILE_TOPIC && call.arguments[2].length === 1).length, 5)
  assert.equal(removed.mock.callCount(), 0)
  assert.equal(onDisk(s, rows[0]?.raw_file_key), true)
})

const waitingForFile = (s: Setup) => waitFor('the other transaction to wait for the raw file', async () =>
  (await s.platform.db.query("select 1 from pg_locks where database = (select oid from pg_database where datname = current_database()) and locktype = 'advisory' and not granted")).rowCount > 0, { timeoutMs: 3000 })

for (const before of [true, false]) test(before ? 'identical mail received after the commit keeps its file' : 'identical mail arriving during removal writes its file under the same lock', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  const body = mailFrom('an@khachhang.vn')
  await sendEmail(s, body)
  const [mail] = await inbound(s, 'true')
  const { erase, db } = await eraser(t, s)
  let arriving: ReturnType<typeof sendEmail> | undefined
  let ready = false
  const tx = db.tx
  const watched: Platform['db']['tx'] = async (work, limits) => {
    if (ready && before && !arriving) {
      arriving = sendEmail(s, body)
      await arriving
    }
    return tx(work, limits)
  }
  t.mock.method(db, 'tx', watched)
  const remove = s.platform.files.remove
  let waited = false
  t.mock.method(s.platform.files, 'remove', async (key: string) => {
    if (!before && !arriving) {
      arriving = sendEmail(s, body)
      await waitingForFile(s)
      waited = true
    }
    await remove(key)
  })
  await erase(an.accountId, { step: name => { ready = name === 'removing raw mail' } })
  assert.equal((await arriving)?.status, 202)
  assert.equal(waited, !before)
  const left = await inbound(s, 'true')
  assert.equal(left.length, 1)
  assert.notEqual(left[0]?.id, mail?.id)
  assert.equal(left[0]?.raw_file_key, mail?.raw_file_key)
  assert.equal(onDisk(s, mail?.raw_file_key), true)
  assert.deepEqual(await rawMessages(s), [])
})

test('the server and the erase can remove the same file together', async t => {
  const s = await setup(t)
  const an = await signIn(s, 'an@khachhang.vn')
  await sendEmail(s, mailFrom('an@khachhang.vn'))
  const [mail] = await inbound(s, 'true')
  const { erase, logs } = await eraser(t, s)
  const remove = s.platform.files.remove
  let drain: Promise<number> | undefined
  const present: boolean[] = []
  t.mock.method(s.platform.files, 'remove', async (key: string) => {
    present.push(onDisk(s, key))
    if (!drain) {
      drain = s.platform.outbox.drain()
      await waitingForFile(s)
    }
    await remove(key)
  })
  const notes: string[] = []
  await erase(an.accountId, { tell: note => void notes.push(note) })
  await drain
  assert.deepEqual(notes, [])
  assert.deepEqual([...logs, ...s.platform.logs].filter(line => line['level'] === 'error' || line['event'] === 'outbox.handler_failed'), [])
  assert.deepEqual(present, [true, false])
  assert.equal(onDisk(s, mail?.raw_file_key), false)
  assert.deepEqual(await rawMessages(s), [])
})
