import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Feedback, WorkOrder } from '../../../../shared/index.ts'
import { BODY, CRITERIA } from './testing/bench.ts'
import { REPO, REPOS, setupBuilds } from './testing/builds.ts'

async function ready() {
  const t = await setupBuilds({ repository: null })
  let n = 0
  const order = async (extra: Record<string, unknown> = {}) =>
    (await t.call<{ workOrder: WorkOrder }>(t.person, 'POST', '/factory/work-orders', { requestId: `new-${++n}`, project: 'portal', title: 'Bigger button', body: BODY, ...extra })).body.workOrder
  const secondBlueprint = async () => {
    const made = await t.makeBlueprint(t.person, [t.requirement.id], { requestId: 'b2', title: 'Another' })
    await t.approve(t.person, made.id, 'a2')
    return made
  }
  return { ...t, make: order, secondBlueprint }
}

test('a new work order takes the only approved blueprint and the only repository', async () => {
  const t = await ready()
  await t.makeBlueprint(t.person, [t.requirement.id], { requestId: 'b-draft', title: 'Not approved' })
  const made = await t.make()
  assert.deepEqual([made.pins?.blueprint.id, made.repository, made.stage], [t.blueprint.id, REPO, 'draft'])
  assert.equal((await t.order()).repository, REPO)
})

test('saying there is no blueprint leaves it without one', async () => {
  const t = await ready()
  assert.equal((await t.make({ blueprint: null })).pins, null)
})

test('with two approved blueprints none is guessed, and an archived one doesn’t count', async () => {
  const t = await ready()
  const second = await t.secondBlueprint()
  assert.equal((await t.make()).pins, null)
  await t.sync(t.person, { mutationId: 'archive', collection: 'blueprints', id: second.id, op: 'patch', data: { archivedAt: '2027-01-02T00:00:00.000Z' } })
  assert.equal((await t.make()).pins?.blueprint.id, t.blueprint.id)
})

test('with two repositories none is guessed, until one was chosen for this project', async () => {
  const other = 'github.com/kestrel/site'
  const t = await setupBuilds({ repository: null })
  await t.desk.claim([], { repos: [...REPOS, { ...REPOS[0]!, key: other, name: 'site' }] })
  const make = async (requestId: string, extra: Record<string, unknown> = {}) =>
    (await t.call<{ workOrder: WorkOrder }>(t.person, 'POST', '/factory/work-orders', { requestId, project: 'portal', title: 'Bigger button', body: BODY, ...extra })).body.workOrder
  await t.sync(t.person, { mutationId: 'unset', collection: 'workOrders', id: t.id, op: 'patch', data: { repository: null } })
  assert.equal((await make('n1')).repository, null)
  await make('n2', { repository: other })
  assert.equal((await make('n3')).repository, other)
})

test('feedback makes a work order with the same fields filled in, one step from ready', async () => {
  const t = await ready()
  const { feedback } = (await t.call<{ feedback: Feedback }>(t.person, 'POST', '/factory/feedback', { requestId: 'f1', project: 'portal', title: 'Button looks small', text: 'On my phone the button looks small.' })).body
  const { workOrder } = (await t.call<{ workOrder: WorkOrder }>(t.person, 'POST', '/factory/feedback/work', { requestId: 'w1f', project: 'portal', from: { kind: 'feedback', id: feedback.id }, make: 'workOrder', title: feedback.title })).body
  assert.deepEqual([workOrder.pins?.blueprint.id, workOrder.repository, workOrder.criteria], [t.blueprint.id, REPO, []])
  await t.sync(t.person, { mutationId: 'criterion', collection: 'workOrders', id: workOrder.id, op: 'patch', data: { criteria: CRITERIA } })
  assert.equal((await t.call<{ workOrder: WorkOrder }>(t.person, 'POST', `/factory/work-orders/${workOrder.id}/ready`, { requestId: 'go' })).body.workOrder.stage, 'ready')
})
