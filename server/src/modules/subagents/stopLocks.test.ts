import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { CHECKS_INSIDE, ENDS_INSIDE, FORGETS_LINE, HOLDS_TURNS, LOCKS_CHATS, SAYS_INSIDE, signInOf, TURNS_MAY_CHANGE, turnsIn } from '../runs/testing/turns.ts'
import { askedWith, sendWith, untilAsked, withFiles } from './testing/askFiles.ts'
import { askRun, leaves, oldChat } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { nowScene } from './testing/nowToSub.ts'
import { beside, deadlocksIn, meetAtWrite, settle, type Other } from './testing/sideBySide.ts'
import { calm, give, workplace } from './testing/work.ts'

async function scene() {
  const { s, main } = await withFiles()
  const asked = sendWith(s, main, [])
  await untilAsked(s, main)
  await leaves(asked)
  const question = (await askedWith(s, main))[0]!.run as RunId
  await s.report(await askRun(s), [])
  const sub = await s.started(main.id)
  const spec = await s.works(sub.run)
  await s.report(spec, [])
  const now = async () => [(await s.runs.asks.read(s.platform.db, s.me, [question])).get(question)?.state, ...(await turnsIn(s.platform.db, s.me, sub.session)).map(({ state }) => state)]
  assert.deepEqual(await now(), ['running', 'running'])
  return { s, main, now }
}

const MOMENTS = { 'it holds the turns': HOLDS_TURNS, 'it looked at what may still change': TURNS_MAY_CHANGE, 'it marked the question': /update subagents_asks set stopped_by/, 'it marked the sub-agent': /update subagents_starts set stopped_by/ }
const INSIDE = { 'it holds the turns': HOLDS_TURNS, 'it ended the message in the turn': ENDS_INSIDE }
const ONCE = { 'it holds the turns': HOLDS_TURNS }
const CASES = { 'its computer is removed': MOMENTS, 'its AI account ends': ONCE, 'its computer is paired again': ONCE }

function actsOf(s: Bench, other: Other, main: RunSpec): Record<string, () => Promise<number>> {
  const post = (path: string, body: object) => other.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return {
    'its computer is removed': async () => (await other.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).status,
    'its AI account ends': async () => {
      const account = await signInOf(s.platform.db, main.id as RunId)
      assert.ok(account)
      await other.platform.db.tx(tx => other.platform.outbox.add(tx, 'machines.account.ended', 'ended', { account, accountId: s.me, machine: s.desk.machineId, state: 'signed_out', at: s.platform.clock.now().toISOString() }))
      await other.platform.outbox.drain()
      return 200
    },
    'its computer is paired again': async () => {
      const { code } = await other.machines.createPairingCode(s.me, s.me)
      return (await post('/api/runner/pair', { code, name: 'Desk', os: 'Ubuntu 24.04', previousToken: s.desk.token })).status
    },
  }
}

for (const [what, moments] of Object.entries(CASES)) for (const [when, moment] of Object.entries(moments)) for (const how of what === 'its AI account ends' ? ['Stop all'] : ['Stop all', 'the stop of the main turn']) test(`${how} ends a question that is older than the sub-agent’s turn, and nothing blocks when ${what} after ${when}`, async t => {
  const { s, main, now } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  const acts = actsOf(s, other, main)
  if (how === 'Stop all') {
    await s.done(main)
    await calm(s)
  } else {
    await s.runs.stop(s.me, main.id as RunId)
    await s.report(main, [{ type: 'stopped' }])
  }
  const locks = deadlocksIn(s, other)
  const [, status] = await meetAtWrite(s, moment, () => (how === 'Stop all' ? s.subagents.stopAll(s.me, s.me, main.sessionId) : s.drain()), acts[what]!)
  await settle(s, other)
  const left = (await now()).filter(state => state === 'queued' || state === 'running')
  assert.deepEqual([locks, status, left], [[], status === 204 ? 204 : 200, []])
})

test('Stop all holds only the chats with work that still waits', async () => {
  const { s, main } = await workplace()
  await oldChat(s, 'ses-dates000')
  await give(s, main)
  await calm(s)
  const busy = await s.main({ sessionId: 'ses-dates000', message: 'Long work', requestId: 'busy' })
  await give(s, main, 'Write the dates', 'chat-dates000')
  await s.report(busy, [])
  const { db } = s.platform
  const { tx } = db
  const held: unknown[] = []
  db.tx = <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(one => {
    const query = one.query.bind(one)
    one.query = ((sql: string, values?: unknown[]) => {
      if (LOCKS_CHATS.test(String(sql))) held.push(...values![0] as string[])
      return query(sql, values)
    }) as typeof one.query
    return work(one)
  }, ...more)
  await s.subagents.stopAll(s.me, s.me, main.sessionId)
  assert.deepEqual(held.toSorted(), [main.sessionId, 'ses-dates000'].toSorted())
})

for (const [what, when] of Object.keys(CASES).flatMap(one => Object.keys(INSIDE).map(moment => [one, moment] as const))) for (const isTold of [true, false]) test(`Stop all ends a message in the running turn, which the computer ${isTold ? 'has' : 'never got'}, and nothing blocks when ${what} after ${when}`, async t => {
  const c = await nowScene()
  const other = await beside(c.s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  await c.says('In euros')
  if (isTold) assert.equal((await c.gets(c.spec)).length, 1)
  const locks = deadlocksIn(c.s, other)
  const [, status] = await meetAtWrite(c.s, INSIDE[when as keyof typeof INSIDE], () => c.s.subagents.stopAll(c.s.me, c.s.me, c.session), actsOf(c.s, other, c.main)[what]!)
  await settle(c.s, other)
  const [left] = await c.states()
  assert.deepEqual([locks, status, left === 'handed: with_main' || left?.startsWith('stopped') || left === 'unclear: with_main', (await c.own()).length], [[], status === 204 ? 204 : 200, true, 1], left)
})

test('Stop all against the poll that gives the message out, side by side: nothing blocks, whichever comes first', async t => {
  for (const first of ['the stop', 'the poll'] as const) {
    const c = await nowScene()
    const other = await beside(c.s)
    other.platform.config.messagesNow = true
    t.after(() => other.platform.close())
    await c.says('In euros')
    const locks = deadlocksIn(c.s, other)
    const stop = (by: Other) => by.subagents.stopAll(c.s.me, c.s.me, c.session)
    if (first === 'the stop') await meetAtWrite(c.s, ENDS_INSIDE, () => stop(c.s), () => c.polls([], other))
    else await meetAtWrite(c.s, SAYS_INSIDE, () => c.polls([]), () => stop(other))
    await settle(c.s, other)
    assert.deepEqual([locks, await c.states()], [[], [first === 'the stop' ? 'stopped: with_main' : 'handed: with_main']])
  }
})

const MEETS = { 'the deletion ended its messages': FORGETS_LINE, 'the deletion holds the turns': HOLDS_TURNS, 'the poll looks at the message': CHECKS_INSIDE, 'the poll gives the message out': SAYS_INSIDE }
for (const [when, moment] of Object.entries(MEETS)) test(`the chat of the sub-agent is deleted against the poll that gives a message out, and nothing blocks when ${when}`, async t => {
  const c = await nowScene()
  const other = await beside(c.s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  await c.says('In euros')
  const locks = deadlocksIn(c.s, other)
  const deletes = async (by: Other) => {
    const [answer] = await by.records.mutate(c.s.me, 'browser', [{ mutationId: 'gone', collection: 'agentSessions', id: c.sub.session, op: 'delete' }])
    assert.equal(answer?.status, 'applied')
    await by.platform.outbox.drain()
  }
  const said = when.startsWith('the poll') ? (await meetAtWrite(c.s, moment, () => c.gets(c.spec), () => deletes(other)))[0] : (await meetAtWrite(c.s, moment, () => deletes(c.s), () => c.gets(c.spec, other)))[1]
  await settle(c.s, other)
  const later = (await c.gets(c.spec)).filter(text => text.includes('In euros'))
  assert.deepEqual([locks, said.filter(text => text.includes('In euros')).length, later, await c.states()], [[], when.startsWith('the poll') ? 1 : 0, [], ['refused: chat_deleted']])
  const wakes = await c.wake()
  assert.deepEqual([wakes.length, wakes.filter(prompt => /was deleted by the person/.test(prompt)).length, wakes.filter(prompt => /didn’t read|isn’t known/.test(prompt)).length], [1, 1, 0])
})
