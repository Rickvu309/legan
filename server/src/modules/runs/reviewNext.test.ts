import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { BOTH_ACCOUNTS, outsideBench, reachOf } from './testing/grokOutside.ts'
import { SHARED } from './testing/router.ts'

const agent = { id: 'grant-helper', name: 'Helper' }
const writtenBy = { by: 'connection', agent } as const

test('probe: an answer that is prepared again keeps the writer and has no web', async () => {
  const s = await outsideBench('claude')
  const me = s.person.accountId
  await s.write('documents', 'DOC', { title: 'D', body: [{ type: 'p', text: 'Draft' }] })
  const task = await s.given({ sessionId: 'task', message: 'Plan' })
  await s.finish(s.desk, task.id, task.leaseToken, { type: 'question', text: 'Which floor?' })
  const next = await s.runs.answer(me, task.id as RunId, { startedBy: me, text: 'The third', sources: ['DOC'], writtenBy })
  await s.records.mutate(me, 'browser', [{ mutationId: 'gone', collection: 'documents', id: 'DOC', op: 'delete' }])
  for (let i = 0; i < 3; i++) await s.beat()
  const run = await s.run(next.id)
  const { rows: [row] } = await s.platform.db.query<{ prompt: string }>('select prompt from runs_runs where id = $1', [next.id])
  assert.deepEqual([run.state, run.mode, run.web, run.writtenBy], ['running', 'outside', false, writtenBy])
  assert.match(row!.prompt, /has since been deleted/)
  assert.match(row!.prompt, /connected to Legan wrote the answer/)
})

test('probe: an answer that moves to another computer has no web there, nor has the next message, until the person allows it again', async () => {
  const s = await outsideBench('claude')
  const me = s.person.accountId
  const reader = { workspace: me, person: me }
  const laptop = await s.computer('Laptop')
  await s.issue('MAIL', { outside: true })
  await s.records.allowWeb(reader, 'MAIL', { requestId: 'allow', allowed: true })
  s.platform.clock.advance(1000)
  const task = await s.given({ sessionId: 'task', issueId: 'MAIL', message: 'Plan' })
  assert.deepEqual(reachOf(task), ['outside', true], 'control')
  await s.finish(s.desk, task.id, task.leaseToken, { type: 'question', text: 'Which floor?' })
  const answer = await s.runs.answer(me, task.id, { startedBy: me, text: 'Words of the agent', writtenBy })
  const spec = (await s.beat()).find(({ id }) => id === answer.id)
  assert.ok(spec)
  assert.deepEqual(reachOf(spec), ['outside', false], 'control')
  await s.beat(laptop)
  const asked = await s.post(`/api/runs/${answer.id}/move`, { pick: { source: SHARED, machine: laptop.machineId } })
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  await s.report(s.desk.token, answer.id, spec.leaseToken, [{ seq: 1, type: 'stopped' }])
  await s.outbox()
  const moved = (await s.poll(laptop, BOTH_ACCOUNTS)).flatMap(command => (command.type === 'run' ? [command.run] : []))[0]
  assert.ok(moved)
  assert.match(moved.prompt, /Words of the agent/)
  assert.match(moved.prompt, /This request moved here/, 'control')
  assert.deepEqual(reachOf(moved), ['outside', false])
  await s.finish(laptop, moved.id, moved.leaseToken)
  const on = async () => {
    const { mode, web } = await s.startNamed({ sessionId: 'task', issueId: 'MAIL', message: 'Go on' })
    return [mode, web]
  }
  assert.deepEqual(await on(), ['outside', false])
})
