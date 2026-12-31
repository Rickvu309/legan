import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { turnsIn } from '../runs/testing/turns.ts'
import { bench } from './testing/bench.ts'
import { family, isWake } from './testing/turns.ts'

test('two chats, each with a sub-agent, all finish on a computer that does one thing at a time', async () => {
  const s = await bench()
  const size = await s.app.request(`/api/machines/${s.desk.machineId}/at-once`, { method: 'PUT', headers: s.person.headers, body: JSON.stringify({ atOnce: 1 }) })
  assert.ok(size.ok)
  const mains = new Set<string>()
  const sessions: string[] = []
  for (const name of ['one', 'two']) {
    const run = await s.runs.start(s.me, { sessionId: `chat-${name}`, requestId: `ask-${name}`, message: 'Compare them', startedBy: s.me, work: null, pick: { agent: 'claude', chosen: true } })
    mains.add(run.id)
    sessions.push(run.sessionId)
  }
  const order: string[] = []
  for (let pass = 0; pass < 20 && order.length < 6; pass++) {
    const specs = await s.poll(s.desk)
    assert.ok(specs.length <= 1, 'one at a time')
    for (const spec of specs) {
      if (mains.has(spec.id)) await s.started(spec.id)
      await s.done(spec)
      order.push(spec.id)
    }
    await s.drain()
    s.platform.clock.advance(1000)
  }
  for (const session of sessions) assert.deepEqual((await turnsIn(s.platform.db, s.me, session)).map(turn => [isWake(turn), turn.state]), [[false, 'done'], [true, 'done']])
  assert.equal(order.length, 6)
})

test('the page sees which sub-agents still work and what the main chat waits for', async t => {
  const s = await bench()
  const { main, session, specs, wakes } = await family(s, 3)
  const waits = () => s.subagents.waits(s.me, s.me, session)
  const states = async () => (await waits())!.subagents.map(one => one.state)
  assert.equal(await s.subagents.waits(s.me, s.me, 'another-chat'), null)
  assert.equal(await s.subagents.waits(s.me, newId('acct'), session), null, 'another person of the workspace')
  assert.deepEqual(await waits(), { subagents: specs.map((spec, i) => ({ session: spec.sessionId, name: `A${i + 1}`, title: `Part ${i + 1}`, state: 'works' })), ready: 0, goesOn: 'when_done', until: null })
  await s.done(main)
  await s.done(specs[0]!)
  await s.drain()
  assert.deepEqual([await states(), (await waits())!.ready], [['ended', 'works', 'works'], 1])
  await s.report(specs[1]!, [{ type: 'question', text: 'Which year?' }])
  assert.deepEqual(await states(), ['ended', 'asks_main', 'works'])
  await s.drain()
  await s.done(await s.works((await wakes())[0]!.id))
  await s.drain()
  assert.deepEqual(await states(), ['ended', 'asks_you', 'works'])
  const from = performance.now()
  await s.done(specs[2]!)
  await s.drain()
  t.diagnostic(JSON.stringify({ msFromLastEndToTurn: Math.round(performance.now() - from), wakes: (await wakes()).length }))
})
