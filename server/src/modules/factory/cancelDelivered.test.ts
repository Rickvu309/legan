import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkOrder } from '../../../../shared/index.ts'
import type { RunId } from '../../platform/index.ts'
import { pullRequest, setupDeliveries } from './testing/deliveries.ts'

async function setup() {
  const t = await setupDeliveries()
  const cancel = () => t.call<{ workOrder: WorkOrder }>(t.person, 'POST', `/factory/work-orders/${t.id}/cancel`, { requestId: 'cancel' })
  const kept = async () => ({ order: await t.order(), delivery: await t.delivery() })
  const run = async (id: string) => {
    const found = await t.runs.get(t.person.accountId, id as RunId)
    return [found?.state, found?.stopRequested]
  }
  return { ...t, cancel, kept, run }
}

test('a work order can’t be canceled while its delivery runs, and the delivery goes on to its end', async () => {
  const t = await setup()
  await t.deliver('d1')
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'started' }])
  const before = await t.kept()
  assert.deepEqual([before.order.stage, before.delivery?.run, await t.run(run.id)], ['delivering', run.id, ['running', false]])
  const { status, body } = await t.settle(t.cancel())
  assert.deepEqual([status, body.error?.code], [409, 'work_order_delivering'])
  assert.deepEqual(await t.kept(), before)
  assert.deepEqual(await t.run(run.id), ['running', false])
  await t.desk.report(run, [{ seq: 2, type: 'done', text: 'Open.', pullRequest: pullRequest() }])
  const after = await t.kept()
  assert.deepEqual([after.order.stage, after.delivery?.state], ['delivered', 'delivered'])
})

test('a delivered work order can’t be canceled, and keeps its stage and its delivery', async () => {
  const t = await setup()
  await t.deliverAs('d1')
  const before = await t.kept()
  assert.deepEqual([before.order.stage, before.delivery?.state], ['delivered', 'delivered'])
  const { status, body } = await t.settle(t.cancel())
  assert.deepEqual([status, body.error?.code], [409, 'work_order_delivered'])
  assert.deepEqual(await t.kept(), before)
})

test('an accepted work order that isn’t delivered can be canceled', async () => {
  const t = await setup()
  assert.equal((await t.order()).stage, 'accepted')
  const { status, body } = await t.settle(t.cancel())
  assert.deepEqual([status, body.workOrder.stage, (await t.order()).stage], [200, 'canceled', 'canceled'])
})
