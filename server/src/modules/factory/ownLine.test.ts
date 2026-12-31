import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, WaitingAnswer } from '../../../../shared/index.ts'
import { CLOSES } from './testing/agent.ts'
import { setupDeliveries } from './testing/deliveries.ts'

type Said = Partial<WaitingAnswer> & { run?: { id: string }; waiting?: WaitingAnswer; error?: { code: string } }

async function chat() {
  const t = await setupDeliveries()
  let n = 0
  const post = async (path: string, body: object = {}) => {
    const { status, body: said } = await t.call<Said>(t.person, 'POST', path, body)
    return { status, ...said }
  }
  const ask = (more: object = {}) => post('/runs', { requestId: `page-${++n}`, sessionId: 'chat', message: `Message ${n}`, agent: 'claude', model: 'haiku', machineId: t.desk.machineId, projectId: 'portal', factory: { record: t.requirement.id }, waits: true, ...more })
  const session = async () => (await t.records.get(t.person.accountId, 'agentSessions', 'chat'))?.data as unknown as AgentSession
  const line = async () => ((await session()).line ?? []).map(({ state, reason }) => [state, reason])
  const turns = async () => (await session()).runs.length
  const drain = () => t.platform.outbox.drain()
  const { run } = await ask()
  const spec = (await t.desk.claim([], CLOSES)).find(({ id }) => id === run?.id)
  assert.ok(spec)
  const { waiting } = await ask()
  assert.ok(waiting)
  const ends = async () => {
    await t.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-1', model: 'haiku' }, { seq: 2, type: 'done', text: 'Done.', files: [] }])
    await drain()
  }
  return { t, post, ask, line, turns, drain, ends, id: waiting.id }
}

test('while the factory is off a waiting message of its chat is refused with that reason, and starts with Send after it is on', async () => {
  const { t, post, ask, line, turns, drain, ends, id } = await chat()
  await t.turn(t.person, false)
  const { status, error } = await ask()
  assert.deepEqual([status, error?.code], [403, 'factory_off'])
  await ends()
  assert.deepEqual([await turns(), await line()], [1, [['refused', 'factory_off']]])
  await post(`/runs/waiting/${id}/send`)
  await drain()
  assert.deepEqual([await turns(), await line()], [1, [['refused', 'factory_off']]])
  await t.turn(t.person, true)
  await post(`/runs/waiting/${id}/send`)
  await drain()
  assert.deepEqual([await turns(), await line()], [2, []])
})

test('a waiting message of a factory chat can be removed while the factory is off', async () => {
  const { t, post, line, turns, ends, id } = await chat()
  await t.turn(t.person, false)
  const { status, state } = await post(`/runs/waiting/${id}/remove`)
  assert.deepEqual([status, state], [200, 'removed'])
  await ends()
  assert.deepEqual([await turns(), await line()], [1, []])
})
