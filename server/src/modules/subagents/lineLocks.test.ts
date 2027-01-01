import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { messagesKept, turnsIn, waitsStill, WRITES_LINE } from '../runs/testing/turns.ts'
import { asker, oldChat } from './testing/asks.ts'
import { bench, type Bench } from './testing/bench.ts'
import { beside, deadlocksIn, meetAtWrite, type Other } from './testing/sideBySide.ts'
import { calm, give, TASK, TO, turnsOf, workplace } from './testing/work.ts'

type At = Pick<Other, 'app' | 'platform' | 'records' | 'runs'>

async function call({ app }: At, { tools }: RunSpec, name: string, input: object): Promise<string> {
  const res = await app.request(tools!.path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }) })
  const text = await res.text()
  assert.doesNotMatch(text, /internal|went wrong/i)
  return text
}

let written = 0
async function remove(at: At, me: Bench['me'], session: string): Promise<void> {
  const [answer] = await at.records.mutate(me, 'browser', [{ mutationId: `gone-${++written}`, collection: 'agentSessions', id: session, op: 'delete' }])
  assert.equal(answer?.status, 'applied')
}

const lineOf = async (s: Bench, main: RunSpec) => (await s.runs.line.of(s.platform.db, s.me, main.sessionId)).map(({ message, state, reason }) => [message, state, reason])
const works = async (s: Bench) => (await turnsOf(s)).filter(({ message }) => message === TASK).length

async function twoServers() {
  const place = await workplace()
  const other = await beside(place.s)
  return { ...place, other }
}

for (const state of ['queued', 'running'] as const) test(`a stop of a ${state} turn that meets a message on its way ends that message`, async t => {
  const { s, main, other } = await twoServers()
  t.after(() => other.platform.close())
  const turn = state === 'running' ? await asker(s, { sessionId: TO, message: 'Go' }) : await s.runs.start(s.me, { sessionId: TO, requestId: 'queued', message: 'Go', startedBy: s.me, pick: { agent: 'claude', chosen: true } })
  await meetAtWrite(s, WRITES_LINE, () => give(s, main), () => other.runs.stop(s.me, turn.id as RunId))
  assert.deepEqual(await lineOf(s, main), [[TASK, 'stopped', 'chat_stopped']])
  if (state === 'running') await s.done(await s.works(turn.id))
  await calm(s)
  assert.equal(await works(s), 0)
})

for (const which of ['that gets the work', 'that gives it'] as const) test(`a chat ${which}, deleted while the message is on its way, leaves no text and no turn`, async t => {
  const { s, main, other } = await twoServers()
  t.after(() => other.platform.close())
  await meetAtWrite(s, WRITES_LINE, () => give(s, main), () => remove(other, s.me, which === 'that gives it' ? main.sessionId : TO))
  await calm(s)
  assert.deepEqual(await lineOf(s, main), [['', which === 'that gives it' ? 'stopped' : 'refused', 'chat_deleted']])
  assert.equal(await works(s), 0)
})

test('a message to a chat that was deleted in the same moment is refused and not kept', async () => {
  const { s, main } = await workplace()
  const put = (session: string, from: string) => s.platform.db.tx(tx => s.runs.line.put(tx, s.me, { session, person: s.me, from, writtenBy: { by: 'agent', run: main.id as RunId }, key: `${session}-${from}`, countsFor: main.id, message: TASK, carries: [] }))
  await s.write('agentSessions', TO, null)
  await assert.rejects(put(TO, main.sessionId), { code: 'chat_deleted' })
  await assert.rejects(put(main.sessionId, TO), { code: 'chat_deleted' })
  assert.deepEqual(await messagesKept(s.platform.db), [])
})

test('a start that finds its chat deleted keeps no text and says so', async () => {
  const { s, main } = await workplace()
  await give(s, main)
  await s.write('agentSessions', TO, null)
  await waitsStill(s.platform.db, TASK)
  await calm(s)
  assert.deepEqual(await lineOf(s, main), [['', 'refused', 'chat_deleted']])
})

type Scene = { s: Bench; main: RunSpec; to: string; busy: RunSpec; also: RunSpec }
const JOBS: Record<string, (at: At, scene: Scene) => Promise<unknown>> = {
  'a stop': (at, { s, busy }) => at.runs.stop(s.me, busy.id as RunId),
  'a stop of two chats': (at, { s, busy, also }) => at.platform.db.tx(tx => at.runs.stopTogether(tx, s.me, [busy.id as RunId, also.id as RunId], () => true)),
  'a take back': (at, { s, main, to }) => call(at, main, 'stop_subagent', { chat: s.runs.search.nameOf(to) }),
  'a new message': (at, { s, main, to }) => call(at, main, 'message_chat', { messages: [{ chat: s.runs.search.nameOf(to), message: 'More', kind: 'work' }] }),
  'a start': at => at.platform.outbox.drain(),
  'the chat is deleted': (at, { s, to }) => remove(at, s.me, to),
  'the chat that asked is deleted': (at, { s, main }) => remove(at, s.me, main.sessionId),
}
const PAIRS = Object.keys(JOBS).flatMap(first => Object.keys(JOBS).flatMap(second => (first === second ? [] : [[first, second] as const])))
const LANES = 6

for (let lane = 0; lane < LANES; lane++) test(`everything that changes waiting messages meets without a deadlock, part ${lane + 1}`, async t => {
  const s = await bench()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const deadlocks = deadlocksIn(s, other)
  for (const [i, [first, second]] of PAIRS.entries()) {
    if (i % LANES !== lane) continue
    const [to, too] = [`ses-first${String(i).padStart(3, '0')}`, `ses-other${String(i).padStart(3, '0')}`]
    for (const session of [to, too]) await oldChat(s, session)
    const main = await asker(s, { sessionId: `main-pair-${i}` })
    const [busy, also] = [await asker(s, { sessionId: to, message: 'Go' }), await asker(s, { sessionId: too, message: 'Go' })]
    for (const session of [to, too]) await give(s, main, TASK, s.runs.search.nameOf(session))
    if ([first, second].includes('a start')) await s.done(busy)
    const scene = { s, main, to, busy, also }
    await meetAtWrite(s, WRITES_LINE, () => JOBS[first]!(s, scene), () => JOBS[second]!(other, scene))
    assert.deepEqual(deadlocks, [], `${first}, then ${second}`)
    const gone = [first, second].includes('the chat that asked is deleted') ? [to, too] : [first, second].includes('the chat is deleted') ? [to] : []
    const kept = (await s.runs.line.of(s.platform.db, s.me, main.sessionId)).filter(({ session, message, state }) => gone.includes(session) && (message !== '' || state === 'waiting'))
    assert.deepEqual(kept, [], `${first}, then ${second}`)
    for (let rounds = 0; rounds < 2; rounds++) {
      for (const session of [to, too, main.sessionId]) for (const turn of await turnsIn(s.platform.db, s.me, session)) if (['queued', 'running'].includes(turn.state)) await s.runs.stop(s.me, turn.id)
      for (const spec of [main, busy, also]) if ((await turnsIn(s.platform.db, s.me, spec.sessionId)).some(turn => turn.id === spec.id && turn.state === 'stopping')) await s.report(spec, [{ type: 'stopped' }])
      await calm(s)
    }
  }
})
