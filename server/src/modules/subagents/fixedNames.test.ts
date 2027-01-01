import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loseMemory } from '../runs/testing/turns.ts'
import { bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

test('a sub-agent keeps its short name when the person deletes an earlier one: in the results, for the page and in a conversation that lost its memory', async () => {
  const s = await bench()
  const { main, session, subs, specs, turns, wakes, write } = await family(s, 2)
  assert.deepEqual(subs.map(({ number }) => number), [1, 2])
  await s.done(main)
  await s.done(specs[0]!)
  await s.write('agentSessions', subs[0]!.session, null)
  await s.drain()
  const names = async () => (await s.subagents.waits(s.me, s.me, session))?.subagents.map(({ name, title }) => [name, title])
  assert.deepEqual(await names(), [['A2', 'Part 2']])
  await s.done(specs[1]!, { text: 'Two is ready.' })
  await s.drain()
  const [wake] = await wakes()
  assert.match((await turns()).at(-1)!.prompt, /A2 “Part 2” is done/)
  await s.done(await s.works(wake!.id))
  await loseMemory(s.platform.db)
  await write()
  const { prompt } = (await turns()).at(-1)!
  assert.match(prompt, /- A2 “Part 2”/)
  assert.doesNotMatch(prompt, /A1/)
})
