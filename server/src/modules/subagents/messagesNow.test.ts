import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { AgentSession, WaitingAnswer } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { setPollHold } from '../machines/index.ts'
import { addTurns, forgetSource, insideOf, turnEndedByEarlierServer, whileTurnHeld, writeInside } from '../runs/testing/turns.ts'
import { answer, askedBefore, oldChat, question, refusal } from './testing/asks.ts'
import { PROGRAMS, signIn, turn } from './testing/bench.ts'
import { open, TAKING, type Now } from './testing/messagesNow.ts'
import { CHAT, type Said } from './testing/ownLine.ts'
import { beside } from './testing/sideBySide.ts'

async function begunBy(on: boolean, agents: object[]) {
  const s = await open({ on, agents })
  const spec = await s.main({ sessionId: CHAT, message: 'Go' })
  const plain = JSON.stringify({ ...spec, tools: { ...spec.tools, token: '' } }).replaceAll(spec.id, 'RUN').replaceAll(spec.leaseToken, 'LEASE').replaceAll(spec.folder, 'FOLDER')
  return { s, spec, plain }
}

test('with the switch off, work is handed out with the same command as to a runner that takes no messages, and a message waits', async () => {
  const [off, old, on] = [await begunBy(false, TAKING), await begunBy(true, PROGRAMS), await begunBy(true, TAKING)]
  assert.equal(off.plain, old.plain)
  assert.equal(on.plain, off.plain.replace(/\}$/, ',"opens":true}'))
  for (const { s, spec } of [off, old]) {
    await s.says(spec, { type: 'started' })
    const { state, notNow } = await s.writes('One')
    assert.deepEqual([state, notNow, await s.gets(spec), (await s.record(spec.id)).takesMessages], ['waiting', 'agent', [], undefined])
  }
})

test('a message reaches the turn that works, stands where it was read, and never starts again', async () => {
  const s = await open()
  const spec = await s.begin()
  assert.equal((await s.record(spec.id)).takesMessages, true)
  await s.waits('Later')
  const [id] = await s.handed(spec, 'In euros')
  assert.deepEqual((await s.line()).map(({ state, run }) => [state, run]), [['waiting', undefined], ['handed', spec.id]])
  await s.says(spec, { type: 'text', text: 'I look.' }, s.about(id!, 'taken'))
  await s.says(spec, s.about(id!, 'read'), { type: 'text', text: 'Now in euros.' })
  assert.deepEqual(await s.states(), ['waiting'])
  await s.says(spec, { type: 'done', text: 'Written.', messages: { read: [id], unread: [], unclear: [] } })
  assert.deepEqual(await s.shown(), ['prompt: Go', 'thought: I look.', 'prompt inside: In euros', 'thought: Now in euros.', 'response: Written.'])
  await s.drain()
  assert.deepEqual([await s.messages(), await s.rows()], [['Go', 'Later'], ['- started', 'In euros read']])
  assert.equal((await insideOf(s.platform.db))[1]!.sent, null)
})

test('the same request again answers with the message, not with its turn', async () => {
  const s = await open()
  const spec = await s.begin()
  const first = await s.writes('One', { requestId: 'same' })
  assert.deepEqual(await s.writes('One', { requestId: 'same' }), first)
  assert.deepEqual(await s.gets(spec), ['say One'])
  assert.equal((await s.presses(first.id)).state, 'handed')
})

test('a message is said again every two seconds until the runner answers, and not after that', async () => {
  const s = await open()
  const spec = await s.begin()
  const [id] = await s.handed(spec, 'One')
  for (let i = 0; i < 3; i++) assert.deepEqual([await s.gets(spec), await s.gets(spec)], [[], ['say One']])
  await s.says(spec, s.about(id!, 'taken'))
  s.platform.clock.advance(20_000)
  assert.deepEqual(await s.gets(spec), [])
  assert.deepEqual(await s.states(), ['handed'])
})

test('a runner that waits for work hears a message at once, also when its turn was being written to just then', async () => {
  const s = await open()
  const spec = await s.begin()
  setPollHold(s.platform, 20_000)
  const polled = s.gets(spec)
  await sleep(300)
  const from = Date.now()
  const { id } = await s.writes('One')
  assert.deepEqual(await polled, ['say One'])
  await s.says(spec, s.about(id, 'taken'))
  await s.writes('Two')
  const waits = await whileTurnHeld(s.platform.db, spec.id, async () => {
    const reply = s.gets(spec)
    await sleep(300)
    return { reply }
  })
  assert.deepEqual(await waits.reply, ['say Two'])
  assert.ok(Date.now() - from < 8_000)
})

test('a message read in a turn says when the person wrote it, and the time it stands at stays the time it was read', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  const wrote = (await s.line())[0]!.at
  s.platform.clock.advance(5 * 60_000)
  await s.says(spec, s.about(one!, 'read'))
  const times = async () => ((await s.records.get(s.me, 'agentSessions', CHAT))!.data as unknown as AgentSession).activities.filter(({ type }) => type === 'prompt').map(({ body, at, wroteAt }) => [body, wroteAt, wroteAt && Date.parse(at) - Date.parse(wroteAt) >= 5 * 60_000])
  const shown = [['Go', undefined, undefined], ['One', wrote, true]]
  assert.deepEqual(await times(), shown)
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [one], unread: [], unclear: [] } })
  assert.deepEqual(await times(), shown)
})

test('the chat shows a message as read at once, whatever was shown a moment before', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  await s.says(spec, { type: 'text', text: 'I look.' })
  await s.tell(spec, [s.about(one!, 'read')])
  assert.ok((await s.shown()).includes('prompt inside: One'))
})

test('messages of one turn are said in the order they were given, and only to the computer that works', async () => {
  const s = await open()
  const spec = await s.begin()
  for (const message of ['One', 'Two', 'Three']) await s.writes(message)
  const other = await s.pair('Laptop')
  assert.deepEqual((await s.polls([spec.id], undefined, other)).map(({ type }) => type), [])
  assert.deepEqual(await s.gets(spec), ['say One', 'say Two', 'say Three'])
})

const ENDS = { done: 'waiting', failed: 'waiting', question: 'waiting', stopped: 'paused' } as const
for (const [type, state] of Object.entries(ENDS)) test(`a message not read when the turn ends with ${type} is back at its old place in the line`, async () => {
  const s = await open()
  const spec = await s.begin()
  const [id] = await s.handed(spec, 'First')
  await s.waits('Second')
  if (type === 'stopped') await s.runs.stop(s.me, spec.id as RunId)
  await s.says(spec, { type, text: 'So', error: 'Broke', messages: { read: [], unread: [id], unclear: [] } })
  assert.deepEqual(await s.states(), [state, state])
  assert.equal((await s.line())[0]!.id, id)
  await s.drain()
  assert.deepEqual(await s.messages(), type === 'done' ? ['Go', 'First'] : ['Go'])
})

for (const isTold of [true, false]) for (const type of ['done', 'stopped'] as const) test(`Stop in the very moment of the handing over holds a message that ${isTold ? 'was not read' : 'the runner never got'}, when the turn ends with ${type}`, async () => {
  const s = await open()
  const spec = await s.begin()
  const { id } = await s.writes('One')
  if (isTold) {
    const at = s.platform.clock.now()
    await s.gets(spec)
    s.platform.clock.set(at)
  }
  await s.runs.stop(s.me, spec.id as RunId)
  await s.says(spec, { type, text: 'So', messages: { read: [], unread: isTold ? [id] : [], unclear: [] } })
  await s.drain()
  assert.deepEqual([await s.messages(), (await s.line()).map(({ state, reason }) => [state, reason])], [['Go'], [['paused', 'stopped']]])
})

test('a Stop in the moment of the handing over does not set the version of a message back', async () => {
  const s = await open()
  const spec = await s.begin()
  const revision = async () => BigInt((await s.line())[0]!.revision!)
  await s.writes('One')
  const before = await revision()
  await s.runs.stop(s.me, spec.id as RunId)
  await s.says(spec, s.about('wait_other', 'read'))
  const { revision: now } = await s.read((await s.line())[0]!.id)
  assert.ok(BigInt(now!) >= before, `${now} ${before}`)
})

test('a message the runner never got is back in the line when the turn ends, with a list or without one', async () => {
  for (const messages of [undefined, { read: [], unread: [], unclear: [] }]) {
    const s = await open()
    const spec = await s.begin()
    await s.handed(spec, 'One')
    await s.says(spec, { type: 'done', text: 'So', ...(messages && { messages }) })
    await s.drain()
    assert.deepEqual(await s.messages(), ['Go', 'One'])
  }
})

test('the list of the end decides over what was said before: read can become not read or not known', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one, two, three] = await s.handed(spec, 'One', 'Two', 'Three')
  await s.says(spec, s.about(one!, 'read'), s.about(two!, 'read'), s.about(three!, 'taken'))
  await s.says(spec, { type: 'failed', error: 'Broke', messages: { read: [three], unread: [one], unclear: [two] } })
  assert.deepEqual(await s.rows(), ['One own_waiting', 'Two unclear', 'Three read'])
  assert.deepEqual((await s.line()).map(({ state, run }) => [state, run]), [['waiting', undefined], ['unclear', spec.id]])
})

test('a message that came too late waits and says why, and one after a restart of the runner is not known', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One', 'Two')
  await s.says(spec, s.about(one!, 'late'))
  assert.deepEqual((await s.line()).map(({ state, notNow }) => [state, notNow]), [['waiting', 'stopping'], ['handed', undefined]])
  await s.says(spec, { type: 'failed', reason: 'runner_restarted', error: 'Restarted' })
  assert.deepEqual(await s.rows(), ['One own_waiting', 'Two unclear'])
})

test('a message that was read stays read when the end says nothing about it', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  await s.says(spec, s.about(one!, 'read'))
  await s.says(spec, { type: 'done', text: 'So' })
  await s.drain()
  assert.deepEqual([await s.messages(), await s.rows()], [['Go'], ['One read']])
})

test('messages of a lost turn are not known once an earlier server started another turn beside it', async () => {
  const s = await open()
  const spec = await s.begin()
  await s.handed(spec, 'One')
  await s.loses()
  await addTurns(s.platform.db, CHAT, [['Go on', 'So']])
  await s.tidy()
  assert.deepEqual(await s.states(), ['unclear'])
})

test('a message nobody knows about never starts by itself and holds no other, and the person sends it again or removes it', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one, two] = await s.handed(spec, 'One', 'Two')
  await s.waits('Later')
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [], unread: [], unclear: [one, two] } })
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Later'], ['unclear', 'unclear']])
  assert.equal((await s.press('remove', two!)).text, 'Two')
  assert.equal((await s.press('send', one!)).state, 'waiting')
  await s.ends()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Later', 'One'], []])
})

test('a handed message stays with the agent when the run says so, even if a later poll changes', async () => {
  const s = await open({ agents: TAKING.map(agent => ({ ...agent, messagesStay: true })) })
  const spec = await s.begin()
  const first = await s.writes('One')
  const refused = { code: 'already_given', message: 'Legan’s agent already has this message, so it can’t be taken back.' }
  assert.deepEqual((await s.press('remove', first.id)).error, refused)
  assert.deepEqual((await s.send('Changed', { insteadOf: [first.requestId] })).error, refused)
  await s.poll(s.desk, { agents: TAKING, running: [spec.id] })
  assert.equal((await s.record(spec.id)).messagesStay, true)
  await s.says(spec, s.about(first.id, 'taken'))
  assert.deepEqual((await s.press('remove', first.id)).error, refused)
  assert.deepEqual(await s.gets(spec), [])
  assert.deepEqual(await s.states(), ['handed'])
  assert.equal((await s.press('remove', (await s.waits('Later')).id)).state, 'removed')
  await s.says(spec, s.about(first.id, 'late'))
  assert.equal((await s.press('remove', first.id)).state, 'removed')
})

test('Remove takes a message back at once while no computer has it', async () => {
  const s = await open()
  const spec = await s.begin()
  const { id } = await s.writes('One')
  const back = await s.press('remove', id)
  assert.deepEqual([back.state, back.text, await s.gets(spec), await s.states()], ['removed', 'One', [], []])
})

test('Remove asks the runner when it has the message, and the text comes back only when the agent did not read it', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one, two, three, four] = await s.handed(spec, 'One', 'Two', 'Three', 'Four')
  await s.says(spec, ...[one, two, three].map(id => s.about(id!, 'taken')))
  for (const id of [one, two, three, four]) {
    const asked = await s.press('remove', id!)
    assert.deepEqual([asked.state, asked.leaving, asked.text], ['handed', true, ''])
    assert.deepEqual(await s.press('remove', id!), asked)
  }
  assert.deepEqual((await s.line()).map(({ leaving }) => leaving), [true, true, true, true])
  assert.deepEqual(await s.gets(spec), ['unsay', 'unsay', 'unsay', 'say Four', 'unsay'])
  await s.says(spec, s.about(one!, 'back'), s.about(two!, 'read'))
  const [back, read] = [await s.press('remove', one!), await s.press('remove', two!)]
  assert.deepEqual([back.state, back.text, read.state, read.text], ['removed', 'One', 'read', ''])
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [two], unread: [three], unclear: [] } })
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go'], []])
  assert.equal((await s.press('remove', three!)).text, 'Three')
  s.platform.clock.advance(25 * 60 * 60_000)
  await s.tidy()
  assert.deepEqual(await s.rows(), ['- stopped', 'Two read', '- stopped', '- stopped'])
})

const NOBODY_KNOWS: Record<string, (s: Now, spec: RunSpec, id: string) => Promise<unknown>> = {
  'the end says so': (s, spec, id) => s.says(spec, { type: 'done', text: 'So', messages: { read: [], unread: [], unclear: [id] } }),
  'the runner restarted': (s, spec) => s.says(spec, { type: 'failed', reason: 'runner_restarted', error: 'Restarted' }),
  'the computer was removed': async s => assert.ok((await s.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).ok),
  'an earlier server ended the turn': async (s, spec) => {
    await turnEndedByEarlierServer(s.platform.db, spec.id, s.platform.clock.now())
    await s.tidy()
  },
  'a turn began beside the lost one': async s => {
    await s.loses()
    assert.ok((await s.send('Go on')).run)
  },
}

for (const [name, ends] of Object.entries(NOBODY_KNOWS)) test(`a message the person takes back keeps saying so when nobody can tell, never starts, and Remove ends it: ${name}`, async () => {
  const s = await open()
  const spec = await s.begin()
  const [id] = await s.handed(spec, 'Secret')
  assert.equal((await s.press('remove', id!)).leaving, true)
  await ends(s, spec, id!)
  await s.drain()
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await s.line()).map(({ state, leaving }) => [state, leaving]), [['unclear', true]])
    await s.tidy()
    await s.drain()
  }
  assert.ok(!(await s.messages()).includes('Secret'))
  const back = await s.press('remove', id!)
  assert.deepEqual([back.state, back.leaving, back.text, await s.states()], ['removed', undefined, 'Secret', []])
  assert.equal((await s.press('send', id!)).state, 'removed')
})

test('a message taken back from a lost turn ends as removed when a late list says it was not read, and as read when it was', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one, two] = await s.handed(spec, 'One', 'Two')
  for (const id of [one, two]) await s.press('remove', id!)
  await s.loses()
  assert.ok((await s.send('Go on')).run)
  assert.deepEqual(await s.states(), ['unclear', 'unclear'])
  await s.says(spec, { type: 'done', text: 'Late.', messages: { read: [two], unread: [one], unclear: [] } })
  await s.ends()
  assert.deepEqual([await s.rows(), await s.states(), await s.messages()], [['One stopped', 'Two read'], [], ['Go', 'Go on']])
})

test('a message taken back before or after the news that it was read never starts when the end says it was not', async () => {
  for (const unread of [true, false]) {
    const s = await open()
    const spec = await s.begin()
    const [one, two] = await s.handed(spec, 'One', 'Two')
    assert.equal((await s.press('remove', one!)).state, 'handed')
    await s.says(spec, s.about(one!, 'read'), s.about(two!, 'read'))
    assert.deepEqual([(await s.press('remove', one!)).state, (await s.press('remove', two!)).state], ['read', 'read'])
    await s.says(spec, { type: 'done', text: 'So', messages: { read: [], unread: unread ? [one, two] : [], unclear: unread ? [] : [one, two] } })
    await s.drain()
    assert.deepEqual([await s.messages(), (await s.line()).map(({ state, leaving }) => [state, leaving])], [['Go'], unread ? [] : [['unclear', true], ['unclear', true]]])
  }
})

test('Send on a message that was taken back starts it, and the wish to take it back is gone', async () => {
  const s = await open()
  const spec = await s.begin()
  const [id] = await s.handed(spec, 'One')
  await s.press('remove', id!)
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [], unread: [], unclear: [id] } })
  await s.drain()
  await s.working('Go on')
  assert.equal((await s.press('send', id!)).state, 'waiting')
  assert.deepEqual((await insideOf(s.platform.db)).map(({ state, leaves }) => [state, leaves]), [['own_waiting', false]])
  await s.ends()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Go on', 'One'], []])
})

test('a lost turn keeps its messages, and its list decides when the runner comes back', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One', 'Two')
  await s.loses()
  await s.tidy()
  assert.deepEqual([(await s.record(spec.id)).state, await s.states()], ['lost', ['handed', 'handed']])
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [one], unread: [], unclear: [] } })
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Two'], []])
})

test('on two servers: a turn beside a lost one never gets what the first computer may have, and a late list still says what was read', async t => {
  const s = await open()
  const other = await beside(s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  const spec = await s.begin()
  const [one, two] = await s.handed(spec, 'One', 'Two')
  const three = (await s.writes('Three')).id
  await s.loses()
  const { run } = await s.send('Go on', {}, other)
  assert.ok(run)
  assert.deepEqual(await s.rows(), ['One unclear', 'Two unclear', 'Three own_waiting'])
  const next = await s.works(run.id)
  await s.tell(next, [{ type: 'started', opens: true }], other)
  assert.deepEqual(await s.gets(next, other), [])
  s.platform.clock.advance(1000)
  assert.equal((await s.tell(spec, [{ type: 'done', text: 'Late.', messages: { read: [one], unread: [two], unclear: [] } }], other)).status, 200)
  assert.deepEqual(await s.rows(), ['One read', 'Two own_waiting', 'Three own_waiting'])
  assert.deepEqual((await s.line()).map(({ id, state }) => [id, state]), [[two, 'paused'], [three, 'waiting']])
  assert.equal((await s.line())[0]?.reason, 'late_report')
  await s.tell(next, [{ type: 'done', text: 'So' }], other)
  await Promise.all([s.drain(), other.platform.outbox.drain()])
  assert.deepEqual(await s.messages(), ['Go', 'Go on', 'Three'])
})

test('what the person sent again stays theirs when a late list comes for the first copy', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  await s.loses()
  await s.send('Go on')
  await s.press('send', one!)
  s.platform.clock.advance(1000)
  assert.equal((await s.tell(spec, [s.about(one!, 'read'), { type: 'done', text: 'Late.', messages: { read: [one], unread: [], unclear: [] } }])).status, 200)
  assert.deepEqual(await s.rows(), ['One own_waiting'])
})

test('a late report without an end says that a message was read', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  await s.loses()
  await s.send('Go on')
  assert.deepEqual(await s.states(), ['unclear'])
  assert.equal((await s.tell(spec, [s.about(one!, 'read')])).status, 200)
  assert.deepEqual([await s.states(), await s.rows()], [[], ['One read']])
})

test('messages of a turn an earlier server ended are not known when a computer had them, and else wait', async () => {
  const s = await open()
  const spec = await s.begin()
  await s.handed(spec, 'One')
  await s.writes('Two')
  await turnEndedByEarlierServer(s.platform.db, spec.id, s.platform.clock.now())
  await s.tidy()
  assert.deepEqual(await s.states(), ['unclear', 'waiting'])
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go', 'Two'])
})

for (const isLost of [false, true]) test(`a removed computer sends no list, so its messages are not known, also when the turn was lost before: ${isLost}`, async () => {
  const s = await open()
  const spec = await s.begin()
  await s.handed(spec, 'One')
  if (isLost) await s.loses()
  assert.ok((await s.app.request(`/api/machines/${s.desk.machineId}`, { method: 'DELETE', headers: s.person.headers })).ok)
  await s.drain()
  assert.deepEqual(await s.states(), ['unclear'])
})

test('the switch goes off while messages are out: nothing new goes in, what no computer has goes back, and the rest ends through the list', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one, two, three] = await s.handed(spec, 'One', 'Two', 'Three')
  await s.says(spec, s.about(one!, 'taken'), s.about(two!, 'taken'), s.about(three!, 'taken'))
  await s.writes('Not told')
  s.platform.config.messagesNow = false
  assert.deepEqual(await s.gets(spec), [])
  await s.tidy()
  assert.deepEqual(await s.states(), ['handed', 'handed', 'handed', 'waiting'])
  const { state, notNow } = await s.writes('New')
  assert.deepEqual([state, notNow], ['waiting', 'agent'])
  await s.press('remove', three!)
  assert.deepEqual(await s.gets(spec), ['unsay'])
  await s.says(spec, s.about(one!, 'read'))
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [one], unread: [two, three], unclear: [] } })
  await s.drain()
  assert.deepEqual([await s.messages(), await s.states()], [['Go', 'Two'], ['waiting', 'waiting']])
  assert.equal('opens' in await s.newest(), false)
})

test('work a computer never confirmed is given out again with its messages, and back in the line when it waits for a computer', async () => {
  const s = await open()
  const spec = await s.main({ sessionId: CHAT, message: 'Go' })
  await s.handed(spec, 'One')
  s.platform.clock.advance(10_000)
  const again = (await s.polls([])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.deepEqual(again.map(({ id, opens }) => [id, opens]), [[spec.id, true]])
  assert.deepEqual(await s.gets(spec), ['say One'])
  await s.loses()
  assert.deepEqual([(await s.record(spec.id)).state, await s.states()], ['queued', ['waiting']])
})

test('work given out again to a runner that takes no messages leaves them in the line', async () => {
  const s = await open()
  const spec = await s.main({ sessionId: CHAT, message: 'Go' })
  await s.handed(spec, 'One')
  s.platform.clock.advance(10_000)
  s.platform.config.messagesNow = false
  const [again] = (await s.polls([])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.deepEqual([again?.id, again?.opens, await s.states()], [spec.id, undefined, ['waiting']])
})

test('an agent that begins without an open input gets no messages', async () => {
  const s = await open()
  const spec = await s.main({ sessionId: CHAT, message: 'Go' })
  await s.handed(spec, 'One')
  await s.says(spec, { type: 'started' })
  assert.deepEqual([await s.states(), (await s.record(spec.id)).takesMessages], [['waiting'], undefined])
  assert.equal((await s.writes('Two')).notNow, 'agent')
})

test('a message that brings more than its words waits, and says what', async () => {
  const s = await open()
  const { fileId } = await s.file('plan.txt')
  await s.write('documents', 'doc-1', { title: 'Plan', content: 'Words' })
  const spec = await s.begin()
  const bring = {
    file: { files: [{ fileId }] },
    quote: { quote: [{ run: spec.id }] },
    document: { documentId: 'doc-1' },
    other_ai: { pick: { agent: 'codex', chosen: true } },
  }
  for (const [why, more] of Object.entries(bring)) assert.deepEqual((({ state, notNow }) => [state, notNow])(await s.writes(why, more)), ['waiting', why])
  for (const more of [{ addedByHand: ['doc-1'], sources: ['doc-1'] }, { tool: { id: 'deck' } }]) assert.equal((await s.writes('More', more)).notNow, 'document')
  for (const more of [{ model: 'other' }, { pick: { agent: 'claude', model: 'other' } }]) assert.equal((await s.writes('More', more)).notNow, 'other_ai')
  for (const text of ['> **From “Plan”**\n> Words\n\nWhat is this?', '> **From “Plan”**\n> Words']) for (const same of [text, text.replaceAll('\n', '\r\n')]) assert.equal((await s.writes(same)).notNow, 'quote')
  assert.deepEqual(await s.gets(spec), [])
  assert.equal((await s.writes('Same', { pick: { agent: 'claude', chosen: true } })).state, 'handed')
})

test('a message to a turn that stops waits, and one that waits goes in when the person presses Send now', async () => {
  const s = await open()
  const spec = await s.begin()
  const { id } = await s.waits('One')
  assert.equal((await s.presses(id)).state, 'handed')
  assert.deepEqual(await s.gets(spec), ['say One'])
  const two = (await s.waits('Two')).id
  await s.runs.stop(s.me, spec.id as RunId)
  const { state, notNow } = await s.presses(two)
  assert.deepEqual([state, notNow], ['paused', undefined])
  assert.equal((await s.record(spec.id)).takesMessages, undefined)
})

test('ten messages at most are not yet read in a turn, and those in the turn count among the twenty of the chat', async () => {
  const s = await open()
  const spec = await s.begin()
  const ids = await s.handed(spec, ...Array.from({ length: 10 }, (_, i) => `M${i}`))
  const eleventh = await s.writes('Eleven')
  assert.deepEqual([eleventh.state, eleventh.notNow], ['waiting', 'full'])
  await s.says(spec, s.about(ids[0]!, 'read'))
  const pressed = await s.presses(eleventh.id)
  assert.deepEqual([pressed.state, pressed.notNow], ['handed', undefined])
  for (let i = 0; i < 10; i++) await s.waits(`W${i}`)
  assert.equal((await s.send('One more')).error?.code, 'line_full')
})

test('a message the agent has cannot be changed, and one that is not known can', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One', 'Two')
  const keys = (await s.line()).map(({ requestId }) => requestId)
  assert.equal((await s.send('Changed', { insteadOf: [keys[0]] })).error?.code, 'already_given')
  await s.says(spec, s.about(one!, 'read'))
  assert.equal((await s.send('Changed', { insteadOf: [keys[0]] })).error?.code, 'already_given')
  await s.says(spec, { type: 'failed', reason: 'runner_restarted', error: 'Restarted' })
  assert.ok((await s.send('Changed', { insteadOf: [keys[1]] })).run)
  assert.deepEqual(await s.rows(), ['One read', '- stopped'])
})

test('a message the agent has read is not replaced by the answer to its question', async () => {
  const s = await open()
  const spec = await s.begin()
  const [one] = await s.handed(spec, 'One')
  const [item] = await s.line()
  await s.says(spec, s.about(one!, 'read'))
  await s.says(spec, { type: 'question', text: 'Which one?' })
  const before = await s.messages()
  const said = await s.request<{ error?: { code: string } }>(`/api/runs/${spec.id}/answer`, { text: 'Changed', requestId: 'changed', insteadOf: [item!.requestId] })
  assert.deepEqual([said.status, said.error?.code, await s.messages()], [409, 'already_given', before])
})

test('a message from an agent is never given into work that goes on', async () => {
  const s = await open()
  const spec = await s.begin()
  const id = await writeInside(s.platform.db, spec.id, 'From an agent', { state: 'waiting', from: 'main-1' })
  const { status } = await s.presses(id)
  assert.deepEqual([status, await s.gets(spec), await s.rows()], [404, [], ['From an agent waiting']])
})

test('two servers give a message to the runner once, also when both answer it at the same time', async t => {
  const s = await open()
  const other = await beside(s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  const spec = await s.begin()
  for (let i = 0; i < 5; i++) {
    const { id } = await s.writes(`M${i}`)
    const said = (await Promise.all([s.gets(spec), s.gets(spec, other)])).flat()
    assert.deepEqual(said, [`say M${i}`])
    await s.says(spec, s.about(id, 'read'))
  }
})

test('on two servers, a message written as the turn ends starts once or is read once', async t => {
  const s = await open()
  const other = await beside(s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  for (let i = 0; i < 6; i++) {
    const spec = i ? await s.newest() : await s.begin()
    if (i) await s.says(spec, { type: 'started', opens: true })
    s.platform.clock.advance(1000)
    await Promise.all([s.send(`M${i}`, { now: true }, i % 2 ? s : other), s.tell(spec, [{ type: 'done', text: 'So' }], i % 2 ? other : s)])
    for (let j = 0; j < 3; j++) await Promise.all([s.drain(), other.platform.outbox.drain()])
    assert.equal((await s.messages()).filter(message => message === `M${i}`).length, 1)
  }
  assert.deepEqual(await s.states(), [])
})

test('a message that cost nothing when it was sent does not go into work that costs money now', async () => {
  const s = await open()
  const spec = await s.begin()
  const { id } = await s.waits('One')
  await s.poll(s.desk, { accounts: [signIn('claude', { address: { host: 'ai.example.net', custom: false } })], running: [spec.id] })
  const { state, notNow } = await s.presses(id)
  assert.deepEqual([state, notNow], ['waiting', 'costs'])
})

const COSTS = signIn('claude', { address: { host: 'ai.example.net', custom: false } })

test('the AI costs money from the moment between the handing over and the giving out: what cost nothing waits and says why, and what the person sends at that price goes in', async () => {
  const s = await open()
  const spec = await s.begin()
  assert.equal((await s.writes('One')).state, 'handed')
  s.signsIn(COSTS)
  await s.polls([])
  assert.equal((await s.writes('Two')).state, 'handed')
  assert.deepEqual([await s.gets(spec), (await s.record(spec.id)).state], [['say Two'], 'running'])
  assert.deepEqual((await s.line()).map(({ state, notNow }) => [state, notNow]), [['waiting', 'costs'], ['handed', undefined]])
})

for (const isFree of [true, false]) test(`a message that waits because the AI costs money ${isFree ? 'starts by itself when the AI costs nothing at the end of the work' : 'is not started while the AI still costs money, and starts once when the person sends it'}`, async () => {
  const s = await open()
  const spec = await s.begin()
  const { id } = await s.writes('One')
  s.signsIn(COSTS)
  assert.deepEqual(await s.gets(spec), [])
  if (isFree) s.signsIn(signIn('claude'))
  await s.polls([spec.id])
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [], unread: [], unclear: [] } })
  await s.drain()
  if (!isFree) {
    const { state, reason, revision } = (await s.line())[0]!
    assert.deepEqual([await s.messages(), state, reason], [['Go'], 'refused', 'costs_now'])
    await s.request(`/api/runs/waiting/${id}/send`, { state, reason, revision })
    await s.drain()
  }
  assert.deepEqual([await s.messages(), await s.line()], [['Go', 'One'], []])
})

test('an edited message goes into the work at the new price, and the old one never starts', async () => {
  const s = await open()
  const spec = await s.begin()
  const { id, requestId } = await s.writes('One')
  s.signsIn(COSTS)
  assert.deepEqual(await s.gets(spec), [])
  await s.press('remove', id)
  const two = await s.writes('Two', { insteadOf: [requestId] })
  assert.deepEqual([two.state, await s.gets(spec)], ['handed', ['say Two']])
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [two.id], unread: [], unclear: [] } })
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go'])
})

test('when the price of the work is not known, a message that was sent at no cost goes in', async () => {
  const s = await open()
  const spec = await s.begin()
  assert.equal((await s.writes('One')).state, 'handed')
  await forgetSource(s.platform.db, spec.id)
  assert.deepEqual(await s.gets(spec), ['say One'])
})

test('a message that the computer has not answered is not said again once the AI costs money', async () => {
  const s = await open()
  const spec = await s.begin()
  await s.handed(spec, 'One')
  s.signsIn(COSTS)
  s.platform.clock.advance(10_000)
  assert.deepEqual([await s.gets(spec), await s.rows()], [[], ['One handed']])
})

test('a message inside a turn gives its agent no new twenty messages', async () => {
  const s = await open({ agents: TAKING.map(program => ({ ...program, forks: true })) })
  await oldChat(s, 'ses-prices00')
  const spec = await s.begin()
  await answer(s, spec, 'chat-prices00', 'First', 'Yes.')
  await askedBefore(s, 19)
  const [id] = await s.handed(spec, 'Ask more of them')
  await s.says(spec, s.about(id!, 'read'))
  assert.match(await refusal(question(s, spec, 'chat-prices00', 'One more')), /already sent 20 messages/)
})

const PRICES = 'chat-prices00'
const isNamed = async (s: Now) => (await s.platform.db.tx(tx => s.runs.chats.ownWords(tx, s.me, s.me, { chat: CHAT, having: PRICES }))).length > 0

test('a chat named in a message counts from the hand-over, and no more once the person takes the message back, also when the turn ends meanwhile', async () => {
  for (const ending of ['back', 'end', 'read'] as const) {
    const s = await open()
    const spec = await s.begin()
    assert.equal(await isNamed(s), false)
    const { id } = await s.writes(`Look at @${PRICES}`)
    assert.equal((await s.gets(spec)).length, 1)
    assert.equal(await isNamed(s), true)
    await s.press('remove', id)
    assert.equal(await isNamed(s), false)
    if (ending === 'back') await s.says(spec, s.about(id, 'back'))
    else await s.says(spec, { type: 'done', text: 'So', messages: { read: ending === 'read' ? [id] : [], unread: ending === 'end' ? [id] : [], unclear: [] } })
    assert.equal(await isNamed(s), ending === 'read')
  }
})

test('a message that names a chat brings its newest part, as a message that begins a turn does', async () => {
  const s = await open()
  await oldChat(s, 'ses-prices00')
  const text = `Look at @${PRICES}`
  const opening = await s.begin(text)
  const note = opening.prompt.slice(opening.prompt.indexOf('This message names another chat'))
  assert.match(note, /It costs 700/)
  await s.says(opening, { type: 'done', text: 'So' })
  const spec = await s.begin()
  assert.ok(!spec.prompt.includes('It costs 700'))
  const taken = async ({ id }: { id: string }) => s.says(spec, s.about(id, 'taken'))
  const quoting = await s.writes(`> @${PRICES} is in a line they quote`)
  assert.deepEqual(await s.gets(spec), [`say > @${PRICES} is in a line they quote`])
  await taken(quoting)
  const naming = await s.writes(text)
  const [said] = await s.gets(spec)
  const inside = said!.slice(said!.indexOf('This message names another chat'))
  assert.deepEqual([said!.startsWith(`say ${text}\n\n`), inside], [true, note])
  assert.ok((await s.rows()).includes(`${text} handed`))
  await taken(naming)
  const other = await s.writes('And @chat-other')
  const [alone] = await s.gets(spec)
  assert.deepEqual([alone!.endsWith('\n\nchat-other: the person has no chat with this name.'), alone!.includes('It costs 700')], [true, false])
  await taken(other)
  turn(s.platform, 'off')
  await s.writes(text)
  assert.deepEqual(await s.gets(spec), [`say ${text}`])
})

test('another person never gets a message into a turn of someone else', async () => {
  const s = await open()
  const spec = await s.begin()
  const { id } = await s.waits('One')
  assert.equal((await s.app.request('/api/auth/workspace', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const members = membersFor(s.platform.db, s.me)
  const other = await testSignIn(s.app, s.platform)
  await members.allowSeveral()
  await members.join(other.accountId, 'Member')
  const headers = { ...other.headers, 'x-legan-workspace': s.me }
  const pressed = await s.request<Said>(`/api/runs/waiting/${id}/now`, {}, s, headers)
  const sent = await s.request<Said>('/api/runs', { sessionId: CHAT, requestId: 'other-1', message: 'Mine', waits: true, now: true }, s, headers)
  assert.deepEqual([pressed.status, sent.status, await s.gets(spec), await s.rows()], [404, 404, [], ['One own_waiting']])
})

test('a reason not to go in belongs to one turn: the next one begins without it, and only what holds for every turn stays', async () => {
  const s = await open()
  const { fileId } = await s.file('plan.txt')
  const spec = await s.begin()
  const [one, two] = await s.handed(spec, 'One', 'Two')
  await s.writes('Other', { model: 'other' })
  await s.writes('File', { files: [{ fileId }] })
  await s.writes('> **From “Plan”**\n> Words')
  const reasons = async () => (await s.line()).map(({ notNow }) => notNow)
  await s.says(spec, s.about(one!, 'late'), s.about(two!, 'late'), { type: 'done', text: 'So', messages: { read: [], unread: [one, two], unclear: [] } })
  assert.deepEqual(await reasons(), ['stopping', 'stopping', 'other_ai', 'file', 'quote'])
  await s.drain()
  assert.deepEqual(await s.messages(), ['Go', 'One'])
  assert.deepEqual(await reasons(), [undefined, undefined, 'file', 'quote'])
  const [next] = (await s.polls([])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  await s.says(next!, { type: 'started', opens: true })
  assert.equal((await s.presses(two!)).state, 'handed')
})

test('a message written before a computer took the turn loses its reason when the agent of that turn takes messages, and keeps it when not', async () => {
  for (const [agents, kept] of [[TAKING, undefined], [PROGRAMS, 'agent']] as const) {
    const s = await open({ agents })
    assert.equal((await s.send('Go')).error, undefined)
    const { id, notNow } = await s.writes('One')
    assert.equal(notNow, 'agent')
    const [spec] = (await s.polls([])).flatMap(command => (command.type === 'run' ? [command.run] : []))
    assert.ok(spec)
    assert.deepEqual((await s.line()).map(one => one.notNow), [kept])
    if (!kept) assert.equal((await s.presses(id)).state, 'handed')
  }
})

test('a turn given out again to a runner that takes messages leaves no old reason on those that wait', async () => {
  const s = await open({ agents: PROGRAMS })
  await s.main({ sessionId: CHAT, message: 'Go' })
  assert.equal((await s.writes('One')).notNow, 'agent')
  s.platform.clock.advance(10_000)
  assert.deepEqual((await s.poll(s.desk, { agents: TAKING })).map(({ opens }) => opens), [true])
  assert.deepEqual((await s.line()).map(one => one.notNow), [undefined])
})

test('a message that was held after a while away loses that reason when the person sends it, into a turn or into the line', async () => {
  const s = await open()
  const first = await s.begin()
  const [one, two] = [(await s.waits('One')).id, (await s.waits('Two')).id]
  await s.says(first, { type: 'done', text: 'So' })
  s.platform.clock.advance(2 * 60 * 60_000)
  await s.drain()
  assert.deepEqual((await s.line()).map(({ state, reason }) => [state, reason]), [['paused', 'away'], ['paused', 'away']])
  const spec = await s.begin('Go on')
  const shown = (await s.line())[0]!
  assert.equal((await s.request<WaitingAnswer>('/api/runs/waiting/' + one + '/now', { state: shown.state, reason: shown.reason, revision: shown.revision })).state, 'handed')
  assert.equal((await s.press('send', two)).state, 'waiting')
  assert.deepEqual((await insideOf(s.platform.db)).map(({ message, state, reason }) => [message, state, reason]), [['One', 'handed', null], ['Two', 'own_waiting', null]])
  assert.deepEqual(await s.gets(spec), ['say One'])
  await s.says(spec, { type: 'done', text: 'So', messages: { read: [], unread: [one], unclear: [] } })
  await s.drain()
  assert.deepEqual([await s.messages(), (await s.line()).map(({ state, reason }) => [state, reason])], [['Go', 'Go on', 'One'], [['waiting', undefined]]])
})
