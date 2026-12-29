import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import type { RunView } from '../runs/index.ts'
import { STORED_DAYS } from './limits.ts'
import { ALBUM_QUIET_MS, CLAIM_LEASE_MS } from './queue.ts'
import { deleteOldText } from './retention.ts'
import { an, history, onTelegram, settleAll } from './testing/chatting.ts'
import { failsOnce, whilePlaced } from './testing/holding.ts'
import { MAIL, talking } from './testing/talking.ts'
import { postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

const HOUR = 61 * 60_000
const WONT = 'Your waiting messages won’t start:'

async function limited(t: TestContext, work: number) {
  const s = await setup(t, { perHour: { work, chat: 60 } })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  s.telegramCalls.length = 0
  let id = 100
  const write = async (text: string, more: Record<string, unknown> = {}) => {
    s.platform.clock.advance(100)
    await postUpdate(s, privateMessage(an, { ...(more['document'] ? { caption: text } : { text }), ...more }, ++id))
  }
  const said = async () => {
    await settleAll(s)
    return s.telegramCalls.splice(0).flatMap(call => (call.method === 'sendMessage' ? [String(call.body['text'])] : []))
  }
  const later = async () => {
    s.platform.clock.advance(HOUR)
    return said()
  }
  const runs = async () => Promise.all((await s.records.list(accountId, 'agentRuns')).map(async ({ id: run }) => (await s.runs.get(accountId, run as RunView['id']))?.state ?? ''))
  const titles = async () => (await s.records.list(accountId, 'issues')).map(({ data }) => String(data?.title)).toSorted()
  return { ...s, s, work: s.runs, accountId, headers, computer, write, said, later, runs, titles }
}

type Limited = Awaited<ReturnType<typeof limited>>

test('/stop also ends the requests that wait for the hourly limit, names them, and they don’t start when the hour is over', async t => {
  const c = await limited(t, 2)
  for (let n = 1; n <= 5; n++) {
    await c.write(`/new Write memo ${n}`)
    await c.said()
  }
  await c.write('/stop')
  assert.deepEqual(await c.said(), [`Stopped:\n• ISS-2 Write memo 2\n• ISS-1 Write memo 1\n\n${WONT}\n• “Write memo 3”\n• “Write memo 4”\n• “Write memo 5”`])
  assert.deepEqual([await c.later(), await c.titles(), await c.runs()], [[], ['Write memo 1', 'Write memo 2'], ['stopped', 'stopped']])
})

test('/stop names eight waiting requests and counts the rest', async t => {
  const c = await limited(t, 1)
  for (let n = 1; n <= 24; n++) await c.write(`/new Write memo ${n}`)
  await c.said()
  await c.write('/stop')
  const lines = (await c.said())[0]?.split('\n') ?? []
  assert.deepEqual([lines.slice(0, 5), lines.length, lines.at(-1)], [['Stopped:', '• ISS-1 Write memo 1', '', WONT, '• “Write memo 2”'], 13, '• 15 more in Legan'])
  await c.later()
  assert.equal((await c.runs()).length, 1)
})

test('a request sent after /stop starts as usual, also when Legan is slow to act on /stop', async t => {
  const c = await limited(t, 2)
  for (const n of [1, 2]) await c.write(`/new Write memo ${n}`)
  await c.write('/stop')
  await c.write('/new Write the last memo')
  await c.platform.outbox.drain()
  const said = await c.said()
  assert.deepEqual([said.length, said[0]], [2, `${WONT}\n• “Write memo 1”\n• “Write memo 2”`])
  assert.match(said[1] ?? '', /^Got it\. This is a new issue, ISS-1 \(Write the last memo\)/)
  assert.deepEqual(await c.runs(), ['queued'])
})

test('a request sent after /stop that is over the limit starts when the hour is over', async t => {
  const c = await limited(t, 1)
  for (const n of [1, 2]) await c.write(`/new Write memo ${n}`)
  await c.said()
  await c.write('/stop')
  await c.write('/new Write the last memo')
  assert.equal((await c.said())[0], `Stopped:\n• ISS-1 Write memo 1\n\n${WONT}\n• “Write memo 2”`)
  assert.deepEqual(await c.runs(), ['stopped'])
  await c.later()
  assert.deepEqual([await c.titles(), (await c.runs()).toSorted()], [['Write memo 1', 'Write the last memo'], ['queued', 'stopped']])
})

test('work that was going, started by a request sent after /stop, goes on when Legan is slow to act on /stop', async t => {
  const c = await limited(t, 5)
  await c.write('/new Write a memo')
  await c.write('/stop')
  await c.write('/new Write the last memo')
  while (await c.handle.processNext()) {}
  assert.equal((await c.said()).at(-1), 'Stopped:\n• ISS-1 Write a memo')
  assert.deepEqual((await c.runs()).toSorted(), ['queued', 'stopped'])
})

const during = (c: Limited, at: 'before its issue is made' | 'before its work starts' | 'after its work starts', stop = async (): Promise<unknown> => {
  await c.write('/stop')
  return c.platform.outbox.drain()
}) => {
  if (at === 'before its issue is made') return whilePlaced(c, stop)
  const { start } = c.work
  c.work.start = async (...args) => {
    c.work.start = start
    if (at === 'before its work starts') await stop()
    const run = await start(...args)
    if (at === 'after its work starts') await stop()
    return run
  }
}

for (const at of ['before its issue is made', 'before its work starts', 'after its work starts'] as const) test(`/stop while a request is being started, ${at}: nothing goes on, and the person reads it once`, async t => {
  const c = await limited(t, 5)
  during(c, at)
  await c.write('/new Write a memo')
  assert.deepEqual(await c.said(), [`${WONT}\n• ISS-1 Write a memo`])
  for (const state of await c.runs()) assert.equal(state, 'stopped')
  assert.deepEqual([await c.computer.claim(), await c.later()], [[], []])
  assert.deepEqual((await c.platform.db.query('select 1 from channels_inbound where waits_for is not null or status = $1', ['accepted'])).rows, [])
  await c.write('/new Write a memo')
  assert.equal((await c.said()).length, 1)
  assert.equal((await c.computer.claim()).length, 1, 'the same request sent again starts')
})

for (const at of ['before its work starts', 'after its work starts'] as const) for (const tries of ['one', 'two']) test(`/stop came between two messages on one issue and is read ${at}, with ${tries} at work on it: nothing goes on, and the person hears about both`, async t => {
  const c = await limited(t, 5)
  await c.write('Write a memo')
  await c.said()
  const [first] = await c.computer.claim()
  assert.ok(first)
  await c.write('Make it shorter')
  await c.said()
  const { start } = c.work
  if (tries === 'one') {
    c.work.start = async () => {
      c.work.start = start
      throw new HttpError(409, 'session_busy', 'Not now.')
    }
    await c.computer.finish(first, 'The memo.')
    await c.said()
  }
  await c.write('/stop')
  if (tries === 'two') await c.computer.finish(first, 'The memo.')
  const { rows } = await c.platform.db.query<{ id: string }>("select max(telegram_message_id) as id from channels_outbound where work_item_id = 'ISS-1'")
  const reply = { reply_to_message: { message_id: Number(rows[0]?.id) } }
  await c.write('Add a summary', reply)
  during(c, at, () => c.platform.outbox.drain())
  const said = await c.said()
  assert.equal(said.filter(text => text === `${WONT}\n• ISS-1 Write a memo`).length, 1, said.join('\n'))
  assert.equal(said.filter(text => (tries === 'one' ? /^Your message is saved on ISS-1 \(Write a memo\)\. You stopped this work/ : /^The work on ISS-1 \(Write a memo\) was stopped\./).test(text)).length, 1, said.join('\n'))
  if (tries === 'one') assert.doesNotMatch(said.join('\n'), /Got it/)
  assert.deepEqual([await c.runs(), await c.computer.claim(), await c.later()], [['done', 'stopped'], [], []])
  await c.write('Add a summary', reply)
  await c.said()
  assert.equal((await c.computer.claim()).length, 1, 'sent again, the second one starts')
})

test('a file with words that waits for the limit ends with /stop, and starts when it is sent again', async t => {
  const c = await limited(t, 1)
  await c.write('/new Write a memo')
  await c.said()
  const document = { file_id: 'lease', file_unique_id: 'lease', file_name: 'lease.txt', mime_type: 'text/plain', file_size: 10 }
  await c.write('Read the lease', { document })
  await c.said()
  await c.write('/stop')
  assert.deepEqual(await c.said(), [`Stopped:\n• ISS-1 Write a memo\n\n${WONT}\n• “Read the lease”`])
  await c.later()
  assert.deepEqual(await c.runs(), ['stopped'])
  await c.write('Read the lease', { document })
  await c.said()
  assert.equal((await c.computer.claim()).length, 1)
})

test('a file that waited for earlier work starts when it is sent again after /stop', async t => {
  const c = await limited(t, 5)
  await c.write('Write a memo')
  await c.said()
  const document = { file_id: 'lease', file_unique_id: 'lease', file_name: 'lease.txt', mime_type: 'text/plain', file_size: 10 }
  await c.write('Read the lease', { document })
  assert.match((await c.said())[0] ?? '', /^Your message is saved on ISS-1/)
  await c.write('/stop')
  await c.said()
  await c.write('Read the lease', { document })
  assert.doesNotMatch((await c.said()).join('\n'), /already sent this/)
  assert.equal((await c.computer.claim()).length, 1)
})

const photo = (n: number) => ({ media_group_id: 'album', photo: [{ file_id: `p${n}`, file_unique_id: `p${n}`, width: 10, height: 10, file_size: 10 }] })

test('the files of an album end together with its words, and are named once', async t => {
  const c = await limited(t, 1)
  await c.write('/new Write a memo')
  await c.said()
  for (const [n, caption] of ['Compare these bills', undefined, undefined].entries()) await postUpdate(c.s, privateMessage(an, { ...(caption && { caption }), ...photo(n) }, 500 + n))
  await c.said()
  await c.write('/stop')
  assert.deepEqual(await c.said(), [`Stopped:\n• ISS-1 Write a memo\n\n${WONT}\n• “Compare these bills”`])
  c.platform.clock.advance(ALBUM_QUIET_MS)
  assert.deepEqual([await c.later(), await c.titles()], [[], ['Write a memo']])
})

test('the later parts of an album whose work has begun are not named as waiting', async t => {
  const c = await limited(t, 5)
  for (const [n, caption] of ['Compare these bills', undefined].entries()) await postUpdate(c.s, privateMessage(an, { ...(caption && { caption }), ...photo(n) }, 500 + n))
  c.platform.clock.advance(ALBUM_QUIET_MS)
  await c.said()
  assert.equal((await c.platform.db.query("update channels_inbound set status = 'accepted', work_item_id = null where joined_to is not null")).rowCount, 1)
  await c.write('/stop')
  assert.deepEqual(await c.said(), ['Stopped:\n• ISS-1 Compare these bills'])
})

test('a forward that waits for the limit ends with /stop, and joins no work later', async t => {
  const c = await limited(t, 1)
  await c.write('/new Write a memo')
  await c.said()
  await c.write('Their words', { forward_origin: { type: 'hidden_user' } })
  await c.said()
  await c.write('/stop')
  assert.deepEqual(await c.said(), [`Stopped:\n• ISS-1 Write a memo\n\n${WONT}\n• “Their words”`])
  assert.deepEqual([await c.later(), await c.runs(), await c.titles()], [[], ['stopped'], ['Write a memo']])
})

test('two messages for one piece of work end together with /stop, and deleting one starts nothing', async t => {
  const c = await talking(t)
  await c.write('Write a memo')
  await c.write('One page')
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  failsOnce(c)
  await turn.done()
  await c.settle()
  c.platform.clock.advance(CLAIM_LEASE_MS + 1000)
  await c.write('/stop')
  await c.platform.outbox.drain()
  assert.deepEqual(await c.settle(), [`${WONT}\n• “Write a memo”`])
  const ofWork = async () => (await c.platform.db.query<{ status: string }>("select status from channels_inbound where kind = 'step' order by seq")).rows.map(row => row.status)
  assert.deepEqual(await ofWork(), ['processed', 'processed'])
  const first = (await c.entries()).find(entry => entry.text === 'Write a memo')
  assert.ok((await c.app.request(`/api/bot/entries/${first?.id}`, { method: 'DELETE', headers: c.headers })).ok)
  c.platform.clock.advance(HOUR)
  assert.deepEqual([await c.settle(), await c.items(), await c.work()], [[], [], []])
})

test('two messages for one piece of work stay with its issue when /stop comes while it is being made', async t => {
  const c = await talking(t)
  await c.write('Write a memo')
  await c.write('One page')
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
  await turn.done()
  whilePlaced(c, async () => {
    await c.write('/stop')
    await c.platform.outbox.drain()
  })
  assert.deepEqual((await c.settle()).slice(1), [`${WONT}\n• ISS-1 Write a memo`])
  assert.deepEqual((await c.platform.db.query("select status, work_item_id as item from channels_inbound where kind = 'step' order by seq")).rows, [{ status: 'processed', item: 'ISS-1' }, { status: 'processed', item: 'ISS-1' }])
  assert.deepEqual(await c.work(), [])
})

test('the stored text of an album that /stop ended goes with the rest after 30 days', async t => {
  const c = await limited(t, 5)
  for (const n of [0, 1]) await postUpdate(c.s, privateMessage(an, { ...(n === 0 && { caption: 'Compare these bills' }), media_group_id: 'album', document: { file_id: `f${n}`, file_unique_id: `f${n}`, file_name: `bill-${n}.pdf`, mime_type: 'application/pdf', file_size: 10 } }, 500 + n))
  c.platform.clock.advance(ALBUM_QUIET_MS)
  failsOnce(c)
  await c.said()
  c.platform.clock.advance(CLAIM_LEASE_MS + 1000)
  await c.write('/stop')
  await c.platform.outbox.drain()
  assert.deepEqual(await c.said(), [`${WONT}\n• “Compare these bills”`])
  c.platform.clock.advance((STORED_DAYS + 1) * 24 * HOUR)
  await deleteOldText(c.platform)
  assert.deepEqual((await c.platform.db.query<{ payload: unknown }>('select payload from channels_inbound where album is not null')).rows.map(row => row.payload), [{}, {}])
})

for (const at of ['before its work starts', 'after its work starts'] as const) for (const again of [false, true]) test(`/stop only counts a message on a private issue, ${at}${again ? ', also when it has to be tried again' : ''}`, async t => {
  const c = await limited(t, 5)
  await c.write('Write a memo')
  await c.said()
  const [first] = await c.computer.claim()
  assert.ok(first)
  await c.computer.finish(first, 'The memo.')
  await c.said()
  const { closedIssues } = c.records
  during(c, at, async () => {
    let answers = !again
    c.records.closedIssues = async (_, ids) => {
      if (answers) return new Set(ids)
      answers = true
      throw new Error('No answer.')
    }
    await c.write('/stop')
    await c.platform.outbox.drain()
    if (!again) return
    c.platform.clock.advance(CLAIM_LEASE_MS / 2)
    await c.platform.outbox.drain()
    assert.equal(answers, true)
  })
  await c.write('Make it shorter')
  const said = await c.said()
  c.platform.clock.advance(60_000)
  said.push(...(await c.said()))
  assert.deepEqual(said.filter(text => text.startsWith(WONT)), [`${WONT}\n• 1 more in Legan`])
  assert.doesNotMatch(said.join('\n'), /shorter/)
  c.records.closedIssues = closedIssues
})

test('a message deleted before /stop is tried again is not named', async t => {
  const c = await limited(t, 1)
  for (const text of ['/new Write a memo', '/new Draw a plan', '/new Make a list']) await c.write(text)
  await c.said()
  const unread = t.mock.method(c.records, 'closedIssues', async () => { throw new Error('No answer.') })
  await c.write('/stop')
  assert.deepEqual(await c.said(), [])
  unread.mock.restore()
  const plan = (await history(c.s, c.headers)).find(entry => entry.text?.endsWith('Draw a plan'))
  assert.ok((await c.app.request(`/api/bot/entries/${plan?.id}`, { method: 'DELETE', headers: c.headers })).ok)
  c.platform.clock.advance(60_000)
  assert.deepEqual(await c.said(), [`Stopped:\n• ISS-1 Write a memo\n\n${WONT}\n• “Make a list”`])
})

test('when /stop has to be tried again, it still names the requests that it ended', async t => {
  const c = await limited(t, 1)
  await c.write('/new Write a memo')
  await c.said()
  await c.write('Make it shorter')
  await c.write('/new Draw a plan')
  await c.said()
  const unread = t.mock.method(c.records, 'closedIssues', async () => { throw new Error('No answer.') })
  await c.write('/stop')
  assert.deepEqual(await c.said(), [])
  assert.ok(unread.mock.callCount() > 0)
  unread.mock.restore()
  c.platform.clock.advance(60_000)
  assert.deepEqual(await c.said(), [`Stopped:\n• ISS-1 Write a memo\n\n${WONT}\n• “Make it shorter”\n• “Draw a plan”`])
  await c.write('/stop')
  assert.doesNotMatch((await c.said()).join('\n'), /ISS-1|shorter|plan/)
})

test('/stop leaves alone a mail and another person’s requests that wait for the limit', async t => {
  const c = await limited(t, 1)
  const { accountId: other } = await signIn(c.s, 'binh@khachhang.vn')
  await c.write('/new Write a memo')
  await c.said()
  await sendEmail(c.s, MAIL)
  for (const n of [1, 2]) await sendEmail(c.s, MAIL.replaceAll('an@khachhang.vn', 'binh@khachhang.vn').replace('<m1@', `<b${n}@`).replace('Client memo', `Plan ${n}`), { from: 'binh@khachhang.vn' })
  await c.said()
  await c.write('/stop')
  assert.deepEqual(await c.said(), ['Stopped:\n• ISS-1 Write a memo'])
  await c.later()
  assert.deepEqual([await c.titles(), (await c.runs()).toSorted(), (await c.records.list(other, 'issues')).length], [['Client memo', 'Write a memo'], ['queued', 'stopped'], 2])
})
