import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type RunId } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { loseRun } from '../runs/testing/kept.ts'
import { bench, turn, type Bench } from './testing/bench.ts'

const states = async (s: Bench, runs: { run: string }[]) => Promise.all(runs.map(async ({ run }) => (await s.run(run)).state))
const session = async (s: Bench, run: string) => (await s.run(run)).sessionId

test('a stop of the main chat stops each of its sub-agents, also with the switch off, and none of another chat', async () => {
  const s = await bench()
  const [main, other] = [await s.main(), await s.main()]
  const subs = [await s.started(main.id), await s.started(main.id)]
  const beside = await s.started(other.id)
  turn(s.platform, 'off')
  await s.runs.stop(s.me, main.id as RunId)
  await s.drain()
  assert.deepEqual(await states(s, [...subs, beside]), ['stopped', 'stopped', 'queued'])
})

test('a stop that is handled late leaves the sub-agents of a later request alone', async () => {
  const s = await bench()
  const main = await s.main({ sessionId: 'talk' })
  const [early, taken] = [await s.started(main.id), await s.started(main.id)]
  const spec = await s.works(taken.run)
  await s.done(spec)
  await s.runs.stop(s.me, main.id as RunId)
  await s.poll(s.desk, { running: [main.id] })
  await s.report(main, [{ type: 'stopped' }])
  s.platform.clock.advance(1)
  const next = await s.main({ sessionId: 'talk' })
  const [later, again] = [await s.started(next.id), await s.started(next.id, { to: taken.session })]
  await s.drain()
  assert.deepEqual(await states(s, [early, later, again]), ['stopping', 'queued', 'queued'])
  assert.deepEqual(await stoppedBy(s), { [early.run]: 'with_main', [taken.run]: 'with_main', [later.run]: null, [again.run]: null })
})

test('after the main chat ended its turn, stopAll stops the sub-agents that go on', async () => {
  const s = await bench()
  const main = await s.main()
  const subs = [await s.started(main.id), await s.started(main.id)]
  await s.report(await s.works(subs[0]!.run), [{ type: 'question', text: 'Which one?' }])
  await s.done(main)
  assert.equal(await s.subagents.stopAll(s.me, s.me, await session(s, main.id)), 2)
  assert.deepEqual(await states(s, subs), ['stopped', 'stopping'])
  assert.equal((await s.subagents.list(s.me, main.id as RunId)).find(one => one.session === subs[0]!.session)?.goesOn, false, 'a question that was stopped makes room')
})

test('stopAll stops a main run that works too, so nothing starts behind it', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  await s.subagents.stopAll(s.me, s.me, await session(s, main.id))
  assert.equal((await s.refused(main.id)).reason, 'stopped')
  assert.deepEqual(await states(s, [sub]), ['stopped'])
})

test('a person stops one sub-agent and the others go on', async () => {
  const s = await bench()
  const main = await s.main()
  const [one, two] = [await s.started(main.id), await s.started(main.id)]
  const chat = await session(s, main.id)
  assert.equal(await s.subagents.stop(s.me, s.me, chat, one.session, 'person'), true)
  assert.equal(await s.subagents.stop(s.me, s.me, chat, one.session, 'person'), false)
  assert.deepEqual(await states(s, [one, two, { run: main.id }]), ['stopped', 'queued', 'running'])
  await s.started(main.id)
})

test('another person and another chat stop nothing', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  const chat = await session(s, main.id)
  assert.equal(await s.subagents.stop(s.me, newId('acct'), chat, sub.session, 'person'), false)
  assert.equal(await s.subagents.stop(s.me, s.me, 'another', sub.session, 'person'), false)
  assert.equal(await s.subagents.stopAll(s.me, newId('acct'), chat), 0)
  assert.deepEqual(await states(s, [sub, { run: main.id }]), ['queued', 'running'])
})

const links = async (s: Bench) => (await s.platform.db.query<{ session: string }>('select session_id as session from subagents_starts order by created_at, session_id')).rows.map(row => row.session)

test('a deleted main chat stops its sub-agents and forgets them, and only them', async () => {
  const s = await bench()
  const [main, other] = [await s.main(), await s.main()]
  const subs = [await s.started(main.id), await s.started(main.id)]
  const beside = await s.started(other.id)
  const chat = await session(s, main.id)
  await s.write('agentSessions', chat, null)
  await s.drain()
  assert.deepEqual(await states(s, [...subs, beside]), ['stopped', 'stopped', 'queued'])
  assert.deepEqual(await links(s), [beside.session])
})

test('a deleted chat of one sub-agent stops and forgets that one', async () => {
  const s = await bench()
  const main = await s.main()
  const [one, two] = [await s.started(main.id), await s.started(main.id)]
  await s.write('agentSessions', one.session, null)
  await s.drain()
  assert.deepEqual(await states(s, [one, two]), ['stopped', 'queued'])
  assert.deepEqual(await links(s), [two.session])
})

const stoppedBy = async (s: Bench) => Object.fromEntries((await s.platform.db.query<{ run: string; by: string | null }>('select run_id as run, stopped_by as by from subagents_starts')).rows.map(row => [row.run, row.by]))

test('older servers see the wake block on every start through the stopped turn', async () => {
  const s = await bench()
  const main = await s.main()
  const chat = await session(s, main.id)
  const [ended, person, agent] = [await s.started(main.id), await s.started(main.id), await s.started(main.id)]
  await s.done(await s.works(ended.run))
  s.platform.clock.advance(-60_000)
  const next = await s.started(main.id, { to: ended.session })
  await s.done(await s.works(next.run))
  await s.subagents.stop(s.me, s.me, chat, person.session, 'person')
  await s.subagents.stop(s.me, s.me, chat, agent.session, 'main_agent')
  assert.equal(await s.subagents.stop(s.me, s.me, chat, ended.session, 'person'), false)
  assert.deepEqual(await stoppedBy(s), { [ended.run]: null, [next.run]: null, [person.run]: 'person', [agent.run]: 'main_agent' })
  await s.done(main)
  assert.equal(await s.subagents.stopAll(s.me, s.me, chat), 0)
  const { rows } = await s.platform.db.query<{ stop_actor: string | null }>('select stop_actor from subagents_starts order by n')
  assert.deepEqual(rows.map(row => row.stop_actor), [null, 'person', 'main_agent', null])
  assert.deepEqual(await stoppedBy(s), { [ended.run]: 'with_main', [next.run]: 'with_main', [person.run]: 'with_main', [agent.run]: 'with_main' })
})

test('stopAll leaves the sub-agents of another person alone', async () => {
  const s = await bench()
  const main = await s.main()
  const [own, theirs] = [await s.started(main.id), await s.started(main.id)]
  await s.done(main)
  await s.platform.db.query('update subagents_starts set started_by = $1 where session_id = $2', [newId('acct'), theirs.session])
  assert.equal(await s.subagents.stopAll(s.me, s.me, await session(s, main.id)), 1)
  assert.deepEqual(await states(s, [own, theirs]), ['stopped', 'queued'])
})

test('a main run that starts while stopAll waits for the chat is stopped too', async () => {
  const s = await bench()
  const main = await s.main({ sessionId: 'talk' })
  const sub = await s.started(main.id)
  await s.done(main)
  let stopping: Promise<number> | undefined
  const woken = await s.runs.start(s.me, { sessionId: 'talk', requestId: 'wake', message: 'Go on', startedBy: s.me }, {
    also: async () => {
      stopping = s.subagents.stopAll(s.me, s.me, 'talk')
      await untilWaiting(s.platform, 1)
    },
  })
  assert.equal(await stopping, 1)
  assert.deepEqual(await states(s, [sub, { run: woken.id }]), ['stopped', 'stopped'])
})

test('the sub-agents of every earlier request stop with a later one, whatever the clock of the server said', async () => {
  const s = await bench()
  const first = await s.main({ sessionId: 'talk' })
  const early = await s.started(first.id)
  await s.done(first)
  s.platform.clock.advance(-60_000)
  const second = await s.main({ sessionId: 'talk' })
  assert.ok(second.id < first.id)
  await s.runs.stop(s.me, second.id as RunId)
  await s.drain()
  assert.match((await states(s, [early]))[0] ?? '', /^stopp/)
})

const SHARED = { title: 'Own', importedPrivate: true, project: 'p-1' }
const gone = async (s: Bench) => {
  await s.write('issues', 'OWN', { ...SHARED, project: null })
  await s.write('issues', 'OWN', null)
}

const ENDS: { name: string; end: (s: Bench, main: string) => Promise<unknown> }[] = [
  { name: 'its question was stopped', end: async (s, id) => { await s.report(await s.works(id), [{ type: 'question', text: 'Which one?' }]); await s.platform.db.tx(tx => s.runs.stopTogether(tx, s.me, [id as RunId], () => true)) } },
  { name: 'its issue was deleted while it asked', end: async (s, id) => { await s.report(await s.works(id), [{ type: 'question', text: 'Which one?' }]); await gone(s) } },
  { name: 'its issue was deleted while it worked', end: gone },
  { name: 'its computer reported a stop by itself', end: async (s, id) => s.report(await s.works(id), [{ type: 'stopped' }]) },
]
for (const { name, end } of ENDS) test(`the sub-agents of a chat stop when ${name}`, async () => {
  const s = await bench()
  await s.write('issues', 'OWN', SHARED)
  const main = await s.main({ issueId: 'OWN' })
  const sub = await s.started(main.id)
  await end(s, main.id)
  await s.drain()
  assert.match((await s.run(main.id)).state, /^stopp/)
  assert.match((await states(s, [sub]))[0] ?? '', /^stopp/)
})

test('a sub-agent that is stopping or lost holds its place, and one that is lost and stopped does not', async () => {
  const s = await bench()
  const main = await s.main()
  const chat = await session(s, main.id)
  const subs = [await s.started(main.id), await s.started(main.id), await s.started(main.id)]
  await s.works(subs[0]!.run)
  await s.subagents.stop(s.me, s.me, chat, subs[0]!.session, 'person')
  assert.deepEqual(await states(s, [subs[0]!]), ['stopping'])
  assert.equal((await s.refused(main.id)).reason, 'too_many_now')
  await loseRun(s.platform.db, subs[0]!.run)
  assert.equal((await s.refused(main.id)).reason, 'too_many_now')
  assert.equal(await s.subagents.stop(s.me, s.me, chat, subs[0]!.session, 'person'), true)
  assert.deepEqual(await states(s, [subs[0]!]), ['lost'])
  await s.started(main.id)
})

test('stopAll stops the sub-agents of a chat that waits for an answer, and its question stays', async () => {
  const s = await bench()
  const main = await s.main()
  const sub = await s.started(main.id)
  await s.report(main, [{ type: 'question', text: 'Which one?' }])
  assert.equal(await s.subagents.stopAll(s.me, s.me, await session(s, main.id)), 1)
  assert.deepEqual(await states(s, [sub, { run: main.id }]), ['stopped', 'waiting_input'])
})

for (const how of ['Stop', 'Stop all']) test(`${how} leaves another person’s earlier start in the same chat unmarked`, async () => {
  const s = await bench()
  const main = await s.main()
  const first = await s.started(main.id)
  await s.done(await s.works(first.run))
  const next = await s.started(main.id, { to: first.session })
  await s.platform.db.query('update subagents_starts set started_by = $1 where run_id = $2', [newId('acct'), first.run])
  if (how === 'Stop') await s.runs.stop(s.me, main.id as RunId)
  else assert.equal(await s.subagents.stopAll(s.me, s.me, await session(s, main.id)), 1)
  await s.drain()
  assert.deepEqual(await stoppedBy(s), { [first.run]: null, [next.run]: 'with_main' })
})
