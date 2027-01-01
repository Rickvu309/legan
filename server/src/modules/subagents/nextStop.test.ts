import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { LINE_OF_A_CHAT } from '../runs/testing/turns.ts'
import { send } from './testing/asks.ts'
import { beforeQuery, beside } from './testing/sideBySide.ts'
import { answered, scene } from './testing/waiting.ts'
import { calm } from './testing/work.ts'

test('a stop at the moment the message starts stops that turn as the main agent’s own stop, and is no news', async t => {
  const { s, main, sub, spec, says, own, ends, wakes } = await scene()
  const other = await beside(s)
  t.after(() => other.platform.close())
  await says('Next')
  await s.done(spec)
  const times = beforeQuery(s, LINE_OF_A_CHAT, () => other.runs.line.begin({ order: 'none', owner: s.me, session: sub.session, after: spec.id as RunId }))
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
