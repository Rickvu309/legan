import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

const count = (text: string, part: string) => text.split(part).length - 1

test('a wake-up that Legan turns into its own question, after unfinished work the person agreed to, tells nothing: the results go with the person’s answer, once', async () => {
  const s = await bench()
  s.runs.material(async (_tx, { requestId }) => (requestId === 'agreed-1' ? { text: 'What Legan proposed: count the pages.', given: [] } : null))
  const { main, session, specs, turns, wakes } = await family(s, 2, { requestId: 'agreed-1' })
  await s.report(main, [{ type: 'failed', error: 'No network' }])
  for (const [i, spec] of specs.entries()) await s.done(spec, { text: `Result ${i}.` })
  await s.drain()
  assert.deepEqual(await s.poll(s.desk), [], 'no computer gets it')
  const [wake] = await wakes()
  const asks = await s.run(wake!.id)
  assert.equal(asks.state, 'waiting_input')
  assert.match(asks.question ?? '', /write the whole request in one sentence/)
  for (let pass = 0; pass < 3; pass++) {
    await s.drain()
    s.platform.clock.advance(20_000)
  }
  assert.equal((await wakes()).length, 1, 'it waits for the person')
  const waits = await s.subagents.waits(s.me, s.me, session)
  assert.deepEqual([waits?.goesOn, waits?.ready], ['after_your_answer', 2])
  const own = await s.runs.answer(s.me, wake!.id, { text: 'Count the pages of both offers', requestId: 'answer-1', startedBy: s.me })
  const { prompt } = (await turns()).at(-1)!
  for (const words of ['Result 0.', 'Result 1.']) assert.equal(count(prompt, words), 1, words)
  assert.doesNotMatch(prompt, /You already had the answers/)
  await s.done(await s.works(own.id))
  await s.drain()
  assert.equal((await wakes()).length, 1)
})
