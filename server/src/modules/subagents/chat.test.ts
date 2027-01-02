import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, SubagentsChat, SubagentsOfChat } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { CHATS_TO_STOP, forgetComputer, markOutside, markWaiting } from '../runs/testing/turns.ts'
import { askRun, asker, office, send, FORKS, leaves, oldChat, question } from './testing/asks.ts'
import { bench, turn, type Bench } from './testing/bench.ts'
import { beforeQuery } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'
import { calm, give, PRICES, TO, turnsOf, working } from './testing/work.ts'

const read = (s: Bench, chat: string, headers = s.person.headers) => s.app.request(`/api/subagents/chats/${chat}`, { headers })
const mainOf = async (s: Bench, chat: string): Promise<SubagentsOfChat> => {
  const res = await read(s, chat)
  assert.equal(res.status, 200)
  const seen = await res.json() as SubagentsChat
  assert.ok('main' in seen)
  return seen.main
}
const press = async (s: Bench, path: string, headers = s.person.headers) => {
  const res = await s.app.request(`/api/subagents/chats/${path}`, { method: 'POST', headers })
  return res.status === 200 ? (await res.json() as { stopped: number }).stopped : res.status
}

async function shared(s: Bench) {
  const other = await testSignIn(s.app, s.platform)
  const studio = await s.app.request('/api/auth/workspace', { method: 'POST', headers: { ...s.person.headers, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Studio', slug: 'studio' }) })
  assert.equal(studio.status, 201)
  const members = membersFor(s.platform.db, s.me)
  await members.allowSeveral()
  await members.join(other.accountId, 'Admin')
  const inside = (headers: Record<string, string>) => ({ ...headers, 'x-legan-workspace': s.me })
  const put = (visibility: 'Workspace' | 'Restricted') => s.write('documents', 'THEIRS', { title: 'Prices', blocks: [], owner: other.accountId, visibility, draft: false, access: [] })
  return { owner: inside(s.person.headers), member: inside(other.headers), put }
}

const spent = (fresh: number, cached: number) => ({ tokens: { total: { model: { fresh, cached, written: 0, output: 10 } } } })

test('the page reads what each sub-agent does and what the main chat waits for', async () => {
  const s = await bench()
  const { main, session, subs, specs } = await family(s, 2)
  await s.done(main)
  await s.done(specs[0]!)
  const seen = await mainOf(s, session)
  assert.deepEqual(seen.subagents.map(({ session: id, state }) => [id, state]), [[subs[0]!.session, 'ended'], [subs[1]!.session, 'works']])
  assert.deepEqual([seen.ready, seen.goesOn, seen.until], [1, 'when_done', null])
  assert.deepEqual(Object.keys(seen).toSorted(), ['goesOn', 'ready', 'subagents', 'until', 'used', 'webEnded'])
  assert.deepEqual(seen.subagents.map(one => Object.keys(one)), [['session', 'state'], ['session', 'state']])
  assert.deepEqual(await (await read(s, subs[1]!.session)).json(), { subagent: { of: session, stoppedBy: null } })
})

test('a question to another chat is no sub-agent for the page: alone it shows only the talk, and beside a sub-agent only the turn that comes', async () => {
  const s = await bench()
  await s.poll(s.desk, { agents: FORKS })
  await oldChat(s, 'ses-prices00')
  const alone = await s.main({ sessionId: 'only-asks' })
  await s.report(alone, [])
  await leaves(question(s, alone, 'chat-prices00'))
  const first = await askRun(s)
  await s.done(alone, spent(100, 0))
  const waiting = await s.subagents.waits(s.me, s.me, 'only-asks')
  assert.deepEqual([waiting?.asked?.length, waiting?.goesOn], [1, 'when_done'])
  assert.deepEqual([Object.keys(await (await read(s, 'only-asks')).json() as object), await press(s, 'only-asks/stop-all')], [['talks'], 404])
  const { main, session, subs, specs } = await family(s, 1)
  for (const spec of [main, specs[0]!]) await s.report(spec, [])
  await leaves(question(s, main, 'chat-prices00', 'And in summer?'))
  const copy = await askRun(s, [first.id])
  await s.done(main, spent(100, 0))
  await s.done(specs[0]!, spent(20, 0))
  await s.drain()
  const open = await mainOf(s, session)
  assert.deepEqual(open.subagents, [{ session: subs[0]!.session, state: 'ended' }])
  assert.deepEqual([open.ready, open.goesOn], [1, 'when_done'])
  await s.done(copy, { text: 'It costs 900.', ...spent(5, 0) })
  assert.deepEqual((await mainOf(s, session)).used, { all: 140, cached: 0, notCounted: 0, others: 1 })
})

test('the tokens are those of one request: its turn, its sub-agents and the turn that goes on, and it says how many turns are not counted', async () => {
  const s = await bench()
  const { main, session, specs, wakes, write } = await family(s, 2)
  await s.done(main, spent(100, 1000))
  assert.deepEqual((await mainOf(s, session)).used, { all: 1110, cached: 1000, notCounted: 0 })
  await s.done(specs[0]!, spent(20, 0))
  await s.done(specs[1]!)
  await s.drain()
  assert.deepEqual((await mainOf(s, session)).used, { all: 1140, cached: 1000, notCounted: 1 })
  await s.done(await s.works((await wakes())[0]!.id))
  assert.deepEqual((await mainOf(s, session)).used, { all: 1140, cached: 1000, notCounted: 2 })
  await write()
  assert.deepEqual((await mainOf(s, session)).used, { all: 0, cached: 0, notCounted: 0 }, 'the next request begins anew')
})

test('it names the first turn without the web, only when a sub-agent brought text from someone else', async () => {
  const s = await bench()
  const { main, session, subs, specs, write } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!)
  await s.drain()
  assert.equal((await mainOf(s, session)).webEnded, null)
  await markOutside(s.platform.db, subs[0]!.run, true)
  s.platform.clock.advance(1)
  const next = await write()
  await markOutside(s.platform.db, next.id, true)
  assert.equal((await mainOf(s, session)).webEnded, next.id)
  await markOutside(s.platform.db, subs[0]!.run, false)
  assert.equal((await mainOf(s, session)).webEnded, null, 'the person gave the chat that text')
})

test('a person stops one sub-agent, then all of them, and reads who stopped each', async () => {
  const s = await bench()
  const { main, session, subs } = await family(s, 2)
  await s.done(main)
  const [one, two] = [subs[0]!.session, subs[1]!.session]
  assert.equal(await press(s, `${one}/stop`), 1)
  assert.deepEqual(await (await read(s, one)).json(), { subagent: { of: session, stoppedBy: 'person' } })
  assert.equal(await press(s, `${two}/stop-all`), 404, 'a sub-agent has none of its own')
  assert.equal(await press(s, `${session}/stop`), 404)
  assert.equal(await press(s, `${session}/stop-all`), 1)
  assert.deepEqual(await (await read(s, one)).json(), { subagent: { of: session, stoppedBy: 'person' } })
  assert.deepEqual(await (await read(s, two)).json(), { subagent: { of: session, stoppedBy: 'with_main' } })
})

test('a chat without sub-agents, another person and nobody read and stop nothing', async () => {
  const s = await bench()
  const { session, subs } = await family(s, 1)
  const alone = await s.run((await s.main()).id)
  const other = await testSignIn(s.app, s.platform)
  assert.equal((await read(s, alone.sessionId)).status, 404)
  for (const chat of [session, subs[0]!.session]) assert.equal((await read(s, chat, other.headers)).status, 404)
  assert.equal((await s.app.request(`/api/subagents/chats/${session}`)).status, 401)
  assert.deepEqual([await press(s, `${session}/stop-all`, other.headers), await press(s, `${subs[0]!.session}/stop`, other.headers)], [404, 404])
  assert.equal((await s.run(subs[0]!.run)).state, 'running')
})

test('in a shared workspace only the person who started them reads and stops them, and a chat they may no longer open is not here', async () => {
  const s = await bench()
  const { owner, member, put } = await shared(s)
  await put('Workspace')
  const { main, session, subs, specs } = await family(s, 2)
  await s.done(main)
  const [one, two] = [subs[0]!.session, subs[1]!.session]
  for (const chat of [session, one]) assert.deepEqual([(await read(s, chat, owner)).status, (await read(s, chat, member)).status], [200, 404])
  assert.deepEqual([await press(s, `${one}/stop`, member), await press(s, `${session}/stop-all`, member)], [404, 404])
  assert.equal((await s.run(subs[0]!.run)).state, 'running')
  assert.equal(await press(s, `${one}/stop`, owner), 1)
  await s.done(specs[1]!)
  await s.runs.start(s.me, { sessionId: two, requestId: 'read', message: 'Read it', startedBy: s.me, sources: ['THEIRS'] })
  assert.equal((await read(s, two, owner)).status, 200)
  await put('Restricted')
  assert.equal((await read(s, two, owner)).status, 404)
  assert.equal(await press(s, `${two}/stop`, owner), 404)
  assert.equal(await press(s, `${session}/stop-all`, owner), 1, 'only the second sub-agent still needs a stop')
})

test('the sub-agents of a chat that its person may no longer open are not stopped from there', async () => {
  const s = await bench()
  const { owner, put } = await shared(s)
  await put('Workspace')
  const { main, session } = await family(s, 1, { sources: ['THEIRS'] })
  await s.done(main)
  assert.equal((await read(s, session, owner)).status, 200)
  await put('Restricted')
  assert.deepEqual([(await read(s, session, owner)).status, await press(s, `${session}/stop-all`, owner)], [404, 404])
})

test('a sub-agent that lost contact is still waited for, and can be stopped', async () => {
  const s = await bench()
  const { main, session, subs, specs } = await family(s, 1)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'text', text: 'Still here.' }])
  for (let i = 0; i < 40 && (await s.run(specs[0]!.id)).state !== 'lost'; i++) {
    s.platform.clock.advance(5000)
    await s.runs.sweep()
  }
  const seen = await mainOf(s, session)
  assert.deepEqual([seen.subagents[0]?.state, seen.goesOn], ['lost', 'when_done'])
  assert.equal(await press(s, `${subs[0]!.session}/stop`), 1)
})

test('a turn that ended still counts when it has no computer any more', async () => {
  const s = await bench()
  const { main, session } = await family(s, 1)
  await s.done(main, spent(100, 1000))
  await forgetComputer(s.platform.db, main.id)
  assert.deepEqual((await mainOf(s, session)).used, { all: 1110, cached: 1000, notCounted: 0 })
})

test('with sub-agents off for the workspace the page reads nothing, and what still works can be stopped', async () => {
  const s = await bench()
  const { session, subs } = await family(s, 1)
  turn(s.platform, 'off')
  for (const chat of [session, subs[0]!.session]) assert.equal((await read(s, chat)).status, 404)
  assert.equal(await press(s, `${subs[0]!.session}/stop`), 1)
})

test('a wake-up that Legan took back is nowhere in the chat, so nobody reads that they stopped it', async () => {
  const s = await bench()
  const { main, session, specs, wakes } = await family(s, 2)
  const shown = async () => (await s.records.get(s.me, 'agentSessions', session))!.data as unknown as Pick<AgentSession, 'runs' | 'activities'>
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'No such file' }])
  await s.drain()
  const [first] = await wakes()
  assert.deepEqual((await shown()).runs.map(run => run.id), [main.id, first!.id])
  await markWaiting(s.platform.db, first!.id, 'chosen_offline', 'Desk is offline.')
  await s.done(specs[1]!)
  await s.drain()
  const [gone, second] = await wakes()
  assert.equal(gone!.reason, 'withdrawn')
  const now = await shown()
  assert.deepEqual(now.runs.map(run => run.id), [main.id, second!.id])
  assert.equal(now.activities.some(one => one.runId === gone!.id), false)
})

test('the token count covers the main chat and its sub-agents when another chat takes part', async () => {
  const s = await office()
  await oldChat(s, TO)
  const main = await asker(s)
  const sub = await s.started(main.id)
  const spec = await s.works((await turnsOf(s, sub.session)).at(-1)!.id)
  await s.done(spec, spent(10, 0))
  const told = send(s, main, 'message_chat', { messages: [{ chat: PRICES, message: 'How much?', kind: 'ask' }] }).told()
  await s.done(await askRun(s), { text: '700', ...spent(5000, 0) })
  await told
  assert.equal((await mainOf(s, main.sessionId)).used.others, 1)
  await give(s, main)
  await s.done(await working(s), { text: 'Offer', ...spent(90000, 0) })
  await s.done(main, spent(1, 0))
  assert.deepEqual((await mainOf(s, main.sessionId)).used, { all: 31, cached: 0, notCounted: 0, others: 2 })
})

test('tokens while the first turn still works', async () => {
  const s = await office()
  await oldChat(s, TO)
  const main = await asker(s)
  await s.started(main.id)
  const before = (await mainOf(s, main.sessionId)).used
  await give(s, main)
  const now = (await mainOf(s, main.sessionId)).used
  assert.deepEqual(now, before)
  assert.deepEqual(now, { all: 0, cached: 0, notCounted: 0 })
})

test('tokens of work that never ran', async () => {
  const s = await office()
  await oldChat(s, TO)
  const busy = await s.main({ sessionId: TO, message: 'Busy' })
  const main = await asker(s)
  const sub = await s.started(main.id)
  await s.done(await s.works((await turnsOf(s, sub.session)).at(-1)!.id), spent(10, 0))
  await give(s, main)
  await send(s, main, 'stop_subagent', { chat: PRICES }).told()
  await s.done(main, spent(1, 0))
  await s.done(busy)
  await calm(s)
  const { used } = await mainOf(s, main.sessionId)
  assert.deepEqual(used, { all: 31, cached: 0, notCounted: 0 })
})

test('tokens of a chat that works for another chat', async () => {
  const s = await office()
  await s.done(await s.main({ sessionId: TO, message: 'Earlier' }), spent(1, 0))
  await oldChat(s, 'ses-third000')
  const a = await asker(s)
  const own = await s.started(a.id)
  await s.done(await s.works(own.run), spent(2, 0))
  await give(s, a)
  const b = await working(s)
  const sub = await s.started(b.id)
  await s.done(await s.works((await turnsOf(s, sub.session)).at(-1)!.id), spent(10, 0))
  await give(s, b, 'Third, do it', 'chat-third000')
  await s.done(await working(s, 'Third, do it', 'ses-third000'), spent(90000, 0))
  const finished = await s.call(`/api/runner/runs/${b.id}/events`, s.desk.token, { leaseToken: b.leaseToken, events: [{ seq: 1, type: 'started', sessionId: b.resumeSessionId }, { seq: 2, type: 'done', text: 'Ready', ...spent(12, 0) }] })
  assert.equal(finished.status, 200)
  const { used } = await mainOf(s, TO)
  await s.done(a, spent(5, 0))
  const { used: first } = await mainOf(s, a.sessionId)
  assert.deepEqual(used, { all: 31, cached: 0, notCounted: 0, others: 1 })
  assert.deepEqual(first, { all: 27, cached: 0, notCounted: 0, others: 1 })
})

test('a stop in the sub-agent’s own chat leaves only the other two to stop with the main chat', async () => {
  const s = await bench()
  const { session, subs, specs } = await family(s, 3)
  await s.runs.stop(s.me, subs[0]!.run)
  await s.report(specs[0]!, [{ type: 'stopped' }])
  assert.equal(await press(s, `${session}/stop-all`), 2)
  for (const spec of specs.slice(1)) await s.report(spec, [{ type: 'stopped' }])
  await calm(s)
  const seen = await mainOf(s, session)
  assert.deepEqual(seen.subagents.filter(one => one.stoppedBy === 'with_main').map(one => one.session), subs.slice(1).map(one => one.session))
  assert.deepEqual(await (await read(s, subs[0]!.session)).json(), { subagent: { of: session, stoppedBy: null } })
})

test('a stop by the main agent stays its own when the person stops the whole chat before the computer replies', async () => {
  const s = await bench()
  const { main, session, subs, specs } = await family(s, 2)
  await s.report(main, [])
  assert.match((await send(s, main, 'stop_subagent', { chat: 'A1' }).told()).text, /is stopped/)
  assert.equal(await press(s, `${session}/stop-all`), 1)
  assert.equal(await press(s, `${session}/stop-all`), 0)
  for (const spec of specs) await s.report(spec, [{ type: 'stopped' }])
  await calm(s)
  assert.deepEqual((await mainOf(s, session)).subagents.map(one => one.stoppedBy), ['main_agent', 'with_main'])
  assert.deepEqual(await (await read(s, subs[0]!.session)).json(), { subagent: { of: session, stoppedBy: 'main_agent' } })
})

test('a finished main turn stays asleep after Stop all and the person’s next message gets the earlier result once', async () => {
  const s = await bench()
  const { main, session, subs, specs, wakes, write, turns } = await family(s, 2)
  await s.done(specs[0]!, { text: 'Nine sacks.' })
  await s.done(main)
  assert.equal(await press(s, `${session}/stop-all`), 1)
  await s.report(specs[1]!, [{ type: 'stopped' }])
  await calm(s)
  assert.deepEqual(await wakes(), [])
  assert.deepEqual(await (await read(s, subs[0]!.session)).json(), { subagent: { of: session, stoppedBy: null } })
  const next = await write()
  assert.equal((await turns()).at(-1)!.prompt.match(/Nine sacks\./g)?.length, 1)
  await s.done(await s.works(next.id))
  await calm(s)
  assert.deepEqual(await wakes(), [])
})

test('a second stop on a new turn counts only its own queued sub-agent', async () => {
  const s = await bench()
  const { session, main, specs, subs, write } = await family(s, 1)
  assert.equal(await press(s, `${session}/stop-all`), 1)
  await s.report(main, [{ type: 'stopped' }])
  await s.report(specs[0]!, [{ type: 'stopped' }])
  await calm(s)
  const next = await s.works((await write()).id)
  const queued = await s.started(next.id)
  assert.equal(await press(s, `${session}/stop-all`), 1)
  await calm(s)
  assert.equal((await s.run(queued.run)).state, 'stopped')
  assert.deepEqual((await mainOf(s, session)).subagents.filter(one => one.stoppedBy === 'with_main').map(one => one.session), [queued.session])
  assert.deepEqual(await (await read(s, subs[0]!.session)).json(), { subagent: { of: session, stoppedBy: 'with_main' } })
})

test('a lost sub-agent that can still be stopped counts once and the earlier stop keeps its author', async () => {
  const s = await bench()
  const { main, session, subs, specs } = await family(s, 2)
  await s.done(main)
  for (const spec of specs) await s.report(spec, [])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  for (const spec of specs) assert.equal((await s.run(spec.id)).state, 'lost')
  assert.equal(await press(s, `${subs[0]!.session}/stop`), 1)
  assert.equal(await press(s, `${session}/stop-all`), 1)
  assert.equal(await press(s, `${session}/stop-all`), 0)
  await calm(s)
  assert.deepEqual((await mainOf(s, session)).subagents.map(one => one.stoppedBy), ['person', 'with_main'])
  for (const spec of specs) assert.equal((await s.run(spec.id)).stopRequested, true)
})

test('a sub-agent that finishes between the first look and the stop keeps its result', async () => {
  const s = await bench()
  const { main, session, specs, subs, write, turns, wakes } = await family(s, 1)
  await s.done(main)
  const met = beforeQuery(s, CHATS_TO_STOP, () => s.done(specs[0]!, { text: 'Nine sacks.' }))
  assert.equal(await press(s, `${session}/stop-all`), 0)
  assert.equal(met(), 1)
  await calm(s)
  assert.deepEqual(await wakes(), [])
  assert.deepEqual(await (await read(s, subs[0]!.session)).json(), { subagent: { of: session, stoppedBy: null } })
  await write()
  assert.match((await turns()).at(-1)!.prompt, /Nine sacks\./)
})
