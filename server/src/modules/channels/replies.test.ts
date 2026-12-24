import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { migrate, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { RunView } from '../runs/index.ts'
import { fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const AUTH = 'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn'

const drain = (s: Setup) => s.platform.outbox.drain()
const process = async (s: Setup) => {
  while (await s.handle.processNext()) {}
  await drain(s)
}
const view = async (s: Setup, accountId: AccountId, spec: RunSpec) => (await s.runs.get(accountId, spec.id)) as RunView
const runCount = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'agentRuns')).length
const comment = async (s: Setup, accountId: AccountId, text: string) => (await s.records.list<string>(accountId, 'activity')).map(r => r.data).find(data => data?.['text'] === text && data['source'])
const chat = (s: Setup) => s.telegramCalls.filter(c => c.method === 'sendMessage').map(c => String(c.body['text']))

type Entry = { author: string; origin: string; channel: string; itemId: string | null; content: { files: unknown[] } }

const history = async (s: Setup, headers: Record<string, string>) =>
  ((await (await s.app.request('/api/bot/history', { headers })).json()) as { entries: Entry[] }).entries.toReversed()

function mail(id: string, to: string, text: string, files: string[] = []): string {
  const parts = [`--b\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}\r\n`, ...files.map(file => `--b\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename="${file}"\r\n\r\nClause 4\r\n`)]
  return `${AUTH}\r\nFrom: An <an@khachhang.vn>\r\nTo: ${to}\r\nSubject: Re: Lease\r\nMessage-ID: <${id}@mail.khachhang.vn>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n${parts.join('')}--b--\r\n`
}

async function mailItem(t: TestContext) {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  await linkBot(s, accountId, an)
  await drain(s)
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, NEW)
  await process(s)
  const [first] = await computer.claim()
  assert.ok(first)
  s.platform.mail.sent.length = 0
  s.telegramCalls.length = 0
  const address = await s.handle.replyAddress(accountId, 'ISS-1')
  const say = async (id: string, text: string, ...files: string[]) => {
    await sendEmail(s, mail(id, address, text, files), { to: address })
    await process(s)
  }
  return { s, accountId, headers, computer, first, say }
}

const endAgain = async (s: Setup, accountId: AccountId, spec: RunSpec, key: string) => {
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${spec.id}:${key}`, { runId: spec.id, accountId }))
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'channels.next', `${spec.id}:${key}`, { workItemId: 'ISS-1', accountId }))
  await drain(s)
}

async function onItemPage(s: Setup, accountId: AccountId, message: string) {
  const session = (await s.runs.latestForIssue(accountId, 'ISS-1'))?.sessionId
  assert.ok(session)
  return s.runs.start(accountId, { sessionId: session, issueId: 'ISS-1', message, agent: 'claude' })
}

test('replies that wait start one next run with all of them and their files, once, also when the end is reported twice', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Add the deposit.')
  await say('r2', 'And the notice period.', 'lease.txt')
  assert.equal(await runCount(s, accountId), 1)
  assert.equal((await comment(s, accountId, 'Add the deposit.'))?.['unsent'], true)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  await endAgain(s, accountId, first, 'again')
  assert.equal(await runCount(s, accountId), 2)
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /^Reviewed\.\n\nLegan now starts on the 2 messages you sent in the meantime\./)
  const [next] = await computer.claim()
  assert.ok(next)
  const run = await view(s, accountId, next)
  assert.equal(run.message, 'Add the deposit.\n\nAnd the notice period.')
  assert.ok(next.inputs.some(i => i.path === 'inputs/lease.txt'))
  for (const text of ['Add the deposit.', 'And the notice period.']) {
    const kept = await comment(s, accountId, text)
    assert.deepEqual([kept?.['run'], kept?.['unsent']], [next.id, null])
  }
  await computer.finish(next, 'Added both.')
  await drain(s)
  await endAgain(s, accountId, next, 'again')
  assert.equal(await runCount(s, accountId), 2)
  assert.deepEqual(s.platform.mail.sent.filter(m => m.text.startsWith('Added both.')).length, 1)
})

for (const [name, crash] of Object.entries({
  'before the run was started': "update channels_inbound set step = 'channels:' || id where waits_for is not null",
  'after the run was started and before it was written down': null,
})) {
  test(`a server that restarts ${name} still starts one run`, async t => {
    const { s, accountId, computer, first, say } = await mailItem(t)
    await say('r1', 'Add the deposit.')
    if (crash) await s.platform.db.query(crash)
    await computer.finish(first, 'Reviewed.')
    await drain(s)
    if (!crash) {
      const { rows } = await s.platform.db.query<{ id: string }>("select id from channels_inbound where run_id is not null and work_item_id = 'ISS-1' order by seq desc limit 1")
      await s.platform.db.query("update channels_inbound set run_id = null, waits_for = 'ISS-1', step = 'channels:' || id where id = $1", [rows[0]?.id])
      await s.platform.db.query('delete from channels_runs where inbound_id = $1', [rows[0]?.id])
      const [next] = await computer.claim()
      assert.ok(next)
      await computer.finish(next, 'Added.')
      await drain(s)
    }
    await endAgain(s, accountId, first, 'restart')
    assert.equal(await runCount(s, accountId), 2)
    const { rows } = await s.platform.db.query('select 1 from channels_inbound where waits_for is not null')
    assert.equal(rows.length, 0)
  })
}

test('a run that fails or that the person stops also lets the waiting reply start', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Try the short form.')
  await computer.fail(first, 'No file')
  await drain(s)
  const [second] = await computer.claim()
  assert.ok(second)
  assert.equal((await view(s, accountId, second)).message, 'Try the short form.')
  await say('r2', 'Only page one.')
  await s.runs.stop(accountId, second.id)
  await computer.events(second, [{ seq: 1, type: 'stopped' }])
  await drain(s)
  const [third] = await computer.claim()
  assert.ok(third)
  assert.equal((await view(s, accountId, third)).message, 'Only page one.')
})

test('a reply that waits when Legan asks goes along with the answer', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Use the new template.')
  await computer.ask(first, 'Which year?')
  await drain(s)
  assert.equal(await runCount(s, accountId), 1)
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /Which year\?\n\nReply to this message with your answer\. Legan reads the message you sent in the meantime together with it\./)
  await say('r2', '2026')
  const [second] = await computer.claim()
  assert.ok(second)
  assert.equal((await view(s, accountId, second)).message, 'Use the new template.\n\n2026')
  assert.equal(await runCount(s, accountId), 2)
})

test('a reply also starts by itself when the run it waited for was started in the app', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  await onItemPage(s, accountId, 'Make a table.')
  const [second] = await computer.claim()
  assert.ok(second)
  await say('r1', 'Add the deposit.')
  await computer.finish(second, 'Table made.')
  await drain(s)
  const [third] = await computer.claim()
  assert.ok(third)
  assert.equal((await view(s, accountId, third)).message, 'Add the deposit.')
})

test('a waiting message the person already sent from the issue page does not start a second time', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Add the deposit.')
  const { rows } = await s.platform.db.query<{ id: string }>('select id from channels_inbound where waits_for is not null')
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'sent-1', collection: 'activity', id: `act-${rows[0]?.id}`, op: 'patch', data: { unsent: null } }])
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  assert.equal(await runCount(s, accountId), 1)
})

test('the result of a step started on the item’s own page goes to the mail thread with its file, and its question stays in the app', async t => {
  const { s, accountId, computer, first } = await mailItem(t)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  const answered = s.platform.mail.sent.at(-1)
  s.platform.mail.sent.length = 0
  await onItemPage(s, accountId, 'Make a table.')
  const [second] = await computer.claim()
  assert.ok(second)
  await computer.finish(second, 'Table made.', [{ path: 'table.csv', content: 'a,b' }])
  await drain(s)
  assert.deepEqual(s.platform.mail.sent.map(m => [m.to, m.subject, m.attachments?.map(a => a.filename)]), [['an@khachhang.vn', answered?.subject, ['table.csv']]])
  await onItemPage(s, accountId, 'Colour it.')
  const [third] = await computer.claim()
  assert.ok(third)
  await computer.ask(third, 'Which colour?')
  await drain(s)
  assert.equal(s.platform.mail.sent.length, 1)
})

async function telegramStep(t: TestContext) {
  const item = await mailItem(t)
  const { s, computer, first } = item
  await postUpdate(s, privateMessage(an, { text: 'Something to answer' }, 8001))
  await process(s)
  const [other] = await computer.claim()
  assert.ok(other)
  await computer.finish(other, 'Done.')
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  const { rows } = await s.platform.db.query<{ telegram_message_id: string }>('select telegram_message_id from channels_outbound where telegram_message_id is not null order by created_at desc limit 1')
  await s.platform.db.query("update channels_outbound set work_item_id = 'ISS-1' where telegram_message_id = $1", [rows[0]?.telegram_message_id])
  s.platform.mail.sent.length = 0
  s.telegramCalls.length = 0

  await postUpdate(s, privateMessage(an, { text: 'Make it shorter', reply_to_message: { message_id: Number(rows[0]?.telegram_message_id) } }, 8002))
  await process(s)
  const [second] = await computer.claim()
  assert.ok(second)
  return { ...item, second }
}

test('a step asked for in Telegram on a mail item is answered there and sends no mail; the next step by mail goes to the thread again', async t => {
  const { s, computer, second, say } = await telegramStep(t)
  await say('r1', 'Add the deposit.')
  await computer.finish(second, 'Shorter.', [{ path: 'short.txt', content: 'x' }])
  await drain(s)
  assert.match(chat(s).at(-1) ?? '', /^Shorter\./)
  assert.equal(s.telegramCalls.filter(c => c.method === 'sendDocument').length, 1)
  assert.deepEqual(s.platform.mail.sent.filter(m => m.text.startsWith('Shorter.')), [], 'the last message on the item came by mail, and the step did not')

  s.telegramCalls.length = 0
  const [third] = await computer.claim()
  assert.ok(third)
  await computer.finish(third, 'Added.')
  await drain(s)
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /^Added\./)
  assert.deepEqual(chat(s), [])
})

test('a file sent after the words that wait is not taken along: Legan has just asked what to do with it', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('words', 'Add the parking fee.')
  await say('bare', '', 'annex.txt')
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /What should Legan do with it\?/)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  const [second] = await computer.claim()
  assert.ok(second)
  const next = await view(s, accountId, second)
  assert.deepEqual([next.message, next.inputs.filter(f => f.path.includes('annex')).length], ['Add the parking fee.', 0])
  await computer.finish(second, 'Added.')
  await drain(s)
  await say('about', 'Check the annex.')
  const [third] = await computer.claim()
  assert.ok(third)
  assert.equal((await view(s, accountId, third)).inputs.filter(f => f.path.includes('annex')).length, 1)
})

test('a message that waited, its receipt, and a result mailed for a step started in the app are in the conversation once, in order', async t => {
  const { s, accountId, headers, computer, first, say } = await mailItem(t)
  const start = (await history(s, headers)).length
  const later = async () => (await history(s, headers)).slice(start).map(e => [e.author, e.origin, e.channel, e.itemId, e.content.files])
  s.platform.clock.advance(1000)
  await say('later', 'Add the parking fee.')
  s.platform.clock.advance(1000)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  const waited = [
    ['person', 'outside', 'email', 'ISS-1', []],
    ['legan', 'legan', 'email', 'ISS-1', []],
    ['legan', 'outside', 'email', 'ISS-1', []],
  ]
  assert.deepEqual(await later(), waited)

  const [second] = await computer.claim()
  assert.ok(second)
  s.platform.clock.advance(1000)
  await computer.finish(second, 'Added.')
  await drain(s)
  await onItemPage(s, accountId, 'Make a table.')
  const [third] = await computer.claim()
  assert.ok(third)
  s.platform.clock.advance(1000)
  await computer.finish(third, 'Table made.', [{ path: 'table.csv', content: 'a,b' }])
  await drain(s)
  await endAgain(s, accountId, third, 'twice')
  assert.deepEqual(await later(), [...waited, ['legan', 'outside', 'email', 'ISS-1', []], ['legan', 'outside', 'email', 'ISS-1', ['table.csv']]])
})

test('an item typed in the app is marked as holding a stranger’s text before a run can start with a message that came by mail', async t => {
  const { s, accountId, computer, first } = await mailItem(t)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'typed', collection: 'issues', id: 'ISS-7', op: 'put', data: { title: 'Typed here', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [] } }])
  const marked = async () => (await s.records.get(accountId, 'issues', 'ISS-7'))?.data?.['outside'] === true
  assert.equal(await marked(), false)
  const seen: Array<[string, boolean]> = []
  const saves = s.records.addActivity
  const starts = s.runs.start
  t.mock.method(s.records, 'addActivity', async (...args: Parameters<typeof saves>) => {
    if (args[2].entry.issue === 'ISS-7') seen.push(['saved', await marked()])
    return saves(...args)
  })
  t.mock.method(s.runs, 'start', async (...args: Parameters<typeof starts>) => {
    seen.push(['started', await marked()])
    return starts(...args)
  })
  const address = await s.handle.replyAddress(accountId, 'ISS-7')
  await sendEmail(s, mail('typed-1', address, 'Add the parking fee.'), { to: address })
  await process(s)
  assert.deepEqual(seen, [['saved', true], ['started', true]])
})

test('a message Legan gave up on, and told the person to send again, is not started when the run ends', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('later', 'Add the parking fee.')
  await s.platform.db.query("update channels_inbound set status = 'failed', work_item_id = null where waits_for = 'ISS-1'")
  await computer.finish(first, 'Done.')
  await drain(s)
  assert.equal(await runCount(s, accountId), 1)
  assert.doesNotMatch(s.platform.mail.sent.at(-1)?.text ?? '', /in the meantime/)
})

const setStatus = (s: Setup, accountId: AccountId, status: string) =>
  s.records.mutate(accountId, 'browser', [{ mutationId: `status-${status}`, collection: 'issues', id: 'ISS-1', op: 'patch', data: { status } }])

test('a request that stopped at a plan’s limit says so before the program’s own text, without a time, and never shows the name of a limit Legan does not know', async t => {
  for (const [window, named] of [['five_hour', 'five-hour limit'], ['monthly', 'limit']] as const) {
    await t.test(window, async each => {
      const { s, computer, first } = await mailItem(each)
      await computer.events(first, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'The program stopped.', reason: 'plan_limit', limit: { window, resetsAt: '2026-12-24T14:00:00.000Z' } }])
      await drain(s)
      const text = s.platform.mail.sent[0]?.text ?? ''
      assert.match(text, new RegExp(`^Legan could not finish [^\\n]*\\. It stopped at your plan’s ${named}: The program stopped\\.\\n`))
      assert.doesNotMatch(text, /14:00|2:00|monthly|five_hour/)
    })
  }
})

async function lostWhileWaiting(t: TestContext) {
  const item = await mailItem(t)
  await item.computer.events(item.first, [{ seq: 1, type: 'started' }])
  await item.say('later', 'Add the parking fee.')
  item.s.platform.clock.advance(61_000)
  await item.s.runs.sweep()
  await drain(item.s)
  assert.equal((await view(item.s, item.accountId, item.first)).state, 'lost')
  assert.equal(await runCount(item.s, item.accountId), 1)
  return item
}

test('a message that waits behind a run whose computer lost contact starts once that computer reports the end after its restart', async t => {
  const { s, accountId, computer, first } = await lostWhileWaiting(t)
  await endAgain(s, accountId, first, 'early')
  assert.equal(await runCount(s, accountId), 1, 'the lost run can still come back')
  await computer.events(first, [{ seq: 2, type: 'failed', error: 'The computer restarted while Legan was working, so this did not finish.', reason: 'runner_restarted' }])
  await drain(s)
  assert.equal(await runCount(s, accountId), 2)
  const [next] = await computer.claim()
  assert.equal((await view(s, accountId, next as RunSpec)).message, 'Add the parking fee.')
})

test('a message that waits behind a lost run starts when the person removes that computer, and not when they remove another', async t => {
  const { s, accountId, computer } = await lostWhileWaiting(t)
  const other = await runner(s, accountId)
  await s.machines.revoke(accountId, other.machineId)
  await drain(s)
  assert.equal(await runCount(s, accountId), 1, 'the lost run can still come back')
  await s.machines.revoke(accountId, computer.machineId)
  await drain(s)
  await drain(s)
  assert.equal(await runCount(s, accountId), 2)
})

test('messages that wait on an item the person cancelled or closed as a duplicate are let go, and a done item still starts them', async t => {
  for (const [status, runs] of [['canceled', 1], ['duplicate', 1], ['done', 2]] as const) {
    await t.test(status, async each => {
      const { s, accountId, computer, first, say } = await mailItem(each)
      await say('later', 'Add the parking fee.')
      await setStatus(s, accountId, status)
      await computer.finish(first, 'Done.')
      await drain(s)
      assert.equal(await runCount(s, accountId), runs)
      const { rows } = await s.platform.db.query('select 1 from channels_inbound where waits_for is not null or step is not null')
      assert.equal(rows.length, 0)
      const reply = s.platform.mail.sent.at(-1)?.text ?? ''
      if (runs === 1) assert.doesNotMatch(reply, /now starts/)
      else assert.match(reply, /now starts/)
      assert.ok(await comment(s, accountId, 'Add the parking fee.'), 'the text stays on the item')
    })
  }
})

test('a message to an item that was cancelled while its work still runs is told to come again, not that it starts', async t => {
  const { s, accountId, say } = await mailItem(t)
  await setStatus(s, accountId, 'canceled')
  await say('later', 'Add the parking fee.')
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /reply again and Legan will act on it/)
})

const unrecorded = async (s: Setup, spec: RunSpec) => {
  await s.platform.db.query('delete from channels_runs where run_id = $1', [spec.id])
  await s.platform.db.query("update channels_inbound set run_id = null, waits_for = work_item_id, step = 'channels:' || id, status = 'accepted', work_item_id = null, processed_at = null where run_id = $1", [spec.id])
}

test('a retry after the server stopped between the start and its record keeps the run it started, and never answers its question with the request', async t => {
  const { s, accountId, computer, first } = await mailItem(t)
  await unrecorded(s, first)
  await computer.ask(first, 'Which floor?')
  await process(s)
  await drain(s)
  assert.equal(await runCount(s, accountId), 1)
  assert.equal((await view(s, accountId, first)).state, 'waiting_input')
  const { rows } = await s.platform.db.query<{ run_id: string }>("select run_id from channels_inbound where channel = 'email'")
  assert.deepEqual(rows, [{ run_id: first.id }])
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /Which floor\?/)
})

test('a Telegram step that ends before that retry is still answered in Telegram, not by mail', async t => {
  const { s, accountId, computer, second } = await telegramStep(t)
  const before = await runCount(s, accountId)
  await unrecorded(s, second)
  await computer.finish(second, 'Shorter.')
  await drain(s)
  assert.deepEqual(s.platform.mail.sent, [])
  await process(s)
  await drain(s)
  assert.equal(await runCount(s, accountId), before)
  assert.match(chat(s).at(-1) ?? '', /^Shorter\./)
  assert.deepEqual(s.platform.mail.sent, [])
})

test('messages that wait when this version arrives are carried over, unless a later message already started a run', async t => {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const all = new URL('./migrations/', import.meta.url)
  const dir = mkdtempSync(join(tmpdir(), 'legan-channels-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(all, dir, { recursive: true, filter: from => !from.endsWith('012_waiting_messages.sql') })
  await migrate(platform.db, [{ name: 'channels', migrations: pathToFileURL(`${dir}/`) }])
  await platform.db.query(
    `insert into channels_inbound (id, channel, source_id, account_id, status, kind, payload, received_at, work_item_id, outcome) values
     ('passed', 'email', 'a', 'acct', 'processed', 'reply', '{}', now(), 'ISS-1', '{}'),
     ('ran', 'email', 'b', 'acct', 'processed', 'reply', '{}', now(), 'ISS-1', '{}'),
     ('waits', 'email', 'c', 'acct', 'processed', 'reply', '{}', now(), 'ISS-1', '{}'),
     ('bare', 'email', 'd', 'acct', 'processed', 'new', '{}', now(), 'ISS-2', '{"bare": true}')`,
  )
  await platform.db.query("insert into channels_threads (account_id, work_item_id, channel, busy_inbound, updated_at) values ('acct', 'ISS-1', 'email', '[\"passed\", \"waits\"]', now())")
  await platform.db.query("insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) values ('run-1', 'acct', 'ISS-1', 'ran', now())")
  await migrate(platform.db, [{ name: 'channels', migrations: all }])
  const { rows } = await platform.db.query('select id, waits_for, wordless, run_id from channels_inbound order by seq')
  assert.deepEqual(rows, [
    { id: 'passed', waits_for: null, wordless: false, run_id: null },
    { id: 'ran', waits_for: null, wordless: false, run_id: 'run-1' },
    { id: 'waits', waits_for: 'ISS-1', wordless: false, run_id: null },
    { id: 'bare', waits_for: 'ISS-2', wordless: true, run_id: null },
  ])
})

for (const files of [['lease.txt'], ['lease.txt', 'plan.txt']]) test(`${files.length === 1 ? 'a file' : 'two files'} mailed with the answer to Legan’s question reach${files.length === 1 ? 'es' : ''} the work that asked, and without words the question stays open until they come`, async t => {
  for (const together of [true, false]) {
    const { s, accountId, computer, first, say } = await mailItem(t)
    await computer.ask(first, 'Which floor?')
    await drain(s)
    if (together) await say('answer', 'It is in the lease.', ...files)
    else {
      await say('files', '', ...files)
      assert.equal((await view(s, accountId, first)).state, 'waiting_input')
      assert.deepEqual(await computer.claim(), [])
      await say('answer', 'It is in the lease.')
    }
    const [next, ...more] = await computer.claim()
    assert.ok(next)
    assert.deepEqual(more, [])
    assert.equal((await view(s, accountId, next)).sessionId, (await view(s, accountId, first)).sessionId)
    assert.match(next.prompt, /It is in the lease\./)
    assert.deepEqual(next.inputs.filter(input => files.includes(input.path.replace('inputs/', ''))).map(input => input.path), files.map(file => `inputs/${file}`))
  }
})

test('an answer with a file goes on after newer work that started and ended while it was on its way', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await computer.ask(first, 'Which floor?')
  await drain(s)
  const answer = s.runs.answer
  let codes: unknown[] = []
  s.runs.answer = async (...args) => {
    s.runs.answer = answer
    await onItemPage(s, accountId, 'Never mind the floor.')
    const [newer] = await computer.claim()
    assert.ok(newer)
    await computer.finish(newer, 'Done.')
    return answer(...args).catch(error => {
      codes = [error.code]
      throw error
    })
  }
  await say('answer', 'It is in the lease.', 'lease.txt')
  assert.deepEqual(codes, ['run_superseded'])
  const [next, ...more] = await computer.claim()
  assert.ok(next)
  assert.deepEqual(more, [])
  assert.match(next.prompt, /It is in the lease\./)
  assert.ok(next.inputs.some(input => input.path === 'inputs/lease.txt'))
})
