import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupConnection } from './testing/connection.ts'

test('an order whose delivery failed waits in line and leaves it for good', async t => {
  const s = await setupConnection(t)
  s.register()
  const blocker = await s.add()
  await s.deliver('first')
  await s.desk.report(await s.claimed(), [{ seq: 1, type: 'failed', error: 'Refused.', reason: 'push_refused' }])
  const before = await s.stage(s.id)
  const linked = await s.handle.plan.linkWorkOrder(s.agent, s.id, { requestId: 'link', blockedBy: [blocker] }).then(() => 'linked', (error: Error) => error.message)
  const { press } = await s.builds.startMany(s.agent, { requestId: 'many', project: 'portal', orders: [s.id], pick: s.pick })
  await s.disconnect()
  await s.minuteLater()
  await s.look()
  const left = (await s.orderOf(s.id)).data
  const again = await s.post<{ workOrder: { line?: unknown } }>(`/factory/work-orders/${s.id}/leave-line`)
  assert.fail(`PROBE ${JSON.stringify({ before, linked, press, stage: left.stage, line: left.line, leave: again.status, lineAfter: (await s.orderOf(s.id)).data.line ?? null })}`)
})
