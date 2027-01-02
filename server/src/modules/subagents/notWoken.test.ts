import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { bench, turn, type Bench } from './testing/bench.ts'
import { family } from './testing/turns.ts'

for (const { name, act } of [
  { name: 'was stopped', act: async (s: Bench, main: { id: string }) => { await s.runs.stop(s.me, main.id as RunId) } },
  { name: 'was stopped after its turn, with stopAll', act: async (s: Bench, main: { id: string }, session: string) => { await s.done(main as never); await s.subagents.stopAll(s.me, s.me, session) } },
  { name: 'has sub-agents turned off', act: async (s: Bench, main: { id: string }) => { await s.settings(null, { subagents: { on: false } }); await s.done(main as never) } },
  { name: 'has the switch off', act: async (s: Bench, main: { id: string }) => { turn(s.platform, 'off'); await s.done(main as never) } },
  { name: 'was deleted', act: async (s: Bench, main: { id: string }, session: string) => { await s.done(main as never); await s.write('agentSessions', session, null) } },
]) test(`a main chat that ${name} is not woken`, async () => {
  const s = await bench()
  const { main, specs, session, wakes } = await family(s, 2)
  await s.done(specs[0]!, { text: 'Early.' })
  await act(s, main, session)
  await s.drain()
  await s.report(specs[1]!, [{ type: 'stopped' }])
  await s.drain()
  assert.deepEqual(await wakes(), [])
})

test('the main chat gives a finished sub-agent more work and goes on again when that is done; a message of the person to it wakes nobody', async () => {
  const s = await bench()
  const { main, subs, specs, wakes, turns } = await family(s, 1)
  await s.done(specs[0]!, { text: 'First answer.' })
  await s.done(main)
  await s.drain()
  const second = await s.works((await wakes())[0]!.id)
  const next = await s.started(second.id, { to: subs[0]!.session })
  await s.done(second)
  await s.done(await s.works(next.run), { text: 'Second answer.' })
  await s.drain()
  const third = (await wakes())[1]
  assert.match(third!.prompt, /Second answer\./)
  await s.done(await s.works(third!.id))
  const own = await s.runs.start(s.me, { sessionId: subs[0]!.session, requestId: 'own-1', message: 'One more thing', startedBy: s.me })
  await s.done(await s.works(own.id), { text: 'Answer to the person.' })
  await s.drain()
  assert.equal((await wakes()).length, 2)
  const session = (await s.run(main.id)).sessionId
  await s.runs.start(s.me, { sessionId: session, requestId: 'own-2', message: 'What did it say?', startedBy: s.me })
  assert.match((await turns()).at(-1)!.prompt, /Answer to the person\./)
})
