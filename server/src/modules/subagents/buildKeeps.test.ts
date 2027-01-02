import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { oldChat } from './testing/asks.ts'
import { PROGRAMS } from './testing/bench.ts'
import { building } from './testing/builds.ts'
import { pageOf } from './testing/talks.ts'
import { give, TO } from './testing/work.ts'

async function beside() {
  const s = await building()
  await oldChat(s, TO)
  const order = await s.add()
  const before = await s.main()
  await s.report(before, [])
  const sub = await s.started(before.id)
  await give(s, before)
  await s.done(before)
  const main = await s.chat({ sessionId: before.sessionId })
  await s.says(main, 'start_build', { order: order.key })
  const goesOn = async () => {
    await s.drain()
    assert.doesNotMatch((await s.records.get(s.me, 'workAttempts', `${order.id}:1`))?.data?.['state'] as string, /stopp/)
    assert.deepEqual((await s.rows()).map(row => row.stopped_by), [null])
  }
  return { s, main, sub, goesOn }
}

test('Stop on a sub-agent of the chat leaves its builds alone', async () => {
  const { s, sub, goesOn } = await beside()
  const res = await s.app.request(`/api/subagents/chats/${sub.session}/stop`, { method: 'POST', headers: s.person.headers })
  assert.equal(res.status, 200)
  await s.drain()
  assert.match((await s.run(sub.run)).state, /stopp/)
  await goesOn()
})

test('Stop on a talk of the chat leaves its builds alone', async () => {
  const { s, main, goesOn } = await beside()
  const page = pageOf(s)
  const { id } = await page.talk(main.sessionId)
  assert.equal(await page.stop(main.sessionId, id), 1)
  await goesOn()
})

for (const [by, message, isChosen] of [['the person named', 'Build it with Opus', true], ['the agent chose', 'Build it', false]] as const) test(`a model that ${by} ${isChosen ? 'counts as chosen' : 'does not count as chosen'} for the build`, async () => {
  const s = await building()
  const order = await s.add()
  await s.says(await s.chat({ message }), 'start_build', { order: order.key, agent: 'Claude Code', model: 'claude-opus-5-6' })
  const view = await s.run(await s.runOf(order) as RunId)
  assert.deepEqual([view.requestedModel, !!view.choice?.modelChosen], ['claude-opus-5-6', isChosen])
})

test('a model that the person named and no computer has is refused with its name, and no other model builds', async () => {
  const s = await building()
  await s.poll(s.desk, { agents: PROGRAMS.map(one => ({ ...one, ...(one.id === 'codex' && { models: ['gpt-6-astra'] }) })) })
  const order = await s.add()
  const main = await s.chat({ message: 'Build it with GPT-6 Luna' })
  assert.match(await s.refuses(main, 'start_build', { order: order.key, agent: 'Codex', model: 'gpt-6-luna' }), /gpt-6-luna|GPT-6 Luna/)
  assert.deepEqual(await s.rows(), [])
  assert.equal(await s.runOf(order), undefined)
})
