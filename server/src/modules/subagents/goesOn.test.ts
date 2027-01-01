import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import type { MainRun, SubRun } from './decide.ts'
import { decide } from './decide.ts'
import type { Progress } from './fromRuns.ts'
import { AFTER_A_RESTART, againId, goOnNow, LONGEST_AWAY_MS, type Family } from './goesOn.ts'
import { bench, signIn, sourceOf, type Bench } from './testing/bench.ts'
import { beside, clear, firstThen, holdsIt, lookerOf, settle, sideBySide, writesTurn } from './testing/sideBySide.ts'
import { toolsOf } from './testing/tools.ts'
import { family } from './testing/turns.ts'

const RESTARTED = { type: 'failed', error: 'Raw words', reason: 'runner_restarted' }
const HOUR = 3_600_000

async function one(s: Bench) {
  const f = await family(s, 1)
  const [sub, spec] = [f.subs[0]!, f.specs[0]!]
  const turns = () => turnsIn(s.platform.db, s.me, sub.session)
  const again = async () => (await turns()).filter(({ request }) => request === againId(spec.id as RunId))
  const ends = async (event: object = RESTARTED) => {
    await s.report(spec, [event])
    await s.drain()
  }
  const next = async () => s.works((await again())[0]!.id)
  const told = async () => (await f.wakes()).map(({ prompt }) => prompt.split('\n').filter(line => line.includes('A1 “Part 1”') && !line.startsWith('Not done yet')).join('\n'))
  return { ...f, sub, spec, again, ends, next, told, chat: turns }
}

for (const [how, end] of [['whose computer restarted', RESTARTED], ['that its computer stopped', { type: 'stopped' }]] as const) test(`a sub-agent ${how} goes on once in the same conversation, and the main chat hears the result only`, async () => {
  const s = await bench()
  const { main, session, sub, spec, again, ends, next, told } = await one(s)
  await s.done(main)
  await ends(end)
  assert.equal((await again()).length, 1)
  assert.deepEqual(await told(), [])
  assert.equal((await s.subagents.waits(s.me, s.me, session))?.subagents[0]?.state, 'works')
  const went = await next()
  assert.deepEqual([went.sessionId, went.folder, went.resumeSessionId], [spec.sessionId, spec.folder, `agent-${spec.id.replace('_', '-')}`])
  const view = await s.run(went.id)
  assert.deepEqual([view.message, view.writtenBy, view.machineId, view.choice?.source, view.model], [AFTER_A_RESTART, { by: 'legan', chat: session }, s.desk.machineId, (await s.run(spec.id)).choice?.source, (await s.run(spec.id)).model])
  assert.deepEqual([went.web, view.mode], [spec.web, (await s.run(spec.id)).mode])
  assert.match(went.prompt, /You work for another agent/)
  await s.done(went, { text: 'Forty.' })
  await s.drain()
  const [line, ...more] = await told()
  assert.deepEqual(more, [])
  assert.match(line!, /is done\. Its computer restarted once, and it went on by itself\./)
  assert.doesNotMatch(line!, /failed|stopped/)
  assert.deepEqual((await s.records.list(s.me, 'inbox')).filter(({ data }) => data?.['session'] === sub.session), [])
})

test('after a second restart it does not go on again, and the main chat hears that', async () => {
  const s = await bench()
  const { main, ends, next, told, chat } = await one(s)
  await s.done(main)
  await ends()
  await s.report(await next(), [RESTARTED])
  await s.drain()
  assert.equal((await chat()).length, 2)
  const [line, ...more] = await told()
  assert.deepEqual(more, [])
  assert.match(line!, /failed, because Legan restarted on its computer\..* and it went on by itself\./)
})

test('while the main chat still works, the sub-agent shows as working, a message waits for it, and a stop of the main chat ends it unsaid', async () => {
  const s = await bench()
  const { main, ends, told, again } = await one(s)
  await ends()
  const { says } = await toolsOf(s, main.id)
  assert.match(await says('message_chat', { messages: [{ chat: 'A1', message: 'Go on' }] }), /still works, so your message waits for it/)
  assert.match(await says('stop_subagent', { chat: 'A1' }), /didn’t read your message/)
  assert.equal((await again())[0]?.state, 'stopped')
  await s.done(main)
  await s.drain()
  assert.deepEqual(await told(), [])
})

test('a question of the turn that went on goes to the main chat', async () => {
  const s = await bench()
  const { main, ends, next, told } = await one(s)
  await s.done(main)
  await ends()
  await s.report(await next(), [{ type: 'question', text: 'Which of the two files?' }])
  await s.drain()
  assert.match((await told())[0]!, /asks something\. Answer with message_chat/)
})

type Case = Awaited<ReturnType<typeof one>>
const press = (s: Bench, path: string, body: object) => s.app.request(path, { method: 'POST', headers: s.person.headers, body: JSON.stringify(body) })
const NOT: Record<string, { before?: (s: Bench, f: Case) => Promise<unknown>; end?: object; hears?: false }> = {
  'the person wrote to the main chat again': { before: async (_, f) => f.write('Something else'), hears: false },
  'the main chat was stopped': { before: async (s, f) => s.runs.stop(s.me, f.main.id as RunId), hears: false },
  'the person deleted the main chat': { before: async (s, f) => s.write('agentSessions', f.session, null), hears: false },
  'the person deleted its chat': { before: async (s, f) => s.write('agentSessions', f.sub.session, null), hears: false },
  'sub-agents are turned off': { before: async s => s.settings(null), hears: false },
  'the person stopped it': { before: async (s, f) => s.subagents.stop(s.me, s.me, f.session, f.sub.session, 'person'), end: { type: 'stopped' } },
  'the main chat stopped it': { before: async (s, f) => s.subagents.stop(s.me, s.me, f.session, f.sub.session, 'main_agent'), end: { type: 'stopped' }, hears: false },
  'a message of the person waits for its chat': { before: async (s, f) => assert.ok((await (await press(s, '/api/runs', { sessionId: f.sub.session, requestId: 'mine', message: 'Use the blue one', waits: true })).json() as { waiting?: object }).waiting) },
  'it failed for another reason': { end: { type: 'failed', error: 'No network' } },
  'its computer was away for more than a day': { before: async s => s.platform.clock.advance(LONGEST_AWAY_MS + 1) },
  'its account was turned off': { before: async (s, f) => s.write('settings', 'computer', { ...(await s.records.get(s.me, 'settings', 'computer'))!.data, subagents: { on: true, not: [(await s.run(f.spec.id)).choice!.source!] } }) },
}

for (const [why, { before, end, hears = true }] of Object.entries(NOT)) test(`it does not go on by itself when ${why}${hears ? ', and the main chat hears the end' : ''}`, async () => {
  const s = await bench()
  const f = await one(s)
  if (why !== 'the main chat was stopped') await s.done(f.main)
  await before?.(s, f)
  await f.ends(end)
  await s.drain()
  assert.equal((await f.again()).length, 0)
  if (hears) assert.equal((await f.told()).length, 1)
})

for (const [window, model, goes] of [['five_hour', 'sonnet', false], ['seven_day_opus', 'opus', false], ['seven_day_opus', 'sonnet', true]] as const) test(`with the limit ${window} reached, a sub-agent on ${model} ${goes ? 'goes on by itself' : 'does not go on, and its end is kept for the main chat'}`, async () => {
  const s = await bench({ on: { agent: 'claude', source: sourceOf('claude'), model } })
  const { main, session, spec, again, told } = await one(s)
  await s.done(main)
  await s.drain()
  s.platform.clock.advance(1000)
  const other = await s.main({ pick: { source: sourceOf('claude'), model: 'opus', chosen: true } })
  await s.report(other, [{ type: 'failed', error: 'Limit', reason: 'plan_limit', limit: { window, resetsAt: new Date(s.platform.clock.now().getTime() + HOUR).toISOString() } }])
  s.platform.clock.advance(1000)
  await s.report(await s.works(spec.id), [RESTARTED])
  await s.drain()
  assert.equal((await again()).length, goes ? 1 : 0)
  const isHeard = (await told()).length === 1 || (await s.subagents.waits(s.me, s.me, session))?.ready === 1
  assert.equal(isHeard, !goes)
})

test('two servers that look at the same moment start one turn, and the main chat hears nothing yet', async () => {
  const s = await bench()
  const other = await beside(s)
  try {
    const { main, session, spec, again, told } = await one(s)
    await s.done(main)
    await s.drain()
    await s.report(spec, [RESTARTED])
    await Promise.all([lookerOf(s)(s.me, session), lookerOf(other)(s.me, session), s.drain(), other.platform.outbox.drain()])
    await s.drain()
    assert.equal((await again()).length, 1)
    assert.deepEqual(await told(), [])
  } finally {
    await other.platform.close()
  }
})

for (const when of ['before', 'after'] as const) test(`a look that breaks off right ${when} the start loses nothing: the next look goes on from there`, async () => {
  const s = await bench()
  const { main, session, spec, again, next, told } = await one(s)
  await s.done(main)
  await s.drain()
  await s.report(spec, [RESTARTED])
  let starts = 0
  const start: Bench['runs']['start'] = async (...asked) => {
    starts++
    if (when === 'after') await s.runs.start(...asked)
    throw new Error('The server went away.')
  }
  await assert.rejects(lookerOf({ ...s, runs: { ...s.runs, start } })(s.me, session), /went away/)
  assert.deepEqual([starts, (await again()).length], [1, when === 'after' ? 1 : 0])
  await s.drain()
  assert.equal((await again()).length, 1)
  assert.deepEqual(await told(), [])
  await s.done(await next())
  await s.drain()
  assert.equal((await told()).length, 1)
})

test('the person writes to its chat before the new turn begins: their message takes its place, and the main chat hears the end', async () => {
  const s = await bench()
  const { main, sub, ends, told, chat } = await one(s)
  await s.done(main)
  await ends()
  await s.runs.start(s.me, { sessionId: sub.session, requestId: 'mine', message: 'Use the blue one', startedBy: s.me })
  await s.drain()
  const mine = (await chat()).find(({ request }) => request === 'mine')!
  const spec: RunSpec = await s.works(mine.id)
  assert.equal(spec.resumeSessionId?.startsWith('agent-'), true)
  const [line, ...more] = await told()
  assert.deepEqual(more, [])
  assert.match(line!, /failed, because Legan restarted on its computer/)
})

test('a sub-agent that was lost first, and whose computer then restarted, goes on too', async () => {
  const s = await bench()
  const { main, ends, again } = await one(s)
  await s.done(main)
  await s.drain()
  s.platform.clock.advance(HOUR)
  await s.runs.sweep()
  await s.drain()
  s.platform.clock.advance(HOUR)
  await ends()
  assert.equal((await again()).length, 1)
})

for (const isTakenBack of [true, false]) test(`a document that the person ${isTakenBack ? 'takes back just before the new turn starts is not handed on: the sub-agent does not go on, and the main chat hears the end' : 'still allows is allowed in the new turn too'}`, async () => {
  const s = await bench()
  await s.write('documents', 'DOC', { title: 'Offer', blocks: [{ id: 'b1', type: 'paragraph', text: 'Own' }] })
  const allowed = { sessionId: 'talk', sources: ['DOC'], chosen: ['DOC'] }
  const first = await s.main(allowed)
  await s.report(first, [{ type: 'failed', error: 'No.' }])
  const main = await s.main(allowed)
  const sub = await s.started(main.id, { documents: ['DOC'] })
  const spec = await s.works(sub.run)
  await s.report(spec, [RESTARTED])
  const { ownWords } = s.runs.chats
  let times = 0
  s.runs.chats.ownWords = async (...asked) => {
    if (!times++ && isTakenBack) await s.platform.db.tx(tx => s.runs.stopTogether(tx, s.me, [first.id], () => true))
    return ownWords(...asked)
  }
  await s.drain()
  assert.ok(times > 0)
  const turns = await turnsIn(s.platform.db, s.me, sub.session)
  assert.deepEqual(turns.map(({ chosen }) => chosen), isTakenBack ? [['DOC']] : [['DOC'], ['DOC']])
  await s.done(await s.works(main.id))
  await s.drain()
  assert.equal((await turnsIn(s.platform.db, s.me, 'talk')).some(({ prompt }) => prompt.includes('failed, because Legan restarted')), isTakenBack)
})

for (const agent of ['claude', 'codex', 'grok'] as const) test(`a sub-agent of ${agent} resumes its saved conversation, and Legan stands as the writer in its chat`, async () => {
  const s = await bench({ accounts: [signIn(agent)], on: { agent, source: sourceOf(agent) } })
  const first = await s.main({ pick: { agent, chosen: true } })
  const sub = await s.started(first.id)
  const spec = await s.works(sub.run)
  assert.equal(spec.agent, agent)
  await s.report(spec, [RESTARTED])
  await s.drain()
  const turn = (await turnsIn(s.platform.db, s.me, sub.session)).at(-1)!
  const went = await s.works(turn.id)
  assert.deepEqual([went.agent, went.folder, went.resumeSessionId], [agent, spec.folder, `agent-${spec.id.replace('_', '-')}`])
  const chat = (await s.records.get(s.me, 'agentSessions', sub.session))?.data as { activities: { type: string; runId: string; by?: object }[] }
  assert.deepEqual(chat.activities.find(({ type, runId }) => type === 'prompt' && runId === went.id)?.by, { by: 'legan', chat: first.sessionId })
})

const WORKS = ['queued', 'running']
const restarted = async (s: Bench) => {
  const f = await one(s)
  await s.done(f.main)
  await s.drain()
  await s.report(f.spec, [RESTARTED])
  return f
}

test('a stop at the moment the new turn is written: no turn works afterwards', async t => {
  await sideBySide(t, ['stopped first', 'stopped after it was written'], async (s, other, want) => {
    const { session, sub, again, turns } = await restarted(s)
    const stop = () => s.subagents.stopAll(s.me, s.me, session)
    if (want === 'stopped first') await firstThen(s, holdsIt(s, session), stop, () => other.platform.outbox.drain())
    else await firstThen(other, await writesTurn(s, sub.session), () => other.platform.outbox.drain(), stop)
    await settle(s, other)
    const written = await again()
    assert.deepEqual([...written, ...await turns()].filter(({ state }) => WORKS.includes(state)), [])
    await clear(s, session)
    return written.length ? 'stopped after it was written' : 'stopped first'
  })
})

test('a message of the person to its chat at the moment the new turn is written: one turn works, it is the person’s, and the main chat hears the end once', async t => {
  await sideBySide(t, ['the person first', 'the new turn first'], async (s, other, want) => {
    const { session, sub, chat, wakes } = await restarted(s)
    const write = () => s.runs.start(s.me, { sessionId: sub.session, requestId: `mine-${sub.session}`, message: 'Use the blue one', startedBy: s.me })
    const look = () => other.platform.outbox.drain()
    const [by, [first, second]] = want === 'the person first' ? [s, [write, look]] as const : [other, [look, write]] as const
    await firstThen(by, await writesTurn(s, sub.session), first as () => Promise<unknown>, second as () => Promise<unknown>)
    await settle(s, other)
    const turns = await chat()
    assert.deepEqual(turns.filter(({ state }) => WORKS.includes(state)).map(({ request }) => request), [`mine-${sub.session}`])
    const heard = await wakes()
    assert.equal(heard.length, 1)
    assert.match(heard[0]!.prompt, /failed, because Legan restarted on its computer/)
    await clear(s, sub.session)
    await clear(s, session)
    return turns.length > 2 ? 'the new turn first' : 'the person first'
  })
})

test('a message of the person to the main chat at the moment the new turn is written: the main chat hears the end, or the sub-agent works, never both and never neither', async t => {
  await sideBySide(t, ['the person first', 'the new turn first'], async (s, other, want) => {
    const { session, sub, again, turns, write } = await restarted(s)
    const look = () => other.platform.outbox.drain()
    if (want === 'the person first') await firstThen(s, await writesTurn(s, session), () => write(), look)
    else await firstThen(other, await writesTurn(s, sub.session), look, () => write())
    await settle(s, other)
    const works = (await again()).some(({ state }) => WORKS.includes(state))
    assert.equal((await turns()).some(({ prompt }) => prompt.includes('failed, because Legan restarted')), !works)
    await clear(s, sub.session)
    await clear(s, session)
    return works ? 'the new turn first' : 'the person first'
  })
})

const NOW = new Date('2027-01-01T12:00:00Z')
type Parts = { main: MainRun; turns: Progress[]; sub: SubRun; run: Progress; start: NonNullable<ReturnType<Family['asked']['get']>> }
const parts = (): Parts => {
  const turn = (id: string, more: object) => ({ runId: id, sessionId: 'main', person: 'me', writtenBy: null, requestId: null, repeats: null, state: 'done', stopAsked: false, isMoved: false, goesOn: false, endedAt: NOW, heardAt: NOW, ...more }) as unknown as Progress
  return {
    main: { isOpen: true, state: 'done', goesOn: false, stopAsked: false, isWake: false, limitedWakes: [], withdrawnAt: null, waits: false, isAtLimit: false, until: null, endedAt: NOW, isReported: false, isWaitTold: false },
    turns: [turn('first', {}), turn('wake', { writtenBy: { by: 'legan' } })],
    run: turn('sub-run', { sessionId: 'sub-1', state: 'failed', reason: 'runner_restarted' }),
    sub: { run: 'sub-run' as RunId, session: 'sub-1', state: 'failed', isNewest: true, isAsked: true, each: false, cause: null, createdAt: NOW, lostAt: null, losses: 0, waitsSince: null, stoppedBy: null, question: null, askedPerson: false, endedAt: NOW, isReported: false, isHeld: false, told: [] },
    start: { session: 'sub-1', run: 'sub-run', title: '', number: 1, mainRun: 'first', startedBy: 'me', each: false, stoppedBy: null } as unknown as Parts['start'],
  }
}
const familyOf = ({ main, turns, sub, run, start }: Parts): Family => ({ main, turns, subs: [sub], at: new Map([[sub.run, run]]), asked: new Map([[sub.run, start]]) })
const ALLOWED: ((p: Parts) => void)[] = [
  p => { p.main.goesOn = true; p.main.state = 'running' },
  p => { p.main.state = 'waiting_input' },
  p => { Object.assign(p.main, { state: 'failed', isAtLimit: true }) },
  p => { Object.assign(p.run, { state: 'stopped', reason: null }); p.sub.state = 'stopped' },
  p => { p.sub.told = [{ what: 'lost', counts: 'yes' }] },
  p => { p.run.heardAt = new Date(NOW.getTime() - LONGEST_AWAY_MS) },
  p => { p.turns[0]!.state = 'waiting_input'; p.turns.push({ ...p.turns[0]!, runId: 'answer' as RunId, state: 'done' }); p.turns.splice(1, 1) },
]
const BLOCKS: ((p: Parts) => void)[] = [
  p => { p.main.isOpen = false },
  p => { p.main.stopAsked = true },
  p => { Object.assign(p.main, { state: 'failed', goesOn: false, isAtLimit: false }) },
  p => { p.turns.push({ ...p.turns[0]!, runId: 'newer' as RunId, writtenBy: null, repeats: null }, { ...p.turns[0]!, runId: 'next' as RunId }); p.turns.at(-2)!.state = 'done' },
  p => { p.turns.shift() },
  p => { p.sub.isNewest = false },
  p => { p.sub.stoppedBy = 'person' },
  p => { p.sub.told = [{ what: p.sub.state === 'stopped' ? 'stopped' : 'failed', counts: 'unread' }] },
  p => { p.run.stopAsked = true },
  p => { p.run.isMoved = true },
  p => { p.run.reason = 'plan_limit' },
  p => { p.run.requestId = againId('earlier' as RunId) },
  p => { p.run.person = 'other' as Progress['person'] },
  p => { p.run.heardAt = new Date(NOW.getTime() - LONGEST_AWAY_MS - 1) },
  p => { p.sub.session = 'ask-1' },
]

test('in 3,000 random cases it goes on when nothing speaks against it, and one reason against it is enough', () => {
  let seed = 7
  const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
  for (let i = 0; i < 3000; i++) {
    const p = parts()
    ALLOWED[random(ALLOWED.length)]!(p)
    assert.deepEqual(goOnNow(familyOf(p), NOW), ['sub-run'], `allowed in case ${i}`)
    const against = Array.from({ length: 1 + random(3) }, () => random(BLOCKS.length))
    for (const block of against) BLOCKS[block]!(p)
    assert.deepEqual(goOnNow(familyOf(p), NOW), [], `case ${i}, against it: ${against.join(', ')}`)
    const { ready, start } = decide(p.main, [{ ...p.sub, isNewest: false, wentOn: true }], NOW)
    assert.deepEqual([ready, start], [[], false])
  }
})

test('with three sub-agents at work no fourth goes on', () => {
  const p = parts()
  const its = familyOf(p)
  const others = ['b', 'c', 'd'].map(id => ({ ...p.sub, run: id as RunId, session: `sub-${id}`, state: 'running' as const }))
  const at = new Map([...its.at, ...others.map(other => [other.run, { ...p.run, state: 'running' as const, reason: null, goesOn: true }] as const)])
  assert.deepEqual(goOnNow({ ...its, subs: [p.sub, ...others], at }, NOW), [])
  assert.deepEqual(goOnNow({ ...its, subs: [p.sub, ...others.slice(1)], at }, NOW), ['sub-run'])
})
