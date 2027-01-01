import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { LINE_OF_A_CHAT } from '../runs/testing/turns.ts'
import { send } from './testing/asks.ts'
import { beforeQuery, beside } from './testing/sideBySide.ts'
import { scene } from './testing/waiting.ts'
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
