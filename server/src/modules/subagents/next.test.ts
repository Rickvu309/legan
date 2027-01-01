import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { LOST_MS } from './decide.ts'
import { MESSAGES_PER_REQUEST, WAITING_PER_SUBAGENT } from './limits.ts'
import { office, send } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { stillGoesOf } from './testing/sideBySide.ts'
import { family, isWake } from './testing/turns.ts'
import { calm } from './testing/work.ts'

async function scene(count = 1, more: object = {}) {
  const s = await office()
  const { main, session, subs, specs, turns, wakes, write } = await family(s, count, more)
  const sub = subs[0]!
  const says = (message: string, chat = 'A1', from: RunSpec = main) => send(s, from, 'message_chat', { messages: [{ chat, message }] }).told()
  const check = async (from: RunSpec = main) => (await send(s, from, 'check_subagents', {}).told()).text
  const own = () => turnsIn(s.platform.db, s.me, sub.session)
  const newest = async () => s.works((await own()).at(-1)!.id)
  const line = async () => (await s.runs.line.of(s.platform.db, s.me, session)).map(({ state, reason }) => (reason ? `${state}: ${reason}` : state))
  const ends = async () => {
    await s.done(main)
    await calm(s)
  }
  return { s, main, session, sub, spec: specs[0]!, specs, turns, wakes, write, says, check, own, newest, line, ends }
}

async function lose(s: Bench): Promise<void> {
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await calm(s)
}
const answered = (s: Bench, spec: RunSpec, text: string) => s.done(spec, { text })

test('a message to a sub-agent at work waits, starts as its next turn, and the main chat is woken once with both results', async () => {
  const { s, spec, says, own, newest, line, ends, wakes, check, main } = await scene()
  const { text, isError } = await says('Now the second offer')
  assert.equal(isError, false)
  assert.match(text, /still works, so your message waits for it\./)
  assert.match(text, /End your turn now/)
  assert.deepEqual([(await own()).length, await line()], [1, ['waiting']])
  assert.match(await check(), /Your next message waits for it and starts by itself/)
  await ends()
  await answered(s, spec, 'FIRST-RESULT')
  await calm(s)
  assert.deepEqual([(await own()).map(({ message }) => message), await line()], [['Read it', 'Now the second offer'], ['started']])
  assert.deepEqual(await wakes(), [])
  await answered(s, await newest(), 'SECOND-RESULT')
  await calm(s)
  const all = await wakes()
  assert.equal(all.length, 1)
  assert.match(all[0]!.prompt, /FIRST-RESULT[\s\S]*SECOND-RESULT/)
  assert.doesNotMatch(all[0]!.prompt, /didn’t read/)
  assert.ok(main)
})

test('between the end of one turn and the start of the next, nobody is woken and the sub-agent still goes on', async () => {
  const { s, main, session, spec, says, wakes, check } = await scene()
  await says('Next')
  await answered(s, spec, 'FIRST-RESULT')
  assert.match(await check(), /A1 “Part 1”: done\..*Your next message to it starts now\.[\s\S]*1 of 1 still goes on/)
  assert.deepEqual((await s.subagents.waits(s.me, s.me, session))?.subagents.map(({ state }) => state), ['works'])
  await s.done(main)
  const seen = await s.subagents.waits(s.me, s.me, session)
  assert.deepEqual([seen?.subagents.length, seen?.goesOn], [1, 'when_done'])
  assert.deepEqual(await wakes(), [])
})

test('a turn that the person starts in between brings the first result, and the second comes later', async () => {
  const { s, main, spec, says, newest, write, wakes } = await scene()
  await says('Next')
  await s.done(main)
  await answered(s, spec, 'FIRST-RESULT')
  await calm(s)
  const mine = await write()
  assert.match((await s.works(mine.id)).prompt, /FIRST-RESULT[\s\S]*Not done yet: A1/)
  await s.done(await s.works(mine.id))
  await answered(s, await newest(), 'SECOND-RESULT')
  await calm(s)
  const [wake, ...more] = await wakes()
  assert.deepEqual([more.length, /SECOND-RESULT/.test(wake!.prompt), /FIRST-RESULT/.test(wake!.prompt)], [0, true, false])
})

test('with “after each” a sub-agent with a message that waits still wakes its main chat once', async () => {
  const s = await office()
  const main = await s.main()
  const sub = await s.started(main.id, { title: 'Part 1', each: true })
  const spec = await s.works(sub.run)
  const { isError } = await send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'Next' }] }).told()
  assert.equal(isError, false)
  await s.done(main)
  await answered(s, spec, 'FIRST-RESULT')
  await calm(s)
  const wakes = async () => (await turnsIn(s.platform.db, s.me, main.sessionId)).filter(isWake)
  assert.deepEqual(await wakes(), [])
  await answered(s, await s.works((await turnsIn(s.platform.db, s.me, sub.session)).at(-1)!.id), 'SECOND-RESULT')
  await calm(s)
  assert.deepEqual((await wakes()).map(({ prompt }) => /FIRST-RESULT[\s\S]*SECOND-RESULT/.test(prompt)), [true])
})

test('several messages start one after the other, in their order, and the main chat is woken after the last', async () => {
  const { s, spec, says, own, newest, ends, wakes } = await scene()
  for (const message of ['Second', 'Third']) assert.equal((await says(message)).isError, false)
  await ends()
  await answered(s, spec, 'ONE')
  await calm(s)
  assert.deepEqual((await own()).map(({ message }) => message), ['Read it', 'Second'])
  await answered(s, await newest(), 'TWO')
  await calm(s)
  assert.deepEqual([(await own()).map(({ message }) => message), (await wakes()).length], [['Read it', 'Second', 'Third'], 0])
  await answered(s, await newest(), 'THREE')
  await calm(s)
  assert.deepEqual((await wakes()).map(({ prompt }) => /ONE[\s\S]*TWO[\s\S]*THREE/.test(prompt)), [true])
})

test('after a failure the message doesn’t start, and the main chat hears once that it wasn’t read', async () => {
  const { s, spec, says, own, line, ends, wakes } = await scene()
  await says('Second')
  await says('Third')
  await ends()
  await s.report(spec, [{ type: 'failed', error: 'It broke' }])
  await calm(s)
  const all = await wakes()
  assert.equal(all.length, 1)
  assert.match(all[0]!.prompt, /A1 “Part 1” failed\./)
  assert.match(all[0]!.prompt, /A1 “Part 1” didn’t read the 2 messages that you sent while it worked, because its turn before that failed\. Send them again if they are still needed\./)
  assert.deepEqual([(await own()).length, await line()], [1, ['stopped: turn_failed', 'stopped: turn_failed']])
  await s.done(await s.works(all[0]!.id))
  await calm(s)
  assert.equal((await wakes()).length, 1)
})

test('after a stop by the person in the chat of the sub-agent the main chat hears that the message wasn’t read', async () => {
  const { s, spec, says, own, line, ends, wakes } = await scene()
  await says('Second')
  await ends()
  await s.runs.stop(s.me, spec.id as RunId)
  await s.report(spec, [{ type: 'stopped' }])
  await calm(s)
  const all = await wakes()
  assert.equal(all.length, 1)
  assert.match(all[0]!.prompt, /was stopped by the person\./)
  assert.match(all[0]!.prompt, /didn’t read the message that you sent while it worked, because the person stopped it\./)
  assert.deepEqual([(await own()).length, await line()], [1, ['stopped: chat_stopped']])
})

test('when the computer is lost the main chat hears that the message wasn’t read, and it never starts later', async () => {
  const { s, spec, says, own, line, ends, wakes } = await scene()
  await s.report(spec, [])
  await says('Second')
  await ends()
  await lose(s)
  assert.deepEqual([await line(), await wakes()], [['waiting'], []])
  s.platform.clock.advance(LOST_MS)
  await calm(s)
  const all = await wakes()
  assert.equal(all.length, 1)
  assert.match(all[0]!.prompt, /has lost contact with its computer/)
  assert.match(all[0]!.prompt, /didn’t read the message that you sent while it worked, because it lost contact with its computer\./)
  assert.deepEqual(await line(), ['stopped: turn_lost'])
  await s.poll(s.desk, { running: [spec.id] })
  const back = await s.call(`/api/runner/runs/${spec.id}/events`, s.desk.token, { leaseToken: spec.leaseToken, events: [{ seq: 2, type: 'done', text: 'Back again.' }] })
  assert.equal(back.status, 200)
  await calm(s)
  assert.equal((await own()).length, 1)
})

test('a sub-agent that lost contact takes no message, and the answer says so', async () => {
  const { s, main, spec, says, line } = await scene()
  await s.report(spec, [{ type: 'text', text: 'Reading' }])
  s.platform.clock.advance(40_000)
  await s.report(main, [{ type: 'text', text: 'Thinking' }])
  s.platform.clock.advance(25_000)
  await s.runs.sweep()
  const { text, isError } = await says('Second')
  assert.equal(isError, true)
  assert.match(text, /lost contact with its computer, so it can’t take a message now/)
  assert.deepEqual(await line(), [])
})

test('stop_subagent ends the message that waits and says so, and the main chat isn’t told again', async () => {
  const { s, main, spec, says, own, line, ends, wakes } = await scene()
  await says('Second')
  const { text } = await send(s, main, 'stop_subagent', { chat: 'A1' }).told()
  assert.match(text, /^A1 “Part 1” is stopped\..*It didn’t read your message that waited for it\.$/)
  await s.report(spec, [{ type: 'stopped' }])
  await ends()
  assert.deepEqual([(await own()).length, await line(), await wakes()], [1, ['stopped: taken_back'], []])
})

test('stop_subagent also takes the message of a sub-agent whose turn has just ended', async () => {
  const { s, main, spec, says, own, line, ends } = await scene()
  await says('Second')
  await answered(s, spec, 'FIRST-RESULT')
  assert.match((await send(s, main, 'stop_subagent', { chat: 'A1' }).told()).text, /is stopped\..*didn’t read your message/)
  await ends()
  assert.deepEqual([(await own()).length, await line()], [1, ['stopped: taken_back']])
})

test('a message after a stop waits until the stop is done, and then starts', async () => {
  const { s, main, spec, says, own, newest, ends, wakes } = await scene()
  await send(s, main, 'stop_subagent', { chat: 'A1' }).told()
  assert.equal((await says('Something else')).isError, false)
  await s.report(spec, [{ type: 'stopped' }])
  await ends()
  assert.deepEqual([(await own()).map(({ message }) => message), (await wakes()).length], [['Read it', 'Something else'], 0])
  await answered(s, await newest(), 'ELSE-RESULT')
  await calm(s)
  const [wake] = await wakes()
  assert.match(wake!.prompt, /ELSE-RESULT/)
  assert.doesNotMatch(wake!.prompt, /didn’t read/)
})

test('a stop of the main chat ends what waits, starts nothing, and the next turn of the person says it', async () => {
  const { s, main, session, spec, says, own, line, wakes, write } = await scene()
  await says('Second')
  await s.runs.stop(s.me, main.id as RunId)
  await s.report(main, [{ type: 'stopped' }])
  await calm(s)
  await s.report(spec, [{ type: 'stopped' }])
  await calm(s)
  assert.deepEqual([(await own()).length, await line(), await wakes()], [1, ['stopped: with_main'], []])
  const about = { main: session, request: main.id, by: main.id as RunId }
  assert.equal(await s.platform.db.tx(tx => stillGoesOf(s)(tx, s.me, about)), false)
  assert.match((await s.works((await write()).id)).prompt, /didn’t read the message that you sent while it worked, because it was stopped together with this chat\./)
})

test('the same message twice waits once, and the same call twice too', async () => {
  const { says, line, main, s } = await scene()
  const first = send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'Second' }] })
  assert.match((await first.told()).text, /your message waits for it/)
  const both = await Promise.all([says('Second'), says('Second')])
  for (const { text, isError } of both) assert.deepEqual([isError, /waits for A1 “Part 1” already, so nothing was sent twice/.test(text)], [false, true], text)
  assert.deepEqual(await line(), ['waiting'])
})

test('a message that the sub-agent works on now is not sent again', async () => {
  const { s, spec, says, own, line } = await scene()
  await answered(s, spec, 'ONE')
  assert.match((await says('Second')).text, /has its next task/)
  assert.match((await says('Second')).text, /has this message already, so nothing was sent twice/)
  assert.deepEqual([(await own()).length, await line()], [2, []])
})

test('at most five messages wait for one sub-agent, and a refusal says how to go on', async () => {
  const { says, line } = await scene()
  for (let i = 0; i < WAITING_PER_SUBAGENT; i++) assert.equal((await says(`Message ${i}`)).isError, false)
  const { text, isError } = await says('One more')
  assert.equal(isError, true)
  assert.match(text, /^Refused|5 messages wait for that sub-agent already/)
  assert.equal((await line()).length, WAITING_PER_SUBAGENT)
})

test('a message that waits counts once for the request, before and after it starts', async () => {
  const { s, main, spec, says } = await scene()
  await s.platform.db.query(
    `insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, created_at, number)
     select $1, 'earlier', 'k' || n, $1, $2, $2, 'sub-' || n, 'r' || n, 'Part', true, now(), n from generate_series(1, $3::int) n`, [s.me, main.id, MESSAGES_PER_REQUEST - 2])
  assert.equal((await says('Second')).isError, false)
  await answered(s, spec, 'ONE')
  await calm(s)
  assert.equal((await says('Third')).isError, false)
  const { text, isError } = await says('Fourth')
  assert.equal(isError, true)
  assert.match(text, /already sent 20 next messages/)
})

test('a sub-agent with a message that waits keeps its place among the three', async () => {
  const { s, main, spec, specs, says } = await scene(3)
  await says('Second')
  await answered(s, spec, 'ONE')
  assert.equal((await s.refused(main.id)).reason, 'too_many_now')
  await answered(s, specs[1]!, 'TWO')
  assert.equal((await s.start(main.id)).ok, true)
})

test('the rights are looked at again when the message starts, and the main chat hears why it did not', async () => {
  const s = await office()
  const main = await s.main()
  const sub = await s.started(main.id, { title: 'Part 1', pick: { agent: 'codex' } })
  const spec = await s.works(sub.run)
  await send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'Second' }] }).told()
  await s.done(main)
  const account = (await s.machines.signIns(s.platform.db, s.me)).find(({ agent }) => agent === 'codex')?.id
  assert.equal((await s.app.request(`/api/machines/${s.desk.machineId}/accounts/${account}`, { method: 'DELETE', headers: s.person.headers })).status, 204)
  await answered(s, spec, 'FIRST-RESULT')
  await calm(s)
  const all = (await turnsIn(s.platform.db, s.me, main.sessionId)).filter(isWake)
  assert.deepEqual((await turnsIn(s.platform.db, s.me, sub.session)).map(({ message }) => message), ['Read it'])
  assert.equal(all.length, 1)
  assert.match(all[0]!.prompt, /FIRST-RESULT/)
  assert.match(all[0]!.prompt, /didn’t read the message that you sent while it worked, because [^.]+\. Send it again if it is still needed\./)
})

test('a question of the sub-agent is answered first, and the message waits behind the answer', async () => {
  const { s, main, spec, says, own, newest, line, check } = await scene()
  await says('Second')
  await s.report(spec, [{ type: 'question', text: 'Which offer?' }])
  assert.match(await check(main), /asks something\.[\s\S]*when the question is answered and this turn is done/)
  assert.match((await says('The first')).text, /has its next task/)
  await calm(s)
  assert.deepEqual([(await own()).length, await line()], [2, ['waiting']])
  await answered(s, await newest(), 'ONE')
  await calm(s)
  assert.deepEqual([(await own()).at(-1)?.message, await line()], ['Second', ['started']])
})

test('a message waits behind a turn of the person in the chat of the sub-agent, and the main chat is woken with its own result', async () => {
  const { s, sub, spec, says, own, newest, ends, wakes } = await scene()
  await answered(s, spec, 'ONE')
  const mine = await s.runs.start(s.me, { sessionId: sub.session, requestId: 'by-person', message: 'My own question', startedBy: s.me })
  assert.match((await says('Second')).text, /your message waits for it/)
  await ends()
  assert.deepEqual(await wakes(), [])
  await answered(s, await s.works(mine.id), 'FOR-THE-PERSON')
  await calm(s)
  assert.deepEqual([(await own()).at(-1)?.message, await wakes()], ['Second', []])
  await answered(s, await newest(), 'TWO')
  await calm(s)
  assert.deepEqual((await wakes()).map(({ prompt }) => /ONE[\s\S]*TWO/.test(prompt)), [true])
})

test('a deleted chat of a sub-agent starts nothing that waited', async () => {
  const { s, sub, spec, says, own, line, ends } = await scene()
  await says('Second')
  await s.write('agentSessions', sub.session, null)
  await calm(s)
  await ends()
  assert.deepEqual([await line(), (await own()).filter(({ message }) => message === 'Second').length], [['refused: chat_deleted'], 0])
  assert.ok(spec)
})
