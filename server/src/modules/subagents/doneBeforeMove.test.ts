import assert from 'node:assert/strict'
import { test } from 'node:test'
import { office, wakesOf } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { asksToMove, laptopFor } from './testing/moving.ts'
import { family } from './testing/turns.ts'
import { scene } from './testing/waiting.ts'
import { calm, give, TASK, turnsOf, working, workplace } from './testing/work.ts'
import type { RunSpec } from '../machines/index.ts'

const doneBeforeMove = async (s: Bench, spec: RunSpec) => {
  await asksToMove(s, spec, await laptopFor(s))
  await s.done(spec)
  const { state, moving } = await s.run(spec.id)
  assert.deepEqual([state, moving?.state], ['done', 'finished'])
}

test('a chat is done before it could move: its sub-agent in the queue starts, and its result wakes the chat', async () => {
  const s = await office()
  const main = await s.main()
  await s.report(main, [])
  const sub = await s.started(main.id)
  await doneBeforeMove(s, main)
  await calm(s)
  await s.done(await s.works(sub.run), { text: 'Found 700' })
  await calm(s)
  const wakes = await wakesOf(s, main)
  assert.equal(wakes.length, 1)
  assert.match(wakes[0]!.prompt, /Found 700/)
})

test('a chat is done before it could move: two sub-agents that worked wake it together', async () => {
  const s = await office()
  const { main, specs, wakes } = await family(s, 2)
  await doneBeforeMove(s, main)
  for (const spec of specs) await s.done(spec, { text: 'Found 700' })
  await calm(s)
  assert.equal((await wakes()).length, 1)
})

for (const isStarted of [true, false]) test(`a chat is done before it could move: its work ${isStarted ? 'that started' : 'that still waits'} in the other chat goes on`, async () => {
  const { s, main } = await workplace()
  await give(s, main)
  if (isStarted) {
    await calm(s)
    assert.equal((await turnsOf(s)).at(-1)!.message, TASK)
  }
  await doneBeforeMove(s, main)
  await s.done(await working(s), { text: 'Found 812' })
  await calm(s)
  assert.match((await wakesOf(s, main)).at(-1)?.prompt ?? '', /Found 812/)
})

test('a chat is done before it could move: a message that waits for its sub-agent still goes', async () => {
  const { s, main, spec, says, own } = await scene()
  await says('Next')
  await doneBeforeMove(s, main)
  await s.done(spec)
  await calm(s)
  assert.equal((await own()).at(-1)!.message, 'Next')
})
