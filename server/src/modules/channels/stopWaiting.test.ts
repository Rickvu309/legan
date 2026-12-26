import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunView } from '../runs/index.ts'
import { ALBUM_QUIET_MS } from './queue.ts'
import { an, onTelegram, settleAll } from './testing/chatting.ts'
import { MAIL } from './testing/talking.ts'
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

const photo = (n: number) => ({ media_group_id: 'album', photo: [{ file_id: `p${n}`, file_unique_id: `p${n}`, width: 10, height: 10, file_size: 10 }] })

test('the later parts of an album whose work has begun are not named as waiting', async t => {
  const c = await limited(t, 5)
  for (const [n, caption] of ['Compare these bills', undefined].entries()) await postUpdate(c.s, privateMessage(an, { ...(caption && { caption }), ...photo(n) }, 500 + n))
  c.platform.clock.advance(ALBUM_QUIET_MS)
  await c.said()
  assert.equal((await c.platform.db.query("update channels_inbound set status = 'accepted', work_item_id = null where joined_to is not null")).rowCount, 1)
  await c.write('/stop')
  assert.deepEqual(await c.said(), ['Stopped:\n• ISS-1 Compare these bills'])
})

for (const at of ['before its work starts', 'after its work starts'] as const) test(`/stop only counts a message on a private issue, ${at}`, async t => {
  const c = await limited(t, 5)
  await c.write('Write a memo')
  await c.said()
  const [first] = await c.computer.claim()
  assert.ok(first)
  await c.computer.finish(first, 'The memo.')
  await c.said()
  const { closedIssues } = c.records
  const stop = async () => {
    c.records.closedIssues = async (_, ids) => new Set(ids)
    await c.write('/stop')
    await c.platform.outbox.drain()
  }
  const { start } = c.work
  c.work.start = async (...args) => {
    c.work.start = start
    if (at === 'before its work starts') await stop()
    const run = await start(...args)
    if (at === 'after its work starts') await stop()
    return run
  }
  await c.write('Make it shorter')
  const said = await c.said()
  assert.deepEqual(said.filter(text => text.startsWith(WONT)), [`${WONT}\n• 1 more in Legan`])
  assert.doesNotMatch(said.join('\n'), /shorter/)
  c.records.closedIssues = closedIssues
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
