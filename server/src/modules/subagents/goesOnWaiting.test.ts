import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { AFTER_A_RESTART, LONGEST_AWAY_MS } from './goesOn.ts'
import { send } from './testing/asks.ts'
import { beside, settle } from './testing/sideBySide.ts'
import { answered, scene } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

const RESTARTED = [{ type: 'failed', error: 'Raw words', reason: 'runner_restarted' }]
const messages = (turns: readonly { message: string }[]) => turns.map(({ message }) => message)

for (const [how, end] of [['restarts', RESTARTED], ['stops the turn', [{ type: 'stopped' }]]] as const) test(`when its computer ${how}, the message that waits is the next turn in the same conversation, no other turn starts, and the main chat hears the result once`, async () => {
  const { s, main, session, spec, says, own, newest, line, wakes } = await scene()
  await says('Next')
  await s.done(main)
  s.platform.clock.advance(1)
  await s.report(spec, [...end])
  assert.deepEqual(await line(), ['waiting'])
  await calm(s)
  assert.deepEqual([messages(await own()), await line(), await wakes()], [['Read it', 'Next'], ['started'], []])
  assert.deepEqual((await s.subagents.waits(s.me, s.me, session))?.subagents.map(({ state }) => state), ['works'])
  const turn = await newest()
  assert.equal(turn.resumeSessionId, `agent-${spec.id.replace('_', '-')}`)
  assert.ok(turn.prompt.includes(`${AFTER_A_RESTART} Finish what you were doing, and do what this message asks.`))
  await answered(s, turn, 'RESULT')
  await calm(s)
  const [wake, ...more] = await wakes()
  assert.deepEqual([more, (await own()).length], [[], 2])
  assert.match(wake!.prompt, /A1 “Part 1” is done\. Its computer restarted once, and it went on by itself\.[\s\S]*RESULT/)
  assert.doesNotMatch(wake!.prompt, /failed|was stopped|didn’t read/)
})

test('two servers that see the restart at one moment start the message once and nothing beside it', async t => {
  for (let i = 0; i < 5; i++) {
    const { s, main, spec, says, own, newest, line, wakes } = await scene()
    const other = await beside(s)
    t.after(() => other.platform.close())
    await says('Next')
    await s.done(main)
    await s.drain()
    s.platform.clock.advance(1)
    await s.report(spec, RESTARTED)
    await settle(s, other)
    assert.deepEqual([messages(await own()), await line(), await wakes()], [['Read it', 'Next'], ['started'], []])
    await answered(s, await newest(), 'RESULT')
    await settle(s, other)
    assert.deepEqual([(await own()).length, (await wakes()).map(({ prompt }) => /failed|didn’t read/.test(prompt))], [2, [false]])
  }
})

test('two messages that wait start one after the other after a restart, and only the first is told of it', async () => {
  const { s, main, spec, says, own, newest, wakes } = await scene()
  await says('Second')
  await says('Third')
  await s.done(main)
  s.platform.clock.advance(1)
  await s.report(spec, RESTARTED)
  await calm(s)
  await answered(s, await newest(), 'TWO')
  await calm(s)
  const third = await newest()
  assert.equal(third.prompt.includes(AFTER_A_RESTART), false)
  await answered(s, third, 'THREE')
  await calm(s)
  assert.deepEqual([messages(await own()), (await wakes()).map(({ prompt }) => [/TWO[\s\S]*THREE/.test(prompt), /failed|didn’t read/.test(prompt)])], [['Read it', 'Second', 'Third'], [[true, false]]])
})

test('a second message right after the restart waits behind the first, and neither is told as not read', async () => {
  const { s, spec, says, own, newest, line, ends, wakes } = await scene()
  await says('Second')
  s.platform.clock.advance(1)
  await s.report(spec, RESTARTED)
  assert.match((await says('Third')).text, /your message waits for it/)
  await ends()
  assert.deepEqual([messages(await own()), await line()], [['Read it', 'Second'], ['started', 'waiting']])
  await answered(s, await newest(), 'TWO')
  await calm(s)
  assert.deepEqual([messages(await own()), await wakes()], [['Read it', 'Second', 'Third'], []])
})

test('a message from a later request of the person starts after a restart too', async () => {
  const { s, main, spec, write, own, line } = await scene()
  await s.done(main)
  const later = await s.works((await write()).id)
  assert.equal((await send(s, later, 'message_chat', { messages: [{ chat: 'A1', message: 'Next' }] }).told()).isError, false)
  await s.done(later)
  s.platform.clock.advance(1)
  await s.report(spec, RESTARTED)
  await calm(s)
  assert.deepEqual([messages(await own()), await line()], [['Read it', 'Next'], ['started']])
})

test('when the turn of a message is cut off by a restart too, it goes on by itself once', async () => {
  const { s, main, spec, says, own, newest, wakes } = await scene()
  await says('Next')
  await s.done(main)
  s.platform.clock.advance(1)
  await s.report(spec, RESTARTED)
  await calm(s)
  await s.report(await newest(), RESTARTED)
  await calm(s)
  assert.deepEqual([messages(await own()), await wakes()], [['Read it', 'Next', AFTER_A_RESTART], []])
  await s.report(await newest(), RESTARTED)
  await calm(s)
  assert.deepEqual([(await own()).length, (await wakes()).length], [3, 1])
})

const NOT: Record<string, (f: Awaited<ReturnType<typeof scene>>) => Promise<unknown>> = {
  'its computer was away for more than a day': async ({ s }) => s.platform.clock.advance(LONGEST_AWAY_MS + 1),
  'a message of the person waits there too': async ({ s, sub }) => {
    const response = await s.app.request('/api/runs', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ sessionId: sub.session, requestId: 'mine', message: 'Use the blue one', waits: true }) })
    assert.ok((await response.json() as { waiting?: object }).waiting)
  },
}
for (const [why, before] of Object.entries(NOT)) test(`after a restart nothing starts by itself when ${why}, and the main chat hears once that the message wasn’t read`, async () => {
  const f = await scene()
  const { s, main, spec, says, own, line, wakes } = f
  await says('Next')
  await s.done(main)
  await before(f)
  s.platform.clock.advance(1)
  await s.report(spec, RESTARTED)
  await calm(s)
  const all = await wakes()
  assert.deepEqual([(await own()).length, await line(), all.length], [1, ['stopped: turn_failed'], 1])
  assert.match(all[0]!.prompt, /failed, because Legan restarted on its computer[\s\S]*didn’t read the message/)
})

test('a stop of the main chat after the restart starts nothing', async () => {
  const { s, main, session, spec, says, own, line } = await scene()
  await says('Next')
  s.platform.clock.advance(1)
  await s.report(spec, RESTARTED)
  await s.runs.stop(s.me, main.id as RunId)
  await s.report(main, [{ type: 'stopped' }])
  await calm(s)
  assert.deepEqual([(await own()).length, (await turnsIn(s.platform.db, s.me, session)).length], [1, 1])
  assert.match((await line())[0]!, /with_main|turn_failed/)
})

for (const withMessage of [true, false]) test(`when its computer restarts and is then away, ${withMessage ? 'the message that waits' : 'the sub-agent'} stays with that computer, its account and its model, and never starts on another one`, async () => {
  const { s, main, sub, spec, says } = await scene()
  const lab = await s.pair('Lab')
  await s.poll(lab)
  await s.roomy(lab)
  await s.poll(lab)
  if (withMessage) await says('Next')
  await s.done(main)
  s.platform.clock.advance(1)
  await s.report(spec, RESTARTED)
  await calm(s)
  const next = (await turnsIn(s.platform.db, s.me, sub.session)).at(-1)!
  const [first, view] = [await s.run(spec.id), await s.run(next.id)]
  assert.deepEqual([next.message, view.requestedMachineId, view.choice?.source, view.choice?.label, view.requestedModel], [withMessage ? 'Next' : AFTER_A_RESTART, first.machineId, first.choice?.source, first.choice?.label, first.requestedModel])
  for (let i = 0; i < 12; i++) {
    s.platform.clock.advance(30_000)
    await s.runs.sweep()
    assert.deepEqual((await s.poll(lab)).filter(({ id }) => id === next.id), [])
  }
  const back = (await s.poll(s.desk)).find(({ id }) => id === next.id)!
  assert.deepEqual([back.resumeSessionId, back.prompt.includes(AFTER_A_RESTART)], [`agent-${spec.id.replace('_', '-')}`, true])
})

test('a message whose conversation is no longer there after the restart isn’t told that it is kept', async () => {
  const { s, main, spec, says, own, wakes } = await scene()
  await says('Next')
  await s.done(main)
  s.platform.clock.advance(1)
  await s.report(spec, RESTARTED)
  await calm(s)
  const { id } = (await own()).at(-1)!
  const first = await s.works(id)
  assert.ok(first.prompt.includes(AFTER_A_RESTART))
  const gone = await s.call(`/api/runner/runs/${id}/events`, s.desk.token, { leaseToken: first.leaseToken, events: [{ seq: 1, type: 'failed', error: 'Gone', reason: 'conversation_gone' }] })
  assert.equal(gone.status, 200)
  const again = (await s.poll(s.desk)).find(one => one.id === id)!
  assert.deepEqual([again.resumeSessionId ?? null, again.prompt.includes('This conversation is kept'), again.prompt.includes('Next')], [null, false, true])
  assert.deepEqual(await wakes(), [])
})

for (const by of ['person', 'main_agent'] as const) for (const end of ['restart', 'interruption', 'done'] as const) test(`a waiting message stopped by ${by} after ${end} leaves no automatic retry`, async () => {
  const { s, main, session, sub, spec, says, own, line } = await scene()
  await says('Next')
  s.platform.clock.advance(1)
  if (end === 'restart') await s.report(spec, RESTARTED)
  else if (end === 'interruption') await s.report(spec, [{ type: 'stopped' }])
  else await s.done(spec, { text: 'Finished' })
  assert.deepEqual(await line(), ['waiting'])
  if (by === 'person') assert.equal(await s.subagents.stop(s.me, s.me, session, sub.session, by), true)
  else assert.equal((await send(s, main, 'stop_subagent', { chat: 'A1' }).told()).isError, false)
  await calm(s)
  assert.deepEqual(messages(await own()), ['Read it'])
  assert.deepEqual(await line(), [by === 'person' ? 'stopped: chat_stopped' : 'stopped: taken_back'])
  assert.equal((await s.subagents.waits(s.me, s.me, session))?.subagents[0]?.stoppedBy, end === 'done' ? undefined : by)
})
