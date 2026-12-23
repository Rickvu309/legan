import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Feedback, FeedbackTheme, TestCase, TestRun, WorkOrder } from '../../../../shared/index.ts'
import { setup } from './testing/bench.ts'

test('test cases, test runs, feedback and themes get their own keys, once per request', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const one = { requestId: 'c1', project: 'portal', title: 'A paid invoice gets no reminder', requirement: requirement.id, criterion: 'c1', steps: [{ id: 's1', action: 'Pay it', expected: 'No email' }] }
  const made = await t.call<{ testCase: TestCase }>(an, 'POST', '/factory/test-cases', one)
  const again = await t.call<{ testCase: TestCase }>(an, 'POST', '/factory/test-cases', one)
  assert.deepEqual([made.body.testCase.key, again.body.testCase.id, made.body.testCase.steps.length], ['TC-1', made.body.testCase.id, 1])
  const run = await t.call<{ testRun: TestRun }>(an, 'POST', '/factory/test-runs', { requestId: 'r1', project: 'portal', title: 'Release 1', cases: [made.body.testCase.id] })
  assert.deepEqual([run.body.testRun.key, run.body.testRun.results.map(r => [r.title, r.status])], ['TR-1', [['A paid invoice gets no reminder', 'untested']]])
  const theme = await t.call<{ theme: FeedbackTheme }>(an, 'POST', '/factory/themes', { requestId: 't1', project: 'portal', title: 'Reminders', type: 'request' })
  const said = await t.call<{ feedback: Feedback }>(an, 'POST', '/factory/feedback', { requestId: 'f1', project: 'portal', title: 'Nhắc trước hạn', theme: theme.body.theme.id })
  assert.deepEqual([theme.body.theme.key, said.body.feedback.key, said.body.feedback.status], ['THM-1', 'FB-1', 'new'])
})

test('a link to a record of another project is refused', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  await t.sync(an, { mutationId: 'p2', collection: 'projects', id: 'shop', op: 'put', data: { id: 'shop', name: 'Shop' } })
  const refused = await t.call(an, 'POST', '/factory/test-cases', { requestId: 'c1', project: 'shop', title: 'x', requirement: requirement.id })
  assert.deepEqual([refused.status, refused.body.error?.code], [422, 'link_not_found'])
})

test('the browser makes phases and comments, and edits a result, but never makes a test case or writes a suggestion', async () => {
  const t = await setup()
  const an = await t.person('an@example.com')
  const put = (collection: string, id: string) => t.sync(an, { mutationId: `m-${collection}`, collection, id, op: 'put', data: { project: 'portal' } })
  assert.equal((await put('factoryPhases', 'phase-1'))?.status, 'applied')
  assert.equal((await put('factoryComments', 'comment-1'))?.status, 'applied')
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
