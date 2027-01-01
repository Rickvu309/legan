import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError, type RunId } from '../../platform/index.ts'
import { checkFailsOnce } from '../runs/testing/turns.ts'
import { sourceOf } from './testing/bench.ts'
import { calm } from './testing/work.ts'
import { heard, nowScene, type NowScene } from './testing/nowToSub.ts'

const AGAIN = 'In euros'
const UNREAD = /A1 “Part 1” didn’t read the message that you sent while it worked, because /
const UNKNOWN = /It isn’t known if A1 read the message that you sent while it worked\. Look at its result before you send it again\./
const messages = async (c: NowScene) => (await c.own()).map(({ message }) => message)
const count = (prompts: readonly string[], what: RegExp) => prompts.filter(prompt => what.test(prompt)).length

async function given(options: object = {}, isTold = true) {
  const c = await nowScene(options)
  await c.says(AGAIN)
  assert.deepEqual(await c.states(), ['handed'])
  if (isTold) assert.equal((await c.gets(c.spec)).length, 1)
  return { c, id: (await c.ids())[0]! }
}

for (const isTold of [true, false]) test(`a message ${isTold ? 'given and not read' : 'that the computer never got'} starts as the next turn when the turn is done, and its result comes once`, async () => {
  const { c, id } = await given({}, isTold)
  await c.ends(isTold ? heard({ unread: [id] }) : {})
  assert.deepEqual([await messages(c), await c.states()], [['Read it', AGAIN], ['started']])
  const next = (await c.own()).at(-1)!.id
  await c.opens(next)
  await c.ends({ text: 'In euros: 7.' }, await c.works(next))
  const wakes = await c.wake()
  assert.deepEqual([wakes.length, count(wakes, UNREAD), count(wakes, /In euros: 7\./)], [1, 0, 1])
})

test('a message that was not read when the turn fails ends, and the main agent hears that once', async () => {
  const { c, id } = await given()
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'failed', error: 'It broke', ...heard({ unread: [id] }) })
  assert.deepEqual([await messages(c), await c.states()], [['Read it'], ['stopped: turn_failed']])
  const wakes = await c.wake()
  assert.deepEqual([wakes.length, count(wakes, /because its turn before that failed\. Send it again if it is still needed\./)], [1, 1])
})

test('a message that was not read when the computer restarts comes with the turn after it', async () => {
  const { c, id } = await given()
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'failed', reason: 'runner_restarted', error: 'x', ...heard({ unread: [id] }) })
  assert.deepEqual([await messages(c), await c.states()], [['Read it', AGAIN], ['started']])
})

test('a message that was not read when the sub-agent asks something waits until that question is answered', async () => {
  const { c, id } = await given()
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'question', text: 'Which one?', ...heard({ unread: [id] }) })
  assert.deepEqual([await messages(c), await c.states()], [['Read it'], ['waiting']])
  await c.says('The first')
  const answered = (await c.own()).at(-1)!
  assert.equal(answered.message, 'The first')
  await c.opens(answered.id)
  await c.ends({}, await c.works(answered.id))
  assert.deepEqual(await messages(c), ['Read it', 'The first', AGAIN])
})

test('when it isn’t known if the message was read, the main agent hears it with the result, and nothing is sent again', async () => {
  const { c, id } = await given()
  await c.ends(heard({ unclear: [id] }))
  assert.deepEqual([await messages(c), await c.states()], [['Read it'], ['unclear']])
  assert.match(await c.check(), UNKNOWN)
  const wakes = await c.wake()
  assert.deepEqual([wakes.length, count(wakes, UNKNOWN), count(wakes, /So\./)], [1, 1, 1])
  assert.deepEqual(await messages(c), ['Read it'])
})

test('when the computer restarts and it isn’t known if the message was read, the main agent hears it with the result of the turn after it', async () => {
  const { c } = await given()
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'failed', reason: 'runner_restarted', error: 'x' })
  const next = (await c.own()).at(-1)!
  assert.deepEqual([(await messages(c)).length, next.request.startsWith('subagents:again:'), await c.states()], [2, true, ['unclear']])
  await c.opens(next.id)
  await c.ends({}, await c.works(next.id))
  const wakes = await c.wake()
  assert.deepEqual([wakes.length, count(wakes, UNKNOWN)], [1, 1])
})

test('a late report that the message was not read starts nothing, and the main agent hears it once', async () => {
  const { c, id } = await given()
  c.alive.delete(c.spec.id)
  c.s.platform.clock.advance(61_000)
  await c.s.runs.sweep()
  const mine = await c.s.runs.start(c.s.me, { sessionId: c.sub.session, requestId: 'mine', message: 'My question', startedBy: c.s.me })
  assert.deepEqual(await c.states(), ['unclear'])
  await c.ends(heard({ unread: [id] }))
  assert.deepEqual(await c.states(), ['stopped: turn_lost'])
  await c.opens(mine.id)
  await c.ends({}, await c.works(mine.id))
  const wakes = await c.wake()
  assert.deepEqual([await messages(c), count(wakes, /because it lost contact with its computer/)], [['Read it', 'My question'], 1])
})

test('a late report that comes after everything else has ended wakes the main agent with the unread message, once', async () => {
  const { c, id } = await given()
  c.alive.delete(c.spec.id)
  c.s.platform.clock.advance(61_000)
  await c.s.runs.sweep()
  const mine = await c.s.runs.start(c.s.me, { sessionId: c.sub.session, requestId: 'mine', message: 'My question', startedBy: c.s.me })
  await c.opens(mine.id)
  await c.ends({}, await c.works(mine.id))
  assert.deepEqual(await c.wake(), [])
  await c.ends(heard({ unread: [id] }))
  const prompts = (await c.wakes()).map(({ prompt }) => prompt)
  assert.deepEqual([prompts.length, count(prompts, UNREAD)], [1, 1])
})

for (const stays of [false, true]) for (const read of [true, false]) test(`Stop in the chat of the sub-agent: a message given to an agent that ${stays ? 'keeps' : 'can give back'} it ends as ${read ? 'read' : 'stopped'}, and never starts`, async () => {
  const { c, id } = await given({ stays })
  await c.s.runs.stop(c.s.me, c.spec.id as RunId)
  assert.deepEqual(await c.states(), ['handed: chat_stopped'])
  assert.deepEqual(await c.gets(c.spec), ['stop'])
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'stopped', ...heard(read ? { read: [id] } : { unread: [id] }) })
  assert.deepEqual([await messages(c), await c.states()], [['Read it'], [read ? 'read' : 'stopped: chat_stopped']])
  const wakes = await c.wake()
  assert.deepEqual([wakes.length, count(wakes, /because the person stopped it/)], [1, read ? 0 : 1])
})

test('Stop against a turn that is done at that moment: a message that was not read still doesn’t start', async () => {
  const { c, id } = await given()
  await c.s.runs.stop(c.s.me, c.spec.id as RunId)
  await c.ends(heard({ unread: [id] }))
  assert.deepEqual([await messages(c), await c.states()], [['Read it'], ['stopped: chat_stopped']])
})

for (const isTold of [true, false]) test(`stop_subagent ends a message that the computer ${isTold ? 'has, and says that it may have been read' : 'never got, and says that it was not read'}`, async () => {
  const { c, id } = await given({}, isTold)
  const text = await c.stops()
  assert.doesNotMatch(await c.check(), /reads it at its next step/)
  assert.match(text, /^A1 “Part 1” is stopped\./)
  assert.deepEqual([/It may already have read your last message\./.test(text), /It didn’t read your message/.test(text), await c.states()], [isTold, !isTold, [isTold ? 'handed: taken_back' : 'stopped: taken_back']])
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'stopped', ...heard(isTold ? { unread: [id] } : {}) })
  assert.deepEqual([await messages(c), await c.states(), (await c.wake()).length], [['Read it'], ['stopped: taken_back'], 0])
})

for (const isTold of [true, false]) test(`Stop all ends the message with everything else, when the computer ${isTold ? 'has it' : 'never got it'}`, async () => {
  const { c, id } = await given({}, isTold)
  await c.s.subagents.stopAll(c.s.me, c.s.me, c.session)
  assert.deepEqual(await c.states(), [isTold ? 'handed: with_main' : 'stopped: with_main'])
  for (const one of [c.main, c.spec]) {
    c.alive.delete(one.id)
    await c.reports(one, { type: 'stopped', ...heard(isTold && one === c.spec ? { unread: [id] } : {}) })
  }
  assert.deepEqual([await messages(c), await c.states(), (await c.wakes()).length], [['Read it'], ['stopped: with_main'], 0])
})

const DELETED = /A1 “Part 1” was deleted by the person, so there will be no result\./
for (const [how, { isTold, report, isWaiting }] of Object.entries({
  'the computer never got it': { isTold: false, report: () => heard() },
  'the computer has it': { isTold: true, report: () => heard() },
  'the agent says that it was not read': { isTold: true, report: (id: string) => heard({ unread: [id] }) },
  'the agent says that it isn’t known': { isTold: true, report: (id: string) => heard({ unclear: [id] }) },
  'the main agent waits already': { isTold: true, report: (id: string) => heard({ unread: [id] }), isWaiting: true },
} as Record<string, { isTold: boolean; report: (id: string) => object; isWaiting?: true }>)) test(`a sub-agent is deleted with a message in its running turn, and ${how}: the main agent hears once of the deletion and not of the message`, async () => {
  const { c, id } = await given({}, isTold)
  if (isWaiting) await c.ends({}, c.main)
  await c.s.write('agentSessions', c.sub.session, null)
  await calm(c.s)
  c.alive.delete(c.spec.id)
  await c.tell(c.spec, [{ type: 'stopped', ...report(id) }])
  await calm(c.s)
  assert.deepEqual(await c.states(), ['refused: chat_deleted'])
  const wakes = isWaiting ? (await c.wakes()).map(({ prompt }) => prompt) : await c.wake()
  assert.deepEqual([wakes.length, count(wakes, DELETED), count(wakes, /didn’t read|isn’t known/)], [1, 1, 0])
})

for (const isLater of [false, true]) test(`a message waits behind a turn of the person and the sub-agent is deleted: the main agent hears once of the deletion, when it wrote ${isLater ? 'in a later turn' : 'in the turn that brought it the result'}`, async () => {
  const c = await nowScene()
  await c.ends({})
  await c.s.done(c.main)
  c.alive.delete(c.main.id)
  await calm(c.s)
  let writer = await c.works((await c.wakes())[0]!.id)
  if (isLater) {
    await c.s.done(writer)
    c.alive.delete(writer.id)
    await calm(c.s)
    writer = await c.works((await c.write('And now?')).id)
  }
  await c.opens((await c.s.runs.start(c.s.me, { sessionId: c.sub.session, requestId: 'mine', message: 'My question', startedBy: c.s.me })).id)
  await c.says(AGAIN, writer)
  assert.deepEqual(await c.states(), ['waiting'])
  await c.s.write('agentSessions', c.sub.session, null)
  await calm(c.s)
  await c.s.done(writer)
  c.alive.delete(writer.id)
  await calm(c.s)
  const wakes = (await c.wakes()).map(({ prompt }) => prompt).slice(1)
  assert.deepEqual([wakes.length, count(wakes, DELETED), count(wakes, /didn’t read|isn’t known/)], [1, 1, 0])
})

const LOST_RIGHTS: Record<string, { act: (c: NowScene) => Promise<unknown>; reason: string; says?: RegExp }> = {
  'sub-agents are turned off': { act: c => c.s.settings(null), reason: 'subagents_off' },
  'its AI is turned off for sub-agents': { act: c => c.s.settings({ not: [sourceOf('claude')] }), reason: 'only_named', says: /because the person lets sub-agents use its AI only when they name it/ },
  'the plan of its AI is used up': { act: c => c.s.poll(c.s.desk, { running: [c.main.id, c.spec.id], left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt: new Date(Date.now() + 5 * 3_600_000).toISOString(), agoMs: 0 }] }), reason: 'plan_limit' },
}
for (const [what, { act, reason, says }] of Object.entries(LOST_RIGHTS)) test(`when ${what} before the computer gets the message, it is never given out and ends with that reason`, async () => {
  const { c } = await given({}, false)
  await act(c)
  assert.deepEqual([await c.gets(c.spec), await c.states()], [[], [`stopped: ${reason}`]])
  await c.ends({})
  assert.deepEqual(await messages(c), ['Read it'])
  if (says) assert.equal(count(await c.wake(), says), 1)
})

test('a main agent that waits hears of a message that ended before it was given, while its sub-agent still works', async () => {
  const { c } = await given({}, false)
  await c.ends({}, c.main)
  await c.s.settings({ not: [sourceOf('claude')] })
  await c.polls([])
  await calm(c.s)
  assert.deepEqual([count((await c.wakes()).map(({ prompt }) => prompt), UNREAD), (await c.own()).at(-1)!.state], [1, 'running'])
})

test('with the switch turned off, a message that was not given is not checked and keeps its place', async () => {
  const { c } = await given({}, false)
  c.s.platform.config.messagesNow = false
  await c.s.settings(null)
  assert.deepEqual([await c.gets(c.spec), await c.states()], [[], ['handed']])
})

test('a message that the computer did not answer is said again after ten seconds', async () => {
  const { c } = await given()
  assert.deepEqual(await c.gets(c.spec), [])
  c.s.platform.clock.advance(10_000)
  assert.deepEqual([(await c.gets(c.spec)).length, await c.states()], [1, ['handed']])
})

for (const isRead of [true, false]) test(`a message that lost its right is not said again, and the end of the turn says if it was read: ${isRead}`, async () => {
  const { c, id } = await given()
  await c.s.settings(null)
  c.s.platform.clock.advance(10_000)
  assert.deepEqual([await c.gets(c.spec), await c.states()], [[], ['handed']])
  await c.ends(isRead ? heard({ read: [id] }) : {})
  await calm(c.s)
  assert.deepEqual([await messages(c), (await c.states())[0] === 'read'], [['Read it'], isRead])
})

for (const [what, error] of Object.entries({ 'that breaks': undefined, 'that can’t be made now': new HttpError(503, 'not_ready', 'Not now.') })) test(`a check ${what} keeps its message for the next time, and the other turns get theirs`, async () => {
  const c = await nowScene({ count: 2 })
  await c.says(AGAIN)
  await c.says('In dollars', c.main, 'A2')
  const broke = checkFailsOnce(c.s.platform.db, error)
  const said = async () => (await c.polls([])).flatMap(command => (command.type === 'say' ? [command.text.split('\n').at(-1)] : []))
  assert.deepEqual([await said(), broke(), await c.states()], [['In dollars'], 1, ['handed', 'handed']])
  c.s.platform.clock.advance(10_000)
  assert.deepEqual((await said()).toSorted(), ['In dollars', AGAIN].toSorted())
})

test('with the switch turned off, a message that the computer never got goes back to the line, and one that it has stays', async () => {
  const c = await nowScene()
  await c.says(AGAIN)
  await c.gets(c.spec)
  await c.says('In dollars')
  c.s.platform.config.messagesNow = false
  assert.deepEqual(await c.gets(c.spec), [])
  await c.s.runs.sweep()
  assert.deepEqual(await c.states(), ['handed', 'waiting'])
  await c.ends(heard({ read: [(await c.ids())[0]!] }))
  assert.deepEqual(await messages(c), ['Read it', 'In dollars'])
})
