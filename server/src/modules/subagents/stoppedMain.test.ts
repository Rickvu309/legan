import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markStopped } from '../runs/testing/turns.ts'
import { bench } from './testing/bench.ts'
import { lookerOf } from './testing/sideBySide.ts'
import { family } from './testing/turns.ts'

const count = (text: string, part: string) => text.split(part).length - 1

test('a computer that stops a turn of Legan by itself: the person hears it at once, no other turn starts, and every result comes with their next message, once', async () => {
  const s = await bench()
  const { main, session, specs, turns, wakes, write } = await family(s, 3)
  await s.done(main)
  await s.report(specs[0]!, [{ type: 'failed', error: 'No such file' }])
  await s.drain()
  const wake = await s.works((await wakes())[0]!.id)
  await s.done(specs[1]!, { text: 'Two is ready.' })
  await s.report(wake, [{ type: 'stopped' }])
  const notice = async () => (await s.records.list(s.me, 'inbox')).find(record => record.data?.['session'] === session)?.data
  assert.deepEqual([(await notice())?.['outcome'], (await notice())?.['read']], ['interrupted', false])
  await s.drain()
  assert.equal((await s.run(specs[2]!.id)).stopRequested, true, 'its sub-agent stops with it')
  await s.report(specs[2]!, [{ type: 'stopped' }])
  await s.drain()
  assert.equal((await wakes()).length, 1)
  const waits = await s.subagents.waits(s.me, s.me, session)
  assert.deepEqual([waits?.goesOn, waits?.ready], ['with_your_message', 2])
  await write('Go on, please')
  const { prompt } = (await turns()).at(-1)!
  const fresh = prompt.split('About your sub-agents.').at(-1)!
  for (const words of ['No such file', 'Two is ready.', 'was stopped together with this chat']) assert.equal(count(fresh, words), 1, words)
})

for (const state of ['stopped', 'done'] as const) test(`a chat that the person stopped on a server that doesn’t know sub-agents, with a turn that ended as ${state}, is not woken by one that went on`, async () => {
  const s = await bench()
  const { main, session, specs, turns, wakes, write } = await family(s, 2)
  await s.done(main)
  await markStopped(s.platform.db, main.id, state)
  await s.report(specs[0]!, [{ type: 'failed', error: 'No such file' }])
  await s.done(specs[1]!, { text: 'Went on.' })
  await s.drain()
  assert.deepEqual(await wakes(), [])
  assert.equal((await s.subagents.waits(s.me, s.me, session))?.goesOn, 'with_your_message')
  await write('Now go on')
  assert.match((await turns()).at(-1)!.prompt, /Went on\./)
})

test('a chat that was deleted on a server that doesn’t know sub-agents is not woken by one that went on', async () => {
  const s = await bench()
  const { main, session, specs, wakes } = await family(s, 1)
  await s.done(main)
  await s.drain()
  await s.write('agentSessions', session, null)
  await s.done(specs[0]!)
  await lookerOf(s)(s.me, session)
  assert.deepEqual(await wakes(), [])
})
