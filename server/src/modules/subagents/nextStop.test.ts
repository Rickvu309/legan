import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { loseRun } from '../runs/testing/kept.ts'
import { LINE_OF_A_CHAT, LOCKS_CHATS } from '../runs/testing/turns.ts'
import { send } from './testing/asks.ts'
import { beforeQuery, beside } from './testing/sideBySide.ts'
import { answered, scene } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

for (const [when, moment] of [['before the stop reads what waits', LINE_OF_A_CHAT], ['before the stop holds the chats', LOCKS_CHATS]] as const) test(`a stop, when the message starts ${when}, stops that turn as the main agent’s own stop, and is no news`, async t => {
  const { s, main, sub, spec, says, own, ends, wakes } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await says('Next')
  await s.done(spec)
  const times = beforeQuery(s, moment, () => other.runs.line.begin({ order: 'none', owner: s.me, session: sub.session, after: spec.id as RunId }))
  assert.match((await send(s, main, 'stop_subagent', { chat: 'A1' }).told()).text, /is stopped/)
  assert.equal(times(), 1)
  await ends()
  await calm(s)
  assert.deepEqual([(await own()).map(({ message, state }) => `${message}: ${state}`), (await wakes()).filter(({ prompt }) => /stopped by the person/.test(prompt)).length], [['Read it: done', 'Next: stopped'], 0])
})

for (const state of ['works', 'asks'] as const) test(`a stop of the earlier request ends its own message and leaves the one of the new request, when the sub-agent ${state}`, async () => {
  const { s, main, spec, says, own, newest, line, wakes, write } = await scene()
  await s.report(main, [])
  await says('Of the first request')
  await s.runs.stop(s.me, main.id as RunId)
  await s.report(main, [{ type: 'stopped' }])
  s.platform.clock.advance(1)
  const { id: written } = await write('Go on')
  const second = (await s.poll(s.desk, { running: [spec.id] })).find(({ id }) => id === written)!
  await s.report(second, [])
  assert.match((await says('Of the new request', 'A1', second)).text, /your message waits for it/)
  if (state === 'asks') await s.report(spec, [{ type: 'question', text: 'Which one?' }])
  await calm(s)
  assert.deepEqual((await line())[0], 'stopped: with_main')
  await s.done(second)
  if (state === 'works') await s.report(spec, [{ type: 'stopped' }])
  await calm(s)
  assert.deepEqual([(await own()).map(({ message }) => message), await line()], [['Read it', 'Of the new request'], ['stopped: with_main', 'started']])
  await answered(s, await newest(), 'RESULT')
  await calm(s)
  assert.deepEqual((await wakes()).map(({ prompt }) => /RESULT/.test(prompt)), [true])
})

for (const waits of [0, 1, 2]) test(`stop_subagent never stops a turn of the person in that chat, and takes back ${waits} messages of the main agent`, async () => {
  const { s, main, session, sub, spec, says, own, line, ends } = await scene()
  await answered(s, spec, 'ONE')
  const mine = await s.runs.start(s.me, { sessionId: sub.session, requestId: 'mine', message: 'My own question', startedBy: s.me })
  for (let i = 0; i < waits; i++) assert.match((await says(`Message ${i}`)).text, /your message waits for it/)
  const { text } = await send(s, main, 'stop_subagent', { chat: 'A1' }).told()
  assert.equal(text, `The person works with A1 “Part 1” in its own chat now, so you can’t stop it.${['', ' But your message that waited for it was taken back, and it won’t read it.', ' But your 2 messages that waited for it were taken back, and it won’t read them.'][waits]}`)
  await ends()
  assert.deepEqual([(await own()).map(({ message, state }) => `${message}: ${state}`), await line()], [['Read it: done', 'My own question: queued'], Array.from({ length: waits }, () => 'stopped: taken_back')])
  assert.equal(await s.subagents.stop(s.me, s.me, session, sub.session, 'person'), true)
  assert.equal((await s.run(mine.id)).state, 'stopped')
})

test('stop_subagent that only takes back a message says that the sub-agent goes on with the message of the person', async () => {
  const { s, main, sub, spec, says, own, line } = await scene()
  const response = await s.app.request('/api/runs', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ sessionId: sub.session, requestId: 'mine', message: 'Of the person', waits: true }) })
  assert.equal(response.status, 200)
  await says('Of the main agent')
  await s.done(spec)
  const { text } = await send(s, main, 'stop_subagent', { chat: 'A1' }).told()
  assert.equal(text, 'Your message for A1 “Part 1” was taken back, and it won’t read it. It isn’t stopped: it goes on with a message of the person.')
  await calm(s)
  assert.deepEqual([(await own()).map(({ message }) => message), await line()], [['Read it', 'Of the person'], ['stopped: taken_back']])
})

test('the main agent never reads that a sub-agent may go on when it lost contact and the person stopped it', async () => {
  const { s, main, session, sub, spec, check, ends, wakes } = await scene()
  await s.report(spec, [])
  await s.report(main, [])
  await loseRun(s.platform.db, spec.id as RunId)
  assert.equal((await s.run(spec.id)).state, 'lost')
  assert.match(await check(), /It may go on when the computer is back/)
  assert.equal(await s.subagents.stop(s.me, s.me, session, sub.session, 'person'), true)
  assert.match(await check(), /lost contact with its computer\. It was stopped, so it doesn’t go on when the computer is back\./)
  await ends()
  s.platform.clock.advance(125_000)
  await calm(s)
  const [wake] = await wakes()
  assert.match(wake!.prompt, /A1 “Part 1” was stopped, and has lost contact with its computer\. It doesn’t go on when the computer is back\./)
  assert.doesNotMatch(wake!.prompt, /may go on/)
})

test('“stop all” of the person also stops their own turn in the chat of a sub-agent', async () => {
  const { s, session, sub, spec } = await scene()
  await answered(s, spec, 'ONE')
  const mine = await s.runs.start(s.me, { sessionId: sub.session, requestId: 'mine', message: 'My own question', startedBy: s.me })
  await s.subagents.stopAll(s.me, s.me, session)
  assert.equal((await s.run(mine.id)).state, 'stopped')
})

test('stop_subagent still stops work of the main agent that the person answered or tried again', async () => {
  for (const how of ['answered', 'tried again'] as const) {
    const { s, main, sub, spec } = await scene()
    await s.report(spec, [how === 'answered' ? { type: 'question', text: 'Which one?' } : { type: 'failed', error: 'It broke' }])
    await calm(s)
    const next = how === 'answered' ? await s.runs.start(s.me, { sessionId: sub.session, requestId: 'mine', message: 'The first', startedBy: s.me }) : (await (await s.app.request(`/api/runs/${spec.id}/rerun`, { method: 'POST', headers: s.person.headers, body: JSON.stringify({ requestId: 'again' }) })).json() as { run: { id: string } }).run
    assert.match((await send(s, main, 'stop_subagent', { chat: 'A1' }).told()).text, /is stopped/, how)
    assert.equal((await s.run(next.id)).state, 'stopped')
  }
})
