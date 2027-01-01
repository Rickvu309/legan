import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkOrder } from '../../../../shared/index.ts'
import { setup } from './testing/bench.ts'

test('the browser makes phases and comments, but never makes a test case or writes a suggestion', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const put = (collection: string, id: string, data = {}) => t.sync(an, { mutationId: `m-${collection}`, collection, id, op: 'put', data: { project: 'portal', ...data } })
  assert.equal((await put('factoryPhases', 'phase-1'))?.status, 'applied')
  assert.equal((await put('factoryComments', 'comment-1', { on: { kind: 'requirement', id: requirement.id } }))?.status, 'applied')
  assert.equal((await put('testCases', 'made-up'))?.status, 'refused')
  assert.equal((await put('factorySuggestions', 'made-up'))?.status, 'refused')
})

test('a work order can start without a blueprint, takes an approved one later, and can’t be marked ready before that', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const { body: { workOrder } } = await t.call<{ workOrder: WorkOrder }>(an, 'POST', '/factory/work-orders', {
    requestId: 'w1', project: 'portal', title: 'Fix the late reminder', type: 'fix', priority: 'high', repository: 'github.com/kestrel/portal',
    body: [{ id: 'b1', type: 'p', text: 'It went out a day late.' }], criteria: [{ id: 'c1', text: 'It goes out on time.' }],
  })
  assert.deepEqual([workOrder.key, workOrder.pins, workOrder.type, workOrder.priority, workOrder.stage], ['WO-1', null, 'fix', 'high', 'draft'])
  const early = await t.call(an, 'POST', `/factory/work-orders/${workOrder.id}/ready`, { requestId: 'ready-1' })
  assert.deepEqual([early.status, early.body.error?.code], [422, 'pins_required'])
  const requirement = await t.requirement(an)
  const blueprint = await t.blueprint(an, [requirement.id])
  await t.approve(an, blueprint.id)
  const pinned = await t.call<{ workOrder: WorkOrder }>(an, 'POST', `/factory/work-orders/${workOrder.id}/pins`, { requestId: 'pin-1', blueprint: blueprint.id, revision: 1 })
  assert.deepEqual(pinned.body.workOrder.pins?.blueprint, { id: blueprint.id, revision: 1 })
  const ready = await t.call<{ workOrder: WorkOrder }>(an, 'POST', `/factory/work-orders/${workOrder.id}/ready`, { requestId: 'ready-2' })
  assert.equal(ready.body.workOrder.stage, 'ready')
})
