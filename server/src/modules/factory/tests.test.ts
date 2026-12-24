import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PullRequest, TestCase, TestResult, TestRun, WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../shared/index.ts'
import { comesToNothing } from './fix.ts'
import { setup } from './testing/bench.ts'
import { setupOrders } from './testing/orders.ts'

const STEPS = [{ id: 's1', action: 'Pay the invoice.', expected: 'It shows as paid.' }, { id: 's2', action: 'Run the job.', expected: 'No email goes out.' }]

async function bench() {
  const t = await setup()
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const input = { project: 'portal', title: 'A paid invoice gets no reminder', preconditions: 'One invoice due in three days.', requirement: requirement.id, criterion: 'c1', steps: STEPS }
  const testCase = async (requestId: string, extra = {}) => (await t.call<{ testCase: TestCase }>(an, 'POST', '/factory/test-cases', { requestId, ...input, ...extra })).body.testCase
  const first = await testCase('c1')
  const second = await testCase('c2', { title: 'A void invoice gets no reminder' })
  const { body: { testRun } } = await t.call<{ testRun: TestRun }>(an, 'POST', '/factory/test-runs', { requestId: 'r1', project: 'portal', title: 'Release 1', cases: [first.id, second.id] })
  const record = (id: string, of: TestCase, status: string, extra = {}) => t.sync(an, {
    mutationId: `m-${id}`, collection: 'testResults', id, op: 'put',
    data: { id, project: 'portal', run: testRun.id, case: of.id, status, step: null, note: '', files: [], tested: { title: of.title, preconditions: of.preconditions, steps: of.steps }, recordedAt: '2027-01-10T08:00:00.000Z', ...extra },
  })
  const fix = (id: string, requestId: string, extra = {}) => t.call<{ workOrder: WorkOrder; testResult: TestResult }>(an, 'POST', `/factory/test-results/${id}/fix`, { requestId, ...extra })
  return { t, an, requirement, testCase, first, second, testRun, record, fix }
}

test('test cases and test runs get their own keys, once per request, and a run starts with no results', async () => {
  const { testCase, first, second, testRun, t, an } = await bench()
  assert.equal((await testCase('c1')).id, first.id)
  assert.deepEqual([first.key, second.key, first.steps.length, testRun.key, testRun.cases], ['TC-1', 'TC-2', 2, 'TR-1', [first.id, second.id]])
  assert.equal(await t.record(an, 'testResults', 'x'), undefined)
})

test('a link to a requirement of another project is refused', async () => {
  const { t, an, requirement } = await bench()
  await t.sync(an, { mutationId: 'p2', collection: 'projects', id: 'shop', op: 'put', data: { id: 'shop', name: 'Shop' } })
  const refused = await t.call(an, 'POST', '/factory/test-cases', { requestId: 'c9', project: 'shop', title: 'x', requirement: requirement.id })
  assert.deepEqual([refused.status, refused.body.error?.code], [422, 'link_not_found'])
})

test('two tabs that record results in one run at the same moment both keep theirs, also for the same case', async () => {
  const { t, an, first, second, record } = await bench()
  const answers = await Promise.all([record('one', first, 'passed'), record('two', second, 'failed'), record('three', first, 'blocked')])
  assert.deepEqual(answers.map(one => one?.status), ['applied', 'applied', 'applied'])
  const kept = await Promise.all(['one', 'two', 'three'].map(id => t.record(an, 'testResults', id)))
  assert.deepEqual(kept.map(one => one?.data?.['status']), ['passed', 'failed', 'blocked'])
})

test('two devices with clocks eleven years apart: the server’s time orders their results, and the browser can’t write it or who recorded them', async () => {
  const { t, an, first, record } = await bench()
  const sent = await record('one', first, 'failed', { recordedAt: '2031-01-01T00:00:00.000Z' })
  await record('two', first, 'passed', { recordedAt: '2020-01-01T00:00:00.000Z', after: ['one'] })
  const [one, two] = await Promise.all(['one', 'two'].map(async id => String((await t.record(an, 'testResults', id))?.data?.['at'])))
  assert.ok(one! <= two! && one!.startsWith(new Date(t.platform.clock.now()).toISOString().slice(0, 4)))
  assert.equal(sent?.status === 'applied' && sent.record.data?.['at'], one)
  assert.equal((await record('three', first, 'passed', { at: '2040-01-01T00:00:00.000Z' }))?.status, 'refused')
  assert.equal((await record('four', first, 'passed', { by: 'someone-else' }))?.status, 'refused')
  assert.equal((await t.sync(an, { mutationId: 'later', collection: 'testResults', id: 'one', op: 'patch', data: { at: '2040-01-01T00:00:00.000Z' } }))?.status, 'refused')
})

test('a failed result makes one fix with the case, the steps and the evidence in it, linked both ways, however many tabs ask', async () => {
  const { t, an, first, record, fix } = await bench()
  await record('one', first, 'failed', { step: 's2', note: 'The client still got the email.', files: [{ fileId: 'file_1', name: 'inbox.png', size: 10 }] })
  const [a, b] = await Promise.all([fix('one', 'f1', { repository: 'github.com/kestrel/portal' }), fix('one', 'f2')])
  assert.equal(a.body.workOrder.id, b.body.workOrder.id)
  const { workOrder } = a.body
  assert.deepEqual([workOrder.key, workOrder.type, workOrder.stage, workOrder.pins, workOrder.title], ['WO-1', 'fix', 'draft', null, 'Fix: A paid invoice gets no reminder'])
  assert.deepEqual(workOrder.criteria.map(one => one.text), ['A client gets one reminder three days before the deadline.', 'No email goes out.'])
  const words = workOrder.body.map(block => 'text' in block ? block.text : '').join('\n')
  for (const part of ['TC-1 failed in TR-1 Release 1 at step 2.', 'The client still got the email.', 'Pay the invoice.', 'It failed here.', 'inbox.png']) assert.ok(words.includes(part), part)
  assert.equal((await t.record(an, 'testResults', 'one'))?.data?.['workOrder'], workOrder.id)
})

test('a fix takes the one approved blueprint of the requirement it breaks, and can be marked ready at once', async () => {
  const { t, an, requirement, first, record, fix } = await bench()
  const blueprint = await t.blueprint(an, [requirement.id])
  await t.approve(an, blueprint.id)
  await record('one', first, 'failed')
  const { body: { workOrder } } = await fix('one', 'f1', { repository: 'github.com/kestrel/portal' })
  assert.deepEqual([workOrder.pins?.blueprint, workOrder.pins?.requirements], [{ id: blueprint.id, revision: 1 }, [{ id: requirement.id, revision: 1 }]])
  const ready = await t.call<{ workOrder: WorkOrder }>(an, 'POST', `/factory/work-orders/${workOrder.id}/ready`, { requestId: 'go' })
  assert.equal(ready.body.workOrder.stage, 'ready')
})

test('a fix guesses no blueprint: none when none is approved for the requirement, and none when there are two', async () => {
  const { t, an, requirement, first, second, record, fix } = await bench()
  const draft = await t.blueprint(an, [requirement.id])
  const other = await t.requirement(an, { requestId: 'r2', title: 'Another thing' })
  const elsewhere = await t.blueprint(an, [other.id], { requestId: 'b2', title: 'Another job' })
  await t.approve(an, elsewhere.id, 'a2')
  await record('one', first, 'failed')
  assert.equal((await fix('one', 'f1')).body.workOrder.pins, null)
  const next = await t.blueprint(an, [requirement.id], { requestId: 'b3', title: 'A second way' })
  await t.approve(an, draft.id, 'a3')
  await t.approve(an, next.id, 'a4')
  await record('two', second, 'failed')
  assert.equal((await fix('two', 'f2')).body.workOrder.pins, null)
  await t.sync(an, { mutationId: 'gone', collection: 'blueprints', id: next.id, op: 'patch', data: { archivedAt: '2027-01-01T00:00:00.000Z' } })
  await record('three', second, 'failed')
  assert.equal((await fix('three', 'f3')).body.workOrder.pins?.blueprint.id, draft.id)
})

test('only a failed result gets a fix, an existing work order can be linked instead, and the browser can’t write the link', async () => {
  const { an, t, first, second, record, fix } = await bench()
  await record('one', first, 'passed')
  await record('two', first, 'failed')
  await record('three', second, 'failed')
  const refused = await fix('one', 'f1')
  assert.deepEqual([refused.status, refused.body.error?.code], [422, 'result_not_failed'])
  const made = await fix('two', 'f2')
  const linked = await fix('three', 'f3', { workOrder: made.body.workOrder.id })
  assert.equal(linked.body.testResult.workOrder, made.body.workOrder.id)
  const byHand = await t.sync(an, { mutationId: 'hand', collection: 'testResults', id: 'two', op: 'patch', data: { workOrder: 'other' } })
  assert.equal(byHand?.status, 'refused')
})

const AT = '2027-01-10T08:00:00.000Z'

async function delivered() {
  const t = await setupOrders()
  const an = await t.person('an@example.com')
  const { requirement, blueprint } = await t.workOrder(an)
  const repository = 'github.com/kestrel/client-portal'
  const save = (fact: Parameters<typeof t.orders.record>[2]) => t.inTx(tx => t.orders.record(tx, an.accountId, fact))
  const deliver = async (n: number, state: PullRequest['state'], of = blueprint.id): Promise<string> => {
    const { body: { workOrder: { id } } } = await t.call<{ workOrder: WorkOrder }>(an, 'POST', '/factory/work-orders', {
      requestId: `order-${n}`, project: 'portal', blueprint: of, title: `Part ${n}`, body: [{ id: 'b1', type: 'p', text: 'Build it.' }], criteria: [{ id: 'c1', text: 'It works.' }], repository,
    })
    await t.act(an, id, 'ready')
    const { order, title, outOfScope, criteria, pins } = await t.inTx(tx => t.orders.startAttempt(tx, an.accountId, id))
    const attempt: WorkAttempt = {
      id: `att-${n}`, order: order.id, project: order.project, n: 1, run: `run-${n}`, session: `wo-${id}`, state: 'done', title, outOfScope, criteria, pins, repository,
      target: { machine: 'm1', machineName: 'Studio', account: 'a1', accountLabel: 'Claude', accountMachine: 'm1', accountMachineName: 'Studio', agent: 'claude', model: null },
      checks: [], feedback: [], builtOn: null, evidence: null, summary: null, error: null, reason: null, review: null, startedAt: AT, endedAt: AT,
    }
    const review: WorkReview = { id: `rev-${n}`, order: id, attempt: attempt.id, n: 1, decision: 'accepted', findings: [], note: '', criteria: [], unproved: [], proposal: null, guidance: null, at: AT, by: 'me' }
    const delivery: WorkDelivery = {
      id: `del-${n}`, order: id, attempt: attempt.id, n: 1, run: `run-d${n}`, state: 'delivered', repository, branch: `legan/${n}`, head: 'abc', error: null, reason: null, startedAt: AT, endedAt: AT,
      pullRequest: { url: `https://${repository}/pull/${n}`, number: n, title: '', branch: `legan/${n}`, head: 'abc', state, seenAt: AT },
    }
    await save({ attempt })
    await save({ review })
    assert.equal((await save({ delivery })).stage, state === 'closed' ? 'closed' : 'delivered')
    return id
  }
  const fix = async (): Promise<WorkOrder> => {
    const { body: { testCase } } = await t.call<{ testCase: TestCase }>(an, 'POST', '/factory/test-cases', { requestId: 'case', project: 'portal', title: 'It works', requirement: requirement.id })
    const { body: { testRun } } = await t.call<{ testRun: TestRun }>(an, 'POST', '/factory/test-runs', { requestId: 'run', project: 'portal', title: 'Release 1', cases: [testCase.id] })
    const tested = { title: testCase.title, preconditions: '', steps: [] }
    await t.sync(an, { mutationId: 'failed', collection: 'testResults', id: 'failed', op: 'put', data: { id: 'failed', project: 'portal', run: testRun.id, case: testCase.id, status: 'failed', step: null, note: 'It fails.', files: [], tested, recordedAt: AT } })
    return (await t.call<{ workOrder: WorkOrder }>(an, 'POST', '/factory/test-results/failed/fix', { requestId: 'fix', repository })).body.workOrder
  }
  return { t, an, deliver, fix }
}

test('a fix waits for the delivered work it fixes while that pull request is open, and can still be marked ready', async () => {
  const { t, an, deliver, fix } = await delivered()
  const open = await deliver(57, 'open')
  const made = await fix()
  assert.deepEqual(made.blockedBy, [open])
  assert.equal((await t.act(an, made.id, 'ready')).body.workOrder.stage, 'ready')
})

test('a fix waits for every open pull request of its requirement, and for none that is merged or closed or that builds something else', async () => {
  const { t, an, deliver, fix } = await delivered()
  const first = await deliver(57, 'open')
  await deliver(58, 'merged')
  await deliver(59, 'closed')
  const second = await deliver(60, 'open')
  const other = await t.requirement(an, { requestId: 'other', title: 'Something else' })
  const elsewhere = await t.blueprint(an, [other.id], { requestId: 'other-blueprint', title: 'Another job' })
  await t.approve(an, elsewhere.id, 'other-approved')
  await deliver(61, 'open', elsewhere.id)
  assert.deepEqual((await fix()).blockedBy?.toSorted(), [first, second].toSorted())
})

test('a fix waits for nothing when the work it fixes is merged', async () => {
  const { deliver, fix } = await delivered()
  await deliver(57, 'merged')
  assert.deepEqual((await fix()).blockedBy, [])
})

test('a fix waits for nothing when nothing was delivered for its requirement', async () => {
  const { fix } = await delivered()
  assert.deepEqual((await fix()).blockedBy, [])
})

test('a failed test whose fix was canceled or closed without a merge gets a new one, and keeps a fix that is still going', async () => {
  const { t, an, first, record, fix } = await bench()
  await record('one', first, 'failed')
  const one = (await fix('one', 'f1')).body.workOrder
  assert.equal((await fix('one', 'f2')).body.workOrder.id, one.id)
  await t.call(an, 'POST', `/factory/work-orders/${one.id}/cancel`, { requestId: 'cancel' })
  const [a, b] = await Promise.all([fix('one', 'f3'), fix('one', 'f4')])
  assert.notEqual(a.body.workOrder.id, one.id)
  assert.equal(b.body.workOrder.id, a.body.workOrder.id)
  assert.equal((await t.record(an, 'testResults', 'one'))?.data?.['workOrder'], a.body.workOrder.id)
  assert.deepEqual((['closed', 'canceled', 'delivered', 'delivery_failed', 'failed'] as const).filter(stage => comesToNothing({ stage })), ['closed', 'canceled'])
})
