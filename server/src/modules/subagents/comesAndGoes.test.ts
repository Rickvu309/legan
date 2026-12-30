import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { markWaiting } from '../runs/testing/turns.ts'
import { bench, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

const awayAndBack = (s: Bench, spec: RunSpec) => {
  let seq = 0
  const say = async (event: object) => {
    const answer = await s.call(`/api/runner/runs/${spec.id}/events`, s.desk.token, { leaseToken: spec.leaseToken, events: [{ seq: ++seq, ...event }] })
    assert.equal(answer.status, 200)
    await s.drain()
  }
  const away = async () => {
    for (let i = 0; i < 40; i++) {
      s.platform.clock.advance(5000)
      await s.runs.sweep()
      await s.drain()
    }
    assert.equal((await s.run(spec.id)).state, 'lost')
  }
  return { say, away }
}

const lately = (prompt: string) => prompt.slice(prompt.lastIndexOf('About your sub-agents.'))

async function lostOften(times: number) {
  const s = await bench()
  const f = await family(s, 1)
  await s.done(f.main)
  const [spec] = f.specs
  const { say, away } = awayAndBack(s, spec!)
  const read = async () => {
    const wake = (await f.wakes()).find(({ state }) => state === 'queued')
    if (wake) await s.done(await s.works(wake.id))
    await s.drain()
  }
  await say({ type: 'started', sessionId: 'agent-1' })
  for (let i = 0; i < times; i++) {
    await away()
    await read()
    if (i < times - 1) await say({ type: 'text', text: 'Back.' })
  }
  const back = (event: object = { type: 'text', text: 'Back.' }) => say(event)
  return { s, ...f, back, read }
}

test('a computer that goes away 15 times during one work wakes the main chat twice, and the result wakes it once more', async () => {
  const { s, session, wakes, back } = await lostOften(15)
  assert.equal((await wakes()).length, 2)
  assert.equal((await s.subagents.waits(s.me, s.me, session))?.subagents[0]?.state, 'lost', 'the page still says it')
  await back()
  await back({ type: 'done', text: 'Found it.' })
  const all = await wakes()
  assert.equal(all.length, 3)
  assert.match(lately(all[2]!.prompt), /Found it\./)
})

for (const [name, event, says] of [
  ['a question', { type: 'question', text: 'Which year?' }, /Which year\?/],
  ['a failure', { type: 'failed', error: 'No such file' }, /No such file/],
] as const) test(`${name} wakes the main chat after any number of losses`, async () => {
  const { wakes, back } = await lostOften(3)
  await back()
  await back(event)
  const all = await wakes()
  assert.equal(all.length, 3)
  assert.match(lately(all[2]!.prompt), says)
})

test('a loss that wakes nobody is told with the next turn of the main chat', async () => {
  const s = await bench()
  const { main, specs, wakes, write } = await family(s, 1)
  await s.done(main)
  const { say, away } = awayAndBack(s, specs[0]!)
  await say({ type: 'started', sessionId: 'agent-1' })
  for (let i = 0; i < 3; i++) {
    await away()
    const wake = (await wakes()).find(({ state }) => state === 'queued')
    if (wake) await s.done(await s.works(wake.id))
    if (i < 2) await say({ type: 'text', text: 'Back.' })
  }
  assert.equal((await wakes()).length, 2)
  const { prompt } = await s.works((await write()).id)
  assert.match(lately(prompt), /lost/i)
})

test('a loss that is said again, because the turn with it had to be replaced, counts once', async () => {
  const s = await bench()
  const { main, specs, wakes } = await family(s, 2)
  await s.done(main)
  const [first, second] = [awayAndBack(s, specs[0]!), awayAndBack(s, specs[1]!)]
  for (const { say } of [first, second]) await say({ type: 'started', sessionId: 'agent-1' })
  await first.away()
  await markWaiting(s.platform.db, (await wakes())[0]!.id, 'chosen_offline', 'Desk is offline.')
  await second.say({ type: 'text', text: 'Back.' })
  await second.say({ type: 'failed', error: 'No such file' })
  const replaced = (await wakes()).at(-1)!
  assert.deepEqual((await wakes()).map(({ state }) => state), ['stopped', 'queued'])
  await s.done(await s.works(replaced.id))
  await first.say({ type: 'text', text: 'Back.' })
  await first.away()
  assert.equal((await wakes()).length, 3)
})
