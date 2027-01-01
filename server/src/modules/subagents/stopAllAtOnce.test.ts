import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { CHANGES_A_TURN, ENDS_A_WAITING_MESSAGE, turnsIn } from '../runs/testing/turns.ts'
import { askedWith, sendWith, untilAsked, withFiles } from './testing/askFiles.ts'
import type { Bench } from './testing/bench.ts'
import { asker, leaves, office, oldChat, send, wakesOf } from './testing/asks.ts'
import { beforeQuery, beside, deadlocksIn, meetAtWrite, settle } from './testing/sideBySide.ts'
import { calm, give } from './testing/work.ts'

const asksState = async (s: Bench, run: string) => (await s.runs.asks.read(s.platform.db, s.me, [run as RunId])).get(run as RunId)?.state
const BUSY = 'ses-dates000'
const ALL = ['queued', 'running', 'waiting', 'waiting']

async function scene(files: readonly string[] = []) {
  const { s, main } = await withFiles()
  await oldChat(s, BUSY)
  const busy = await s.main({ sessionId: BUSY, message: 'Long work', requestId: 'busy' })
  const sub = await s.started(main.id)
  const spec = await s.works(sub.run)
  assert.match((await send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'Next' }] }).told()).text, /your message waits for it/)
  await give(s, main, 'Write the dates', 'chat-dates000')
  const asked = sendWith(s, main, files)
  await untilAsked(s, main, 2)
  await leaves(asked)
  const question = (await askedWith(s, main))[1]!
  assert.deepEqual(question.names, files.map(name => `inputs/${name}`))
  const now = async () => {
    return [await asksState(s, question.run), (await s.runs.get(s.me, spec.id as RunId))?.state, ...(await s.runs.line.of(s.platform.db, s.me, main.sessionId)).map(({ state }) => state)]
  }
  assert.deepEqual(await now(), ALL)
  return { s, main, busy, sub, spec, question, now }
}

for (const [what, files] of [['a question', []], ['a question with a file', ['plan.md']]] as const) test(`Stop all ends ${what}, a sub-agent, its message and the work for another chat together, or nothing`, async () => {
  const { s, main, now } = await scene(files)
  const times = beforeQuery(s, ENDS_A_WAITING_MESSAGE, async () => { throw new Error('broke here') })
  await assert.rejects(s.subagents.stopAll(s.me, s.me, main.sessionId), /broke here/)
  assert.deepEqual([times(), await now()], [1, ALL])
  assert.equal(await s.subagents.stopAll(s.me, s.me, main.sessionId), 1)
  assert.deepEqual(await now(), ['stopped', 'stopping', 'stopped', 'stopped'])
})

test('a stop of the main turn ends the same four, and no one of them starts or wakes the chat later', async () => {
  const { s, main, busy, spec, sub, now } = await scene()
  await s.runs.stop(s.me, main.id as RunId)
  await s.report(main, [{ type: 'stopped' }])
  await calm(s)
  assert.deepEqual(await now(), ['stopped', 'stopping', 'stopped', 'stopped'])
  await s.report(spec, [{ type: 'stopped' }])
  await s.done(busy)
  await calm(s)
  assert.deepEqual([(await turnsIn(s.platform.db, s.me, sub.session)).length, (await turnsIn(s.platform.db, s.me, BUSY)).length, (await wakesOf(s, main)).length], [1, 2, 0])
  assert.equal(await s.subagents.stopAll(s.me, s.me, main.sessionId), 0)
  assert.equal((await s.subagents.waits(s.me, s.me, main.sessionId))?.subagents[0]?.stoppedBy, 'with_main')
})

test('a chat with only a question ends it with Stop all', async () => {
  const { s, main } = await withFiles()
  const asked = sendWith(s, main, [])
  const run = await untilAsked(s, main)
  await leaves(asked)
  await s.subagents.stopAll(s.me, s.me, main.sessionId)
  assert.deepEqual([await asksState(s, run), (await s.runs.get(s.me, main.id as RunId))?.state], ['stopped', 'running'])
})

const WRITES = { 'its first end of a turn': CHANGES_A_TURN, 'its end of a message': ENDS_A_WAITING_MESSAGE }
for (const [when, moment] of Object.entries(WRITES)) for (const who of ['the other chat ends its turn', 'the sub-agent ends its turn', 'the question is taken', 'the person writes to the other chat'] as const) test(`Stop all and another server never block each other when ${who} at ${when}`, async t => {
  const { s, main, busy, spec, now } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const locks = deadlocksIn(s, other)
  const post = (path: string, body: object) => other.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify(body) })
  const writes = () => other.app.request('/api/runs', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ sessionId: BUSY, requestId: 'mine', message: 'Of the person', waits: true }) })
  const ends = ({ id, leaseToken }: typeof spec) => post(`/api/runner/runs/${id}/events`, { leaseToken, events: [{ seq: 2, type: 'done', text: 'Done.' }] })
  if (who.endsWith('ends its turn')) await s.report(who === 'the sub-agent ends its turn' ? spec : busy, [])
  const meanwhile = {
    'the question is taken': () => s.poll(s.desk, { running: [main.id, busy.id, spec.id] }),
    'the person writes to the other chat': async () => assert.equal((await writes()).status, 200),
    'the other chat ends its turn': async () => ends(busy),
    'the sub-agent ends its turn': async () => ends(spec),
  }[who]
  await meetAtWrite<unknown, unknown>(s, moment, () => s.subagents.stopAll(s.me, s.me, main.sessionId), meanwhile)
  await settle(s, other)
  assert.deepEqual([locks, (await now()).slice(2), (await turnsIn(s.platform.db, s.me, BUSY)).length], [[], ['stopped', 'stopped'], 2])
})

test('two chats that gave each other work are both stopped at one moment on two servers', async t => {
  const s = await office()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const [one, two] = [await asker(s, { sessionId: 'ses-first000', requestId: 'one' }), await asker(s, { sessionId: 'ses-second00', requestId: 'two' })]
  for (const main of [one, two]) await s.started(main.id)
  await give(s, one, 'For the second', 'chat-second00')
  await give(s, two, 'For the first', 'chat-first000')
  const locks = deadlocksIn(s, other)
  await meetAtWrite(s, /pg_advisory_xact_lock\(hashtextextended\('runs:/, () => s.subagents.stopAll(s.me, s.me, two.sessionId), () => other.subagents.stopAll(s.me, s.me, one.sessionId))
  const left = async (main: string) => (await s.runs.line.of(s.platform.db, s.me, main)).map(({ state }) => state)
  assert.deepEqual([locks, await left(one.sessionId), await left(two.sessionId)], [[], ['stopped'], ['stopped']])
})
