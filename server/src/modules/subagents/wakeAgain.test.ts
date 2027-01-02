import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loseMemory, markWaiting, turnsIn } from '../runs/testing/turns.ts'
import { LOST_MS } from './decide.ts'
import { bench } from './testing/bench.ts'
import { family, isWake } from './testing/turns.ts'

const count = (text: string, part: string) => text.split(part).length - 1

test('a wake-up that is replaced stops no sub-agent', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 3)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'No such file' }])
  await s.drain()
  await markWaiting(s.platform.db, (await wakes())[0]!.id, 'chosen_offline', 'Desk is offline.')
  await s.report(specs[1]!, [{ type: 'failed', error: 'No such page' }])
  await s.drain()
  await s.drain()
  assert.deepEqual((await wakes()).map(one => one.state), ['stopped', 'queued'])
  const still = await s.run(specs[2]!.id)
  assert.deepEqual([still.state, still.stopRequested], ['running', false])
})

test('a wake-up that waits for its computer is replaced when more is ready, so it is still one turn with everything', async () => {
  const s = await bench()
  const { main, specs, turns, wakes, write } = await family(s, 2)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'No such file' }])
  await s.drain()
  const [first] = await wakes()
  await markWaiting(s.platform.db, first!.id, 'chosen_offline', 'Desk is offline.')
  await s.done(specs[1]!, { text: 'Two is ready.' })
  await s.drain()
  const [gone, second, ...rest] = await wakes()
  assert.deepEqual([gone!.state, gone!.reason, second!.state, rest.length], ['stopped', 'withdrawn', 'queued', 0])
  for (const words of ['No such file', 'Two is ready.']) assert.equal(count(second!.prompt, words), 1, words)
  await markWaiting(s.platform.db, second!.id, 'chosen_offline', 'Desk is offline.')
  const own = await write('Forget the rest, what about part 2?')
  const last = (await turns()).at(-1)!
  assert.deepEqual([last.id, last.message, (await wakes()).map(one => one.reason)], [own.id, 'Forget the rest, what about part 2?', ['withdrawn', 'withdrawn']])
  for (const words of ['No such file', 'Two is ready.']) assert.equal(count(last.prompt, words), 1, words)
  assert.doesNotMatch(last.prompt, /cancelled|Go on with the person’s last request/)
  await s.done(await s.works(own.id))
  await s.drain()
  assert.equal((await wakes()).length, 2)
})

test('results of a wake-up that failed come again with the next message, once', async () => {
  const s = await bench()
  const { main, specs, turns, wakes, write } = await family(s, 1)
  await s.done(main)
  await s.done(specs[0]!, { text: 'Not read yet.' })
  await s.drain()
  await s.report(await s.works((await wakes())[0]!.id), [{ type: 'failed', error: 'Broken' }])
  await s.drain()
  await loseMemory(s.platform.db)
  await write()
  assert.doesNotMatch((await turns()).at(-1)!.prompt, /You already had the answers/)
  const fresh = (await turns()).at(-1)!.prompt.split('About your sub-agents.').at(-1)!
  assert.equal(count(fresh, 'Not read yet.'), 1)
})

test('a waiting wake-up that is prepared again, because a document was deleted, keeps what it brings', async () => {
  const s = await bench()
  await s.write('documents', 'PLAN', { title: 'The plan', blocks: [{ id: 'b1', type: 'paragraph', text: 'Words of the plan' }] })
  const { main, specs, wakes } = await family(s, 1, { sources: ['PLAN'] })
  await s.done(main)
  await loseMemory(s.platform.db)
  await s.done(specs[0]!, { text: 'Kept words.' })
  await s.drain()
  const [before] = await wakes()
  assert.match(before!.prompt, /The plan/)
  await s.write('documents', 'PLAN', null)
  await s.drain()
  await s.poll(s.desk)
  const spec = await s.works(before!.id)
  assert.equal(count(spec.prompt, 'Kept words.'), 1)
  assert.doesNotMatch(spec.prompt, /The plan/)
})

for (const [away, hasBegun] of [[45_000, true], [110_000, true], [110_000, false]] as const) test(`a computer that is away for ${away / 1000} seconds, as for an update of the runner, ${hasBegun ? 'with work that had begun' : 'with work it had only taken'}, is told as nothing`, async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 1)
  await s.done(main)
  const [spec] = specs
  const says = async (seq: number, more: object) => assert.equal((await s.call(`/api/runner/runs/${spec!.id}/events`, s.desk.token, { leaseToken: spec!.leaseToken, events: [{ seq, ...more }] })).status, 200)
  if (hasBegun) await says(1, { type: 'started', sessionId: 'agent-1' })
  for (let gone = 0; gone < away; gone += 5000) {
    s.platform.clock.advance(5000)
    await s.runs.sweep()
    await s.drain()
  }
  assert.deepEqual(await wakes(), [])
  const [again] = await s.poll(s.desk, { running: hasBegun ? [spec!.id] : [] })
  if (hasBegun) await says(2, { type: 'text', text: 'Going on' })
  else await s.report(again!, [])
  for (let on = 0; on < 2 * LOST_MS; on += 20_000) {
    s.platform.clock.advance(20_000)
    if (hasBegun) await says(3 + on / 20_000, { type: 'text', text: 'Going on' })
    await s.poll(s.desk, { running: [spec!.id] })
    await s.drain()
  }
  assert.deepEqual(await wakes(), [])
})

test('with “each” the main chat goes on after every one', async () => {
  const s = await bench()
  const main = await s.main()
  const subs = [await s.started(main.id, { title: 'One', each: true }), await s.started(main.id, { title: 'Two', each: true })]
  const session = (await s.run(main.id)).sessionId
  const wakes = async () => (await turnsIn(s.platform.db, s.me, session)).filter(isWake)
  const specs = [await s.works(subs[0]!.run), await s.works(subs[1]!.run)]
  await s.done(main)
  for (const [i, spec] of specs.entries()) {
    await s.done(spec, { text: `Result ${i}.` })
    await s.drain()
    assert.equal((await wakes()).length, i + 1)
    await s.done(await s.works((await wakes())[i]!.id))
    await s.drain()
  }
  assert.equal((await wakes()).length, 2)
})

test('when the last sub-agent that works is deleted, the main chat goes on with the others', async () => {
  const s = await bench()
  const { main, specs, subs, wakes, session } = await family(s, 2)
  await s.done(main)
  await s.done(specs[0]!, { text: 'One.' })
  await s.write('agentSessions', subs[1]!.session, null)
  await s.drain()
  assert.match((await wakes())[0]!.prompt, /One\.[^]*was deleted by the person|was deleted by the person[^]*One\./)
  const rows = async () => (await s.platform.db.query('select 1 from subagents_told where main_session = $1', [session])).rowCount
  assert.equal(await rows(), 2)
  await s.write('agentSessions', session, null)
  await s.drain()
  assert.equal(await rows(), 0)
})
