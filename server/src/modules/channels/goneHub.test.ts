import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { BotEntry } from '../../../../shared/index.ts'
import { LATEST_RUNNER_VERSION, type RunSpec } from '../machines/index.ts'
import { CLAUDE, fixture, linkBot, postUpdate, privateMessage, readFiles, runner, sendEmail, setup, signIn, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const REPLY = fixture('2-reply.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const MIRAS = 'claude/hub/guest_anna'
const MIRA = { mark: 'guest_anna', name: 'Mira', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }] }
const SILENT = { state: 'silent' }
const REFUSED = { state: 'refused' }
const DOES_NOT_ANSWER = 'Mira’s hub doesn’t answer.'
const NO_LONGER = 'Your computer no longer uses Mira’s hub. Ask its owner for a new code, or choose where this work runs, then send it again.'
const CANNOT = 'The hub this work was sent to can’t be used for Claude Code now. Choose where it runs, then send it again.'

async function bench(t: TestContext) {
  const s = await setup(t, { router: true })
  s.platform.config.hub.mode = 'on'
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  await s.platform.outbox.drain()
  const computer = await runner(s, accountId)
  const poll = async (over: object | null = {}) => {
    const body = { agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION, closes: true, hub: { rev: null, state: null, uses: over && { ...MIRA, ...over } } }
    const res = await s.app.request('/api/runner/poll', { method: 'POST', headers: { authorization: `Bearer ${computer.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return ((await res.json()) as { commands: { type: string; run: RunSpec }[] }).commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  const heard = async () => {
    while (await s.handle.processNext());
    await s.platform.outbox.drain()
  }
  await poll()
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'routes', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, routes: { message: { agent: 'claude', source: MIRAS, model: null } } } }])
  await sendEmail(s, NEW)
  await postUpdate(s, privateMessage(an, { text: 'Làm báo cáo tháng 12' }, 501))
  await heard()
  await readFiles(s, accountId)
  for (let given = await poll(); given.length; given = await poll()) for (const spec of given) {
    assert.equal(spec.hub?.name, 'Mira')
    await computer.finish(spec, 'Xong.')
  }
  await heard()
  const issues = await s.records.list(accountId, 'issues')
  const byMail = issues.find(issue => (issue.data?.['source'] as { kind: string } | undefined)?.kind === 'email')!.id
  const byChat = issues.find(issue => issue.id !== byMail)!.id
  const [mails, calls] = [s.platform.mail.sent.length, s.telegramCalls.length]
  assert.ok(mails && calls)
  const said = () => [
    s.platform.mail.sent.slice(mails).map(mail => mail.text),
    s.telegramCalls.slice(calls).flatMap(call => (call.method === 'sendMessage' ? [String(call.body['text'])] : [])),
  ]
  const reply = async () => {
    const address = await s.handle.replyAddress(accountId, byMail)
    await sendEmail(s, REPLY.replaceAll('task+w-7kq2xz9mpa@in.legan.app', address), { to: address })
    const { rows } = await s.platform.db.query<{ id: string }>('select max(telegram_message_id::bigint)::text as id from channels_outbound where work_item_id = $1', [byChat])
    await postUpdate(s, privateMessage(an, { text: 'Thêm phần chi phí', reply_to_message: { message_id: Number(rows[0]?.id) } }, 502))
    await heard()
  }
  const look = async () => { s.platform.clock.advance(5_000); for (let i = 0; i < 5; i++) await s.runs.sweep() }
  const becomes = async (over: object | null) => {
    assert.deepEqual(await poll(over), [])
    await look()
    await s.platform.outbox.drain()
  }
  const waiting = async () => (await s.records.list(accountId, 'agentRuns')).flatMap(({ id, data }) => (data?.['state'] === 'queued' ? [{ id, issue: String((data['choice'] as { kind?: string } | undefined)?.kind === 'message' && data['issue']) }] : []))
  const toldToWait = async () => {
    await becomes(SILENT)
    await reply()
    const now = said()
    assert.deepEqual(now.map(list => [list.length, list[0]?.includes(DOES_NOT_ANSWER)]), [[1, true], [1, true]])
    assert.equal((await waiting()).length, 2)
    return now
  }
  return { ...s, accountId, headers, byMail, byChat, said, reply, becomes, look, waiting, toldToWait, poll }
}

for (const [why, uses, reason] of [['its owner ended the access', REFUSED, NO_LONGER], ['the computer left', null, CANNOT]] as const) {
  test(`a reply in a conversation that went through another person’s hub is answered where it was written, with the reason and once, after ${why}`, async t => {
    const b = await bench(t)
    await b.becomes(uses)
    await b.reply()
    const [mail, chat] = b.said()
    assert.deepEqual([mail?.length, chat?.length], [1, 1])
    assert.ok(mail![0]!.startsWith(`Legan added your message to ${b.byMail} (`) && mail![0]!.includes(reason), mail![0])
    assert.ok(chat![0]!.startsWith(`Got it. Added to ${b.byChat} (`) && chat![0]!.includes(reason), chat![0])
    await b.becomes(SILENT)
    await b.becomes(uses)
    assert.deepEqual(b.said(), [mail, chat])
  })

  test(`whoever was told that their reply waits for another person’s hub hears once more after ${why}, whatever the hub does then`, async t => {
    const b = await bench(t)
    const [mail, chat] = await b.toldToWait()
    await b.becomes(uses)
    const now = b.said()
    assert.deepEqual(now.map(list => list.length), [2, 2])
    assert.deepEqual([now[0]![0], now[1]![0]], [mail![0], chat![0]])
    assert.ok(now[0]![1]!.startsWith(`${b.byMail} (`) && now[0]![1]!.includes(`) has not started yet. ${reason}`), now[0]![1])
    assert.ok(now[1]![1]!.startsWith(`${b.byChat} (`) && now[1]![1]!.includes(`) has not started yet. ${reason}`), now[1]![1])
    for (const next of [SILENT, uses, SILENT, uses]) await b.becomes(next)
    assert.deepEqual(b.said(), now)
    assert.equal((await b.poll()).length, 2)
  })
}

test('two servers that see the hub go tell the reason once', async t => {
  const b = await bench(t)
  const other = await setup(t, { router: true, database: b.platform.database })
  other.platform.config.hub.mode = 'on'
  await b.toldToWait()
  assert.deepEqual(await b.poll(REFUSED), [])
  await Promise.all([b.look(), (async () => { for (let i = 0; i < 5; i++) await other.runs.sweep() })()])
  await Promise.all([b.platform.outbox.drain(), other.platform.outbox.drain()])
  await b.platform.outbox.drain()
  const mails = [...b.said()[0]!, ...other.platform.mail.sent.map(mail => mail.text)]
  const chats = [...b.said()[1]!, ...other.telegramCalls.flatMap(call => (call.method === 'sendMessage' ? [String(call.body['text'])] : []))]
  for (const list of [mails, chats]) assert.equal(list.filter(text => text.includes(`has not started yet. ${NO_LONGER}`)).length, 1, JSON.stringify(list))
})

const NOTHING_MORE: Record<string, (b: Awaited<ReturnType<typeof bench>>, run: { id: string; issue: string }) => Promise<unknown>> = {
  'stopped it': (b, { id }) => b.runs.stop(b.accountId, id as Parameters<typeof b.runs.stop>[1]),
  'sent it to another account': (b, { id }) => b.runs.rerun(b.accountId, id as Parameters<typeof b.runs.rerun>[1], { startedBy: b.accountId, pick: { source: MIRAS, model: 'their-model' } }),
  'deleted its issue': (b, { issue }) => b.records.mutate(b.accountId, 'browser', [{ mutationId: `gone:${issue}`, op: 'delete', collection: 'issues', id: issue }]),
}
for (const [what, act] of Object.entries(NOTHING_MORE)) test(`a reply that waited for another person’s hub tells nothing more once its person ${what}`, async t => {
  const b = await bench(t)
  const before = await b.toldToWait()
  for (const run of await b.waiting()) await act(b, run)
  await b.platform.outbox.drain()
  const after = b.said()
  await b.becomes(REFUSED)
  assert.deepEqual(b.said(), after)
  for (const list of after) assert.ok(!list.some(text => text.includes(NO_LONGER)))
  assert.ok(before.every((list, at) => after[at]![0] === list[0]))
})

test('the reason names no private issue, and goes to no channel that was disconnected', async t => {
  const b = await bench(t)
  await b.toldToWait()
  await b.records.mutate(b.accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: b.byMail, data: { importedPrivate: true } }])
  assert.ok((await b.app.request('/api/channels/telegram/bot', { method: 'DELETE', headers: b.headers })).ok)
  const calls = b.said()[1]!.length
  await b.becomes(REFUSED)
  const [mail, chat] = b.said()
  assert.equal(chat!.length, calls)
  assert.equal(mail!.length, 2)
  assert.ok(mail![1]!.startsWith('Work on one of your issues has not started yet.') && !mail![1]!.includes(b.byMail), mail![1])
})

type Bench = Awaited<ReturnType<typeof bench>>

const history = async (b: Bench) => ((await (await b.app.request('/api/bot/history', { headers: b.headers })).json()) as { entries: BotEntry[] }).entries

const kept = async (b: Bench) => ({
  sends: (await b.platform.db.query<{ n: number }>("select count(*)::int as n from channels_sends where payload::text like '%Mira’s hub%'")).rows[0]!.n,
  entries: (await history(b)).map(entry => entry.id),
})

async function deleteReplies(b: Bench) {
  const replies = (await history(b)).filter(entry => entry.author === 'person').slice(0, 2)
  assert.deepEqual(new Set(replies.map(entry => entry.channel)), new Set(['email', 'telegram']))
  for (const { id } of replies) assert.ok((await b.app.request(`/api/bot/entries/${id}`, { method: 'DELETE', headers: b.headers })).ok)
  await b.platform.outbox.drain()
}

test('a deleted message takes both notices with it', async t => {
  const b = await bench(t)
  const before = await kept(b)
  await b.toldToWait()
  const told = await kept(b)
  await b.becomes(REFUSED)
  const both = await kept(b)
  assert.deepEqual([before.sends, told.sends, both.sends], [0, 2, 4])
  assert.deepEqual([told.entries.length, both.entries.length], [before.entries.length + 4, before.entries.length + 6])
  await deleteReplies(b)
  assert.deepEqual(await kept(b), before)
})

test('a reply that was deleted while it waited for another person’s hub tells nothing more', async t => {
  const b = await bench(t)
  const before = await kept(b)
  await b.toldToWait()
  await deleteReplies(b)
  const after = b.said()
  await b.becomes(REFUSED)
  assert.deepEqual(b.said(), after)
  assert.deepEqual(await kept(b), before)
})
