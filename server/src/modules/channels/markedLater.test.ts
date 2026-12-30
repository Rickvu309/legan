import assert from 'node:assert/strict'
import { test } from 'node:test'
import { untilItStarts } from './reply.ts'
import { CLAUDE, runner, setup, signIn } from './testing/support.ts'

test('work of Codex whose file turns out to be from someone else says that only Codex may do it, once no computer has Codex ready', async t => {
  const s = await setup(t, { router: false })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const agents = [{ id: 'codex', name: 'Codex', version: '0.177.3', model: 'gpt-5' }]
  const computer = await runner(s, accountId, agents)
  const plan = (outside: boolean) => s.files.put(accountId, { name: 'plan.txt', body: Buffer.from('The plan'), source: 'run', outside, idempotencyKey: 'plan' })
  const { id: fileId } = await plan(false)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'project', op: 'put', collection: 'projects', id: 'p-1', data: { name: 'Letters', status: 'active', files: [{ id: fileId, fileId, name: 'plan.txt', usedByLegan: true }] } as never }])
  const { id } = await s.runs.start(accountId, { startedBy: accountId, sessionId: 'ses-1', agent: 'codex', title: 'Letters', message: 'Sum up the plan', projectId: 'p-1' })
  const seen = async () => (await s.runs.get(accountId, id))!
  assert.deepEqual([(await seen()).state, (await seen()).mode], ['queued', 'work'])
  await plan(true)
  assert.deepEqual(await computer.claim(), [])
  assert.deepEqual([(await seen()).state, (await seen()).mode], ['queued', 'outside'])
  agents.splice(0, 1, CLAUDE)
  assert.deepEqual(await computer.claim(), [])
  s.platform.clock.advance(5_000)
  for (let look = 0; look < 5; look++) await s.runs.sweep()
  const waiting = await seen()
  assert.deepEqual([waiting.state, waiting.agent, waiting.queuedCause], ['queued', 'codex', 'agent_not_ready'])
  const why = 'Only Codex may do this work for now, because it includes a file or text from someone else.'
  assert.equal(waiting.queuedReason, `No online computer has Codex ready. ${why} Set it up on one, and the work begins.`)
  assert.equal(untilItStarts(waiting), `Codex is not ready on any online computer. ${why} Set it up on a computer, and the work starts by itself.`)
})
