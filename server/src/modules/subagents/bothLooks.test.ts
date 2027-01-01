import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asker, asksOf, leaves, office, oldChat, question } from './testing/asks.ts'
import { PROGRAMS } from './testing/bench.ts'

for (const isDeskOn of [false, true]) test(`a question and two sub-agents at the 5 seconds, desk ${isDeskOn ? 'on' : 'silent'}`, async () => {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const laptop = await s.pair('Laptop')
  await s.poll(laptop, { agents: PROGRAMS })
  const a = await s.started(main.id)
  const sent = question(s, main, 'chat-prices00', 'What does it cost?')
  while (!(await asksOf(s, main)).length) await new Promise(done => setTimeout(done, 10))
  const taken = await s.poll(s.desk, { running: [main.id] })
  const copy = taken.find(one => one.sessionId.startsWith('ask-'))
  assert.ok(copy)
  await leaves(sent)
  await s.drain()
  const aAt = await s.run(a.run)
  const b = await s.started(main.id)
  s.platform.clock.advance(1000)
  if (isDeskOn) for (const spec of taken) await s.report(spec, [])
  s.platform.clock.advance(5000)
  await s.drain(); await s.drain()
  const got = await s.poll(laptop)
  await s.drain(); await s.drain()
  const asks = got.filter(one => one.sessionId.startsWith('ask-'))
  const [aNow, bNow] = [await s.run(a.run), await s.run(b.run)]
  assert.equal(asks.length, isDeskOn ? 0 : 1)
  assert.deepEqual((await asksOf(s, main)).map(one => one.tries), [isDeskOn ? 1 : 2])
  if (aAt.state === 'running') assert.deepEqual([aNow.state, aNow.machineId], ['running', aAt.machineId])
  assert.deepEqual([bNow.state, bNow.machineId], ['running', laptop.machineId])
  assert.equal(got.filter(one => one.id === b.run).length, 1)
})
