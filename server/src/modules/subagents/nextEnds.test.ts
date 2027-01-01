import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { ENDS_A_WAITING_MESSAGE, keepsWaitingLikeAnEarlierServer, turnsIn } from '../runs/testing/turns.ts'
import { LOST_MS } from './decide.ts'
import { office, send } from './testing/asks.ts'
import { beside, deadlocksIn, meetAtWrite, settle } from './testing/sideBySide.ts'
import { isWake } from './testing/turns.ts'
import { answered, lose, scene } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

const BROKE = [{ type: 'failed', error: 'It broke' }]

test('a message ends in the moment in which the turn before it fails, and a turn of the person changes nothing about it', async () => {
  const { s, main, sub, spec, says, own, line } = await scene()
  await says('Next')
  await s.done(main)
  await s.report(spec, BROKE)
  assert.deepEqual(await line(), ['stopped: turn_failed'])
  const mine = await s.runs.start(s.me, { sessionId: sub.session, requestId: 'mine', message: 'My question', startedBy: s.me })
  await s.done(await s.works(mine.id))
  await calm(s)
  assert.deepEqual([(await own()).map(({ message }) => message), await line()], [['Read it', 'My question'], ['stopped: turn_failed']])
})

test('a turn that an older server ended as failed still keeps the message from starting, also behind a turn of the person', async t => {
  const { s, main, sub, spec, says, own, line, wakes } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await says('Next')
  await s.done(main)
  keepsWaitingLikeAnEarlierServer(s.platform.db)
  s.platform.clock.advance(1)
  await s.report(spec, BROKE)
  assert.deepEqual(await line(), ['waiting'])
  const mine = await other.runs.start(s.me, { sessionId: sub.session, requestId: 'mine', message: 'My question', startedBy: s.me })
  await s.done(await s.works(mine.id))
  await other.runs.line.begin({ order: 'none', owner: s.me, session: sub.session, after: mine.id as RunId })
  await calm(s)
  assert.deepEqual((await own()).map(({ message }) => message), ['Read it', 'My question'])
  assert.match((await line())[0]!, /^(stopped|refused): turn_failed$/)
  assert.equal((await wakes()).filter(({ prompt }) => /didn’t read the message that you sent while it worked, because its turn before that failed/.test(prompt)).length, 1)
})

test('the main chat hears of a message that an older server left behind, while the person’s turn still works there', async () => {
  const { s, main, sub, spec, says, line, wakes } = await scene()
  await says('Next')
  await s.done(main)
  keepsWaitingLikeAnEarlierServer(s.platform.db)
  s.platform.clock.advance(1)
  await s.report(spec, BROKE)
  await s.works((await s.runs.start(s.me, { sessionId: sub.session, requestId: 'mine', message: 'My question', startedBy: s.me })).id)
  await calm(s)
  assert.deepEqual([await line(), (await wakes()).map(({ prompt }) => /didn’t read/.test(prompt))], [['stopped: turn_failed'], [true]])
})

test('“send it again” is said only when the message can no longer start', async () => {
  const { s, main, session, spec, says, line, write } = await scene()
  await s.report(spec, [])
  await says('Next')
  await s.done(main)
  await lose(s)
  s.platform.clock.advance(LOST_MS)
  const turn = await s.works((await write()).id)
  assert.equal(/Send it again/.test(turn.prompt), (await line())[0] !== 'waiting')
  await s.done(turn)
  await calm(s)
  assert.deepEqual(await line(), ['stopped: turn_lost'])
  const told = (await turnsIn(s.platform.db, s.me, session)).filter(({ prompt }) => /didn’t read/.test(prompt))
  assert.equal(told.length, 1)
})

test('a stop of a sub-agent that failed before says nothing of its own about the message, and the news of it still comes', async () => {
  const { s, main, spec, says, line, wakes } = await scene()
  await says('Next')
  await s.report(spec, BROKE)
  assert.doesNotMatch((await send(s, main, 'stop_subagent', { chat: 'A1' }).told()).text, /didn’t read/)
  await s.done(main)
  await calm(s)
  assert.deepEqual([await line(), (await wakes()).map(({ prompt }) => prompt.split('didn’t read').length)], [['stopped: turn_failed'], [2]])
})

test('a stop that comes after the message was read doesn’t say that it wasn’t read', async t => {
  const { s, main, sub, spec, says, own, line: lineOf } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await says('Next')
  await s.done(spec)
  const { line } = s.runs
  const { held } = line
  line.held = async (...asked) => {
    line.held = held
    await other.runs.line.begin({ order: 'none', owner: s.me, session: sub.session, after: spec.id as RunId })
    await s.report(await s.works((await own()).at(-1)!.id), [{ type: 'text', text: 'Received it' }])
    return held(...asked)
  }
  const { text } = await send(s, main, 'stop_subagent', { chat: 'A1' }).told()
  assert.match(text, /is stopped/)
  assert.doesNotMatch(text, /didn’t read/)
  assert.deepEqual(await lineOf(), ['started'])
})

test('a message starts no turn once the person has stopped the main chat, also before the stop is worked off', async t => {
  const { s, main, sub, spec, says, own, line } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await says('Next')
  await s.done(spec)
  await s.runs.stop(s.me, main.id as RunId)
  await s.report(main, [{ type: 'stopped' }])
  await other.runs.line.begin({ order: 'none', owner: s.me, session: sub.session, after: spec.id as RunId })
  assert.deepEqual([(await own()).length, await line()], [1, ['refused: with_main']])
  await calm(s)
  assert.equal((await own()).length, 1)
})

test('with “after each” the main chat is woken after the last turn of one sub-agent while the other still works', async () => {
  const s = await office()
  const main = await s.main()
  const [one, two] = [await s.started(main.id, { each: true }), await s.started(main.id, { each: true })]
  const [first, second] = [await s.works(one.run), await s.works(two.run)]
  assert.equal((await send(s, main, 'message_chat', { messages: [{ chat: 'A1', message: 'Next' }] }).told()).isError, false)
  await s.done(main)
  const wakes = async () => (await turnsIn(s.platform.db, s.me, main.sessionId)).filter(isWake)
  await answered(s, first, 'FIRST-RESULT')
  await calm(s)
  assert.deepEqual(await wakes(), [])
  await answered(s, await s.works((await turnsIn(s.platform.db, s.me, one.session)).at(-1)!.id), 'SECOND-RESULT')
  await calm(s)
  assert.deepEqual((await wakes()).map(({ prompt }) => /FIRST-RESULT[\s\S]*SECOND-RESULT/.test(prompt)), [true])
  await s.done(second)
})

test('ending the messages of two lost sub-agents and a message of the person to one of them never block each other', async t => {
  const { s, main, specs, says, line } = await scene(2)
  const other = await beside(s)
  t.after(() => other.platform.close())
  for (const spec of specs) await s.report(spec, [])
  await says('To the first', 'A1')
  await says('To the second', 'A2')
  await s.done(main)
  await lose(s)
  s.platform.clock.advance(LOST_MS)
  const locks = deadlocksIn(s, other)
  const last = specs.map(({ sessionId }) => sessionId).toSorted().at(-1)!
  const mine = async () => other.app.request('/api/runs', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ sessionId: last, requestId: 'mine', message: 'My turn', waits: true }) })
  const [, sent] = await meetAtWrite(s, ENDS_A_WAITING_MESSAGE, () => calm(s), mine)
  await settle(s, other)
  assert.deepEqual([locks, sent.ok, await line()], [[], true, ['stopped: turn_lost', 'stopped: turn_lost']])
})
