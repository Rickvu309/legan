import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { HttpError, migrate, type AccountId, type FileId } from '../../platform/index.ts'
import { outboxMessages, testPlatform, waitFor } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { RunView } from '../runs/index.ts'
import { BOT_TOKEN, fixture, linkBot, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Setup, type TelegramUser } from './testing/support.ts'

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

type Entry = { id: string; author: string; origin: string; channel: string; itemId: string | null; content: { files: unknown[] } }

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
  return s.runs.start(accountId, { startedBy: accountId, sessionId: session, issueId: 'ISS-1', message, agent: 'claude' })
}

for (const [what, files, converts] of [['only text', [], false], ['a report', [{ path: 'report.md', content: '# Lease\n\nThree points.' }], true]] as const) {
  test(`a message that waits behind work which ends with ${what} is ${converts ? '' : 'not '}counted as one that converts a file, and starts its work`, async t => {
    const { s, accountId, computer, first, say } = await mailItem(t)
    await say('r1', 'Add the deposit.')
    await computer.finish(first, 'Done.', [...files])
    await drain(s)
    const next = (await outboxMessages(s.platform)).filter(({ topic }) => topic === 'channels.next').map(({ key, payload }) => [key, payload])
    assert.deepEqual(next, [[first.id, { accountId, workItemId: 'ISS-1', converts }]])
    assert.equal(await runCount(s, accountId), 2)
  })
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
  const answer = (await history(s, headers)).at(-1)!
  const [file] = answer.content.files as { fileId: string; name: string }[]
  assert.ok(file?.fileId)
  assert.deepEqual(await later(), [...waited, ['legan', 'outside', 'email', 'ISS-1', []], ['legan', 'outside', 'email', 'ISS-1', [{ fileId: file.fileId, name: 'table.csv' }]]])
  const path = '/api/bot/entries/' + answer.id + '/files/' + file.fileId
  const otherFile = await s.files.put(accountId, { name: 'notes.txt', body: Buffer.from('Notes'), source: 'upload' })
  for (const files of [[{ name: otherFile.name, fileId: otherFile.id, size: otherFile.size, text: otherFile.text.status, lineCount: otherFile.text.lineCount, truncated: otherFile.text.truncated }], []]) {
    const [edit] = await s.records.mutate(accountId, 'browser', [{ mutationId: 'files-' + files.length, op: 'patch', collection: 'issues', id: 'ISS-1', data: { files } }])
    assert.equal(edit?.status, 'applied')
    assert.equal(await (await s.app.request(path, { headers })).text(), 'a,b')
  }
  const other = await signIn(s, 'rui@example.invalid')
  assert.equal((await s.app.request(path, { headers: other.headers })).status, 404)
})

test('an item typed in the app is marked as holding a stranger’s text before a run can start with a message that came by mail', async t => {
  const { s, accountId, computer, first } = await mailItem(t)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'typed', collection: 'issues', id: 'ISS-7', op: 'put', data: { title: 'Typed here', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [] } }])
  const marked = async (options?: Parameters<typeof s.records.get>[3]) => (await s.records.get(accountId, 'issues', 'ISS-7', options))?.data?.['outside'] === true
  assert.equal(await marked(), false)
  const seen: Array<[string, boolean]> = []
  const saves = s.records.addActivity
  const starts = s.runs.start
  t.mock.method(s.records, 'addActivity', async (...args: Parameters<typeof saves>) => {
    if (args[2].entry.issue === 'ISS-7') seen.push(['saved', await marked(args[3])])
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
  cpSync(all, dir, { recursive: true, filter: from => !from.endsWith('.sql') || basename(from) < '012' })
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

test('of the messages that wait, the one whose file is gone gets one reply, and the others start without another word', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r0', 'Add the deposit.')
  await say('r1', 'Use this.', 'lease.txt')
  await say('r2', 'And the notice period.')
  s.platform.mail.sent.length = 0
  const waits = await comment(s, accountId, 'Use this.')
  const [file] = (waits?.['attach'] ?? []) as { fileId: FileId }[]
  assert.ok(file)
  await s.files.remove(accountId, file.fileId)
  await computer.finish(first, 'Read.')
  for (let look = 0; look < 8; look++) {
    await process(s)
    s.platform.clock.advance(11 * 60_000)
  }
  assert.deepEqual(s.platform.mail.sent.map(m => m.text.split('\n')[0]), ['Read.', 'One of the files is gone. Send your message again with the file. Your message is kept in the issue.'])
  const [next, ...more] = await computer.claim()
  assert.deepEqual(more, [])
  assert.match(next?.prompt ?? '', /Add the deposit\.[^]*And the notice period\./)
  assert.doesNotMatch(next?.prompt ?? '', /Use this\./)
  assert.equal(await runCount(s, accountId), 2)
})

test('a start that fails for a reason that can pass is tried again, and its words reach nobody', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await computer.finish(first, 'Read.')
  await process(s)
  s.platform.mail.sent.length = 0
  const { start } = s.runs
  const errors = [new Error('internal words'), new HttpError(409, 'cannot_start', 'internal words'), new HttpError(404, 'not_found', 'internal words')]
  t.mock.method(s.runs, 'start', async (...args: Parameters<typeof start>) => {
    const error = errors.shift()
    if (error) throw error
    return start(...args)
  })
  await say('r1', 'Add the deposit.')
  for (let look = 0; look < 4; look++) {
    s.platform.clock.advance(61_000)
    await process(s)
  }
  assert.deepEqual([errors.length, await runCount(s, accountId)], [0, 2])
  assert.doesNotMatch(s.platform.mail.sent.map(m => m.text).join(), /internal words|could not read/)
})

for (const hidden of [false, true]) test(`a step that can’t start lets the messages after it go on${hidden ? ', but not on a private issue, where its file is not named either' : ''}`, async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Use this.', 'lease.txt')
  await say('r2', 'Add the deposit.')
  const { rowCount } = await s.platform.db.query("update channels_inbound set step = 'channels:' || id where id = (select id from channels_inbound where waits_for = 'ISS-1' order by seq limit 1)")
  assert.equal(rowCount, 1)
  const [file] = ((await comment(s, accountId, 'Use this.'))?.['attach'] ?? []) as { fileId: FileId }[]
  assert.ok(file)
  await s.files.remove(accountId, file.fileId)
  if (hidden) await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', op: 'patch', collection: 'issues', id: 'ISS-1', data: { importedPrivate: true } }])
  await computer.finish(first, 'Read.')
  await process(s)
  await process(s)
  const said = s.platform.mail.sent.map(m => m.text.split('\n')[0]).slice(-2)
  const [next, ...more] = await computer.claim()
  assert.deepEqual(more, [])
  if (hidden) {
    assert.equal(next, undefined)
    assert.ok(said.includes('Your message is saved, and Legan has not started on it. Its issue is private. Share the issue with Legan first, then write again to go on.'))
    return assert.doesNotMatch(s.platform.mail.sent.map(m => m.text).join(), /files is gone|kept in the issue|lease/)
  }
  assert.ok(said.includes('One of the files is gone. Send your message again with the file. Your message is kept in the issue.'))
  assert.match(next?.prompt ?? '', /Add the deposit\./)
})

const FILE_GONE = 'One of the files is gone. Send your message again with the file. Your message is kept in the issue.'

async function loseFile(s: Setup, accountId: AccountId, text: string) {
  const [file] = ((await comment(s, accountId, text))?.['attach'] ?? []) as { fileId: FileId }[]
  assert.ok(file)
  await s.files.remove(accountId, file.fileId)
}

test('two messages of one person whose files are gone get one reply that counts both, and each other channel gets its own', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Use this.', 'lease.txt')
  await say('r2', 'And this.', 'annex.txt')
  await say('r3', 'Add the deposit.')
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  await postUpdate(s, privateMessage(an, { caption: 'My copy.', reply_to_message: { message_id: 9001 }, document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'copy.txt', file_size: 19 } }))
  await process(s)
  for (const text of ['Use this.', 'And this.', 'My copy.']) await loseFile(s, accountId, text)
  s.platform.mail.sent.length = 0
  s.telegramCalls.length = 0
  await computer.finish(first, 'Read.')
  for (let look = 0; look < 3; look++) {
    await process(s)
    s.platform.clock.advance(61_000)
  }
  assert.deepEqual(s.platform.mail.sent.map(m => m.text.split('\n')[0]).filter(text => text !== 'Read.'), ['Files in 2 of your messages are gone. Send those messages again with their files. They are kept in the issue.'])
  assert.deepEqual(chat(s).map(text => text.split('\n')[0]).filter(text => /gone/.test(text ?? '')), [FILE_GONE])
  const run = (await computer.claim()).find(spec => /Add the deposit\./.test(spec.prompt))
  assert.ok(run)
  assert.doesNotMatch(run.prompt, /Use this|And this|My copy/)
})

test('a crash after a message was let go tells nobody twice, and the others still start', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Use this.', 'lease.txt')
  await say('r2', 'Add the deposit.')
  await loseFile(s, accountId, 'Use this.')
  s.platform.mail.sent.length = 0
  const { start } = s.runs
  let tries = 0
  t.mock.method(s.runs, 'start', async (...args: Parameters<typeof start>) => {
    if (++tries === 2) throw new Error('the server stopped here')
    return start(...args)
  })
  await computer.finish(first, 'Read.')
  for (let look = 0; look < 6; look++) {
    await process(s)
    s.platform.clock.advance(61_000)
  }
  assert.equal(tries, 3)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text.split('\n')[0]), ['Read.', FILE_GONE])
  assert.match((await computer.claim())[0]?.prompt ?? '', /Add the deposit\./)
})

test('the same mail sent again with its file, after the file was gone, is work and not a second copy', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Use this.', 'lease.txt')
  await loseFile(s, accountId, 'Use this.')
  await computer.finish(first, 'Read.')
  await process(s)
  assert.deepEqual(await computer.claim(), [])
  await say('r2', 'Use this.', 'lease.txt')
  assert.doesNotMatch(s.platform.mail.sent.map(m => m.text).join(), /already sent/)
  assert.match((await computer.claim())[0]?.prompt ?? '', /Use this\./)
})

test('a message that arrives while an older step can’t start goes on, and the older one gets its reply', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Use this.', 'lease.txt')
  await loseFile(s, accountId, 'Use this.')
  await s.platform.db.query("update channels_inbound set step = 'channels:' || id where waits_for = 'ISS-1'")
  await computer.finish(first, 'Read.')
  s.platform.mail.sent.length = 0
  await say('r2', 'Add the deposit.')
  await process(s)
  assert.equal(s.platform.mail.sent.filter(m => m.text.startsWith(FILE_GONE)).length, 1)
  const [run] = await computer.claim()
  assert.match(run?.prompt ?? '', /Add the deposit\./)
  assert.doesNotMatch(run?.prompt ?? '', /Use this\./)
})

test('a message deleted while its file is found gone gets no reply and keeps no reason, and the others start', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Use this.', 'lease.txt')
  await say('r2', 'Add the deposit.')
  await loseFile(s, accountId, 'Use this.')
  s.platform.mail.sent.length = 0
  const { start } = s.runs
  t.mock.method(s.runs, 'start', async (...args: Parameters<typeof start>) => {
    await s.platform.db.query("update channels_inbound set text_deleted_at = $1 where id = (select id from channels_inbound where waits_for = 'ISS-1' order by seq limit 1)", [s.platform.clock.now()])
    return start(...args)
  }, { times: 1 })
  await computer.finish(first, 'Read.')
  await process(s)
  await process(s)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text.split('\n')[0]), ['Read.'])
  assert.deepEqual((await s.platform.db.query("select 1 from channels_inbound where outcome ? 'why'")).rows, [])
  assert.match((await computer.claim())[0]?.prompt ?? '', /Add the deposit\./)
})

test('an album with one file gone is one message: one reply, nothing starts from the rest of it, and the message before it starts', async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await s.handle.recordSent(accountId, { channel: 'telegram', workItemId: 'ISS-1', botId: Number(BOT_TOKEN.split(':')[0]), chatId: an.id, telegramMessageId: 9001 })
  await say('r1', 'Add the deposit.')
  for (const n of [1, 2, 3]) {
    await postUpdate(s, privateMessage(an, { message_id: n, media_group_id: 'album', reply_to_message: { message_id: 9001 }, document: { file_id: `F${n}`, file_unique_id: `U${n}`, file_name: `part-${n}.txt`, file_size: 19 }, ...(n === 1 && { caption: 'Compare these.' }) }, n))
  }
  s.platform.clock.advance(2100)
  await process(s)
  const attached = ((await comment(s, accountId, 'Compare these.'))?.['attach'] ?? []) as { fileId: FileId }[]
  assert.equal(attached.length, 3)
  assert.ok(attached[1])
  await s.files.remove(accountId, attached[1].fileId)
  s.telegramCalls.length = 0
  await computer.finish(first, 'Read.')
  for (let look = 0; look < 3; look++) {
    await process(s)
    s.platform.clock.advance(61_000)
  }
  assert.deepEqual(chat(s).map(text => text.split('\n')[0]).filter(text => /gone/.test(text ?? '')), [FILE_GONE])
  const [run, ...more] = await computer.claim()
  assert.deepEqual(more, [])
  assert.match(run?.prompt ?? '', /Add the deposit\./)
  assert.doesNotMatch(run?.prompt ?? '', /Compare these/)
  assert.deepEqual(run?.inputs.filter(input => /part-/.test(input.path)), [])
  assert.deepEqual((await s.platform.db.query('select 1 from channels_inbound where waits_for is not null')).rows, [])
})

test('when no file of the messages is missing, the start is tried again, and nobody hears that a file is gone', async t => {
  const { s, computer, first, say } = await mailItem(t)
  await say('r1', 'Use this.', 'lease.txt')
  t.mock.method(s.runs, 'start', async () => { throw new HttpError(404, 'file_not_found', 'One of the files is gone.') }, { times: 1 })
  await computer.finish(first, 'Read.')
  for (let look = 0; look < 3; look++) {
    await process(s)
    s.platform.clock.advance(61_000)
  }
  assert.doesNotMatch(s.platform.mail.sent.map(m => m.text).join(), /gone/)
  assert.match((await computer.claim())[0]?.prompt ?? '', /Use this\./)
})

for (const winner of ['the message that arrives', 'the end of the work'] as const) test(`two servers that find the same files gone at the same moment send one reply: ${winner} is first`, async t => {
  const { s, accountId, computer, first, say } = await mailItem(t)
  await say('r1', 'Add the deposit.')
  const to = await s.handle.replyAddress(accountId, 'ISS-1')
  await sendEmail(s, mail('r2', to, 'Use this.', ['lease.txt']), { to })
  await s.platform.db.query("update channels_inbound set claimed_until = $1 where status = 'accepted'", [new Date(s.platform.clock.now().getTime() + 1000)])
  await say('r3', 'And this.', 'annex.txt')
  await computer.finish(first, 'Read.')
  s.platform.clock.advance(1100)
  const { start } = s.runs
  const turns = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const
  let arrived = 0
  const seen = () => `${arrived} of two calls to runs.start`
  t.mock.method(s.runs, 'start', async (...args: Parameters<typeof start>) => {
    const turn = turns[arrived++]
    if (turn) await turn.promise
    return start(...args)
  })
  s.platform.mail.sent.length = 0
  const message = s.handle.processNext()
  try {
    await waitFor('the arriving message to call runs.start', () => arrived > 0, { during: message, seen })
    const { rows } = await s.platform.db.query<{ id: string; step: string | null }>("select id, step from channels_inbound where waits_for = 'ISS-1' order by seq")
    assert.equal(rows.length, 3)
    assert.ok(rows.every(row => row.step !== null))
    const ended = drain(s)
    await waitFor('both servers to call runs.start', () => arrived === 2, { during: Promise.race([message, ended]), seen })
    for (const text of ['Use this.', 'And this.']) await loseFile(s, accountId, text)
    const one = winner === 'the message that arrives' ? 0 : 1
    turns[one].resolve()
    await waitFor<boolean | number>(`${winner} to finish`, one === 0 ? message : ended, { seen })
    turns[one === 0 ? 1 : 0].resolve()
    await waitFor('both servers to finish', Promise.all([message, ended]), { seen })
  } finally {
    for (const turn of turns) turn.resolve()
  }
  await process(s)
  await process(s)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text.split('\n')[0]).filter(text => /gone/.test(text ?? '')), ['Files in 2 of your messages are gone. Send those messages again with their files. They are kept in the issue.'])
  assert.match((await computer.claim())[0]?.prompt ?? '', /Add the deposit\./)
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
