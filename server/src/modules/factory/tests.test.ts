import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Module, Platform, Use } from '../../platform/index.ts'
import type { PullRequest, TestCase, TestResult, TestRun, WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../shared/index.ts'
import { workspace, type MutationResult, type Snapshot, type WorkspaceHandle } from '../workspace/index.ts'
import { comesToNothing } from './fix.ts'
import { factory } from './index.ts'
import { setup } from './testing/bench.ts'
import { setupOrders } from './testing/orders.ts'

const STEPS = [{ id: 's1', action: 'Pay the invoice.', expected: 'It shows as paid.' }, { id: 's2', action: 'Run the job.', expected: 'No email goes out.' }]

const old = (id: string, op: 'put' | 'patch' | 'delete', data?: object) => ({ mutationId: `old-${op}-${id}`, collection: 'testResults', id, op, ...(data && { data: { id, project: 'portal', ...data } }) })

const refusal = (one: MutationResult | undefined) => one?.status === 'refused' && one.reason

async function bench(module: Module<object> = factory) {
  const t = await setup(module)
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const input = { project: 'portal', title: 'A paid invoice gets no reminder', preconditions: 'One invoice due in three days.', requirement: requirement.id, criterion: 'c1', steps: STEPS }
  const testCase = async (requestId: string, extra = {}) => (await t.call<{ testCase: TestCase }>(an, 'POST', '/factory/test-cases', { requestId, ...input, ...extra })).body.testCase
  const first = await testCase('c1')
  const second = await testCase('c2', { title: 'A void invoice gets no reminder' })
  const { body: { testRun } } = await t.call<{ testRun: TestRun }>(an, 'POST', '/factory/test-runs', { requestId: 'r1', project: 'portal', title: 'Release 1', cases: [first.id, second.id] })
  const dataOf = (of: TestCase, status: string, extra = {}) => ({
    run: testRun.id, case: of.id, status, step: null, note: '', files: [], tested: { title: of.title, preconditions: of.preconditions, steps: of.steps }, recordedAt: '2027-01-10T08:00:00.000Z', ...extra,
  })
  const record = (id: string, of: TestCase, status: string, extra = {}) => t.call<{ testResult: TestResult }>(an, 'POST', '/factory/test-results', { id, ...dataOf(of, status, extra) })
  const send = async (...mutations: object[]) => (await t.call<{ results: MutationResult[] }>(an, 'POST', '/sync/mutations', { mutations })).body.results
  const end = (at: string | null = '2027-01-10T09:00:00.000Z') => ({ mutationId: `end-${at}`, collection: 'testRuns', id: testRun.id, op: 'patch', data: { completedAt: at } })
  const all = async () => (await t.call<Snapshot>(an, 'GET', '/sync/snapshot')).body.records.filter(one => one.collection === 'testResults').map(one => one.data as TestResult)
  const fix = (id: string, requestId: string, extra = {}) => t.call<{ workOrder: WorkOrder; testResult: TestResult }>(an, 'POST', `/factory/test-results/${id}/fix`, { requestId, ...extra })
  return { t, an, requirement, testCase, first, second, testRun, dataOf, record, send, end, all, fix }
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
  assert.deepEqual(answers.map(one => one.status), [200, 200, 200])
  const kept = await Promise.all(['one', 'two', 'three'].map(id => t.record(an, 'testResults', id)))
  assert.deepEqual(kept.map(one => one?.data?.['status']), ['passed', 'failed', 'blocked'])
})

test('the server says who recorded a result and when it got it, and keeps the time of the person beside it', async () => {
  const { t, an, first, record } = await bench()
  const { body: { testResult: one } } = await record('one', first, 'failed', { recordedAt: '2031-01-01T00:00:00.000Z', by: 'someone-else', at: '2040-01-01T00:00:00.000Z', workOrder: 'other', project: 'shop' })
  const { body: { testResult: two } } = await record('two', first, 'passed', { recordedAt: '2020-01-01T00:00:00.000Z', after: ['one'] })
  assert.ok(one.at! <= two.at! && one.at!.startsWith(new Date(t.platform.clock.now()).toISOString().slice(0, 4)))
  assert.deepEqual([one.by, one.recordedAt, one.workOrder, one.project, two.after], [an.accountId, '2031-01-01T00:00:00.000Z', undefined, 'portal', ['one']])
})

test('a result sent twice is recorded once, and its id can’t be used for another case', async () => {
  const { first, second, record, all } = await bench()
  const [a, b] = await Promise.all([record('one', first, 'failed'), record('one', first, 'failed')])
  assert.deepEqual([a.status, b.status, a.body.testResult.at], [200, 200, b.body.testResult.at])
  await record('one', second, 'passed')
  assert.deepEqual((await all()).map(one => [one.case, one.status]), [[first.id, 'failed']])
})

test('a run that has ended or is archived takes no result, nor does a run without that case', async () => {
  const { t, an, testCase, first, second, testRun, record, send, end, all } = await bench()
  const third = await testCase('c3', { title: 'Not in the run' })
  const code = async (id: string, of: TestCase, extra = {}) => { const { status, body } = await record(id, of, 'passed', extra); return [status, body.error?.code] }
  assert.deepEqual(await code('a', third), [422, 'case_not_in_run'])
  assert.deepEqual(await code('b', first, { run: 'nowhere' }), [404, 'not_found'])
  await send(end())
  assert.deepEqual(await code('c', first), [409, 'run_ended'])
  await send(end(null))
  assert.deepEqual(await code('c', first), [200, undefined])
  await t.sync(an, { mutationId: 'away', collection: 'testRuns', id: testRun.id, op: 'patch', data: { archivedAt: '2027-01-10T09:00:00.000Z' } })
  assert.deepEqual(await code('d', second), [409, 'run_archived'])
  assert.deepEqual((await all()).map(one => one.id), ['c'])
})

test('the server keeps the words of both criteria itself, and only when the tester saw the same ones', async () => {
  const { t, an, requirement, testCase, dataOf } = await bench()
  const [one, two] = [{ id: 'c1', text: 'One reminder goes out.' }, { id: 'c2', text: 'Nothing goes out at night.' }]
  const criteria = (requestId: string, list: object[]) => t.sync(an, { mutationId: requestId, collection: 'requirements', id: requirement.id, op: 'patch', data: { criteria: list } })
  await criteria('both', [one, two])
  const pair = await testCase('pair', { also: { requirement: requirement.id, criterion: 'c2' } })
  const { body: { testRun: { id: run } } } = await t.call<{ testRun: TestRun }>(an, 'POST', '/factory/test-runs', { requestId: 'pair', project: 'portal', title: 'Release 2', cases: [pair.id] })
  const tell = async (id: string, words: object) => {
    const data = dataOf(pair, 'passed', { run })
    const { status, body } = await t.call<{ testResult: TestResult }>(an, 'POST', '/factory/test-results', { id, ...data, tested: { ...data.tested, ...words } })
    return [status, body.testResult.tested.criterion, body.testResult.tested.also]
  }
  assert.deepEqual(await tell('same', { criterion: one.text, also: two.text }), [200, one.text, two.text])
  assert.deepEqual(await tell('invented', { criterion: 'Mine.', also: 'Mine.' }), [200, null, null])
  assert.deepEqual(await tell('silent', {}), [200, undefined, null])
  await criteria('changed', [one, { id: 'c2', text: 'Nothing goes out on a Sunday.' }])
  assert.deepEqual(await tell('late', { criterion: one.text, also: two.text }), [200, one.text, null])
  await criteria('gone', [one])
  assert.deepEqual(await tell('gone', { criterion: one.text, also: two.text }), [200, one.text, null])
})

test('a case that checks one criterion keeps no words for a second one', async () => {
  const { first, record, dataOf } = await bench()
  const { body } = await record('one', first, 'passed', { tested: { ...dataOf(first, 'passed').tested, also: 'Mine.' } })
  assert.equal('also' in body.testResult.tested, false)
})

test('undo adds a result that names the one it takes back, once, and only in the same run and case', async () => {
  const { first, second, record, all, fix } = await bench()
  await record('one', first, 'failed')
  await record('two', first, 'passed', { after: ['one'] })
  const undo = async (id: string, of: TestCase, undoes: string, status = 'untested') => (await record(id, of, status, { undoes })).status
  assert.deepEqual([await undo('u1', second, 'two'), await undo('u2', first, 'nothing'), await undo('u3', first, 'two', 'passed')], [422, 422, 400])
  assert.equal(await undo('u4', first, 'two'), 200)
  assert.deepEqual([await undo('u5', first, 'two'), await undo('u6', first, 'u4')], [422, 422])
  assert.deepEqual((await all()).map(one => [one.id, one.status, one.undoes]), [['one', 'failed', undefined], ['two', 'passed', undefined], ['u4', 'untested', 'two']])
  assert.equal((await fix('one', 'f1')).status, 200)
  await undo('u7', first, 'one')
  assert.equal((await fix('one', 'f2')).status, 200)
})

test('a failure that was taken back gets no fix', async () => {
  const { first, record, fix } = await bench()
  await record('one', first, 'failed')
  await record('undo', first, 'untested', { undoes: 'one' })
  assert.equal((await fix('one', 'f1')).body.error?.code, 'result_not_failed')
})

test('a browser can’t change a result, and one that waited in a page from before is recorded by the server’s rules', async () => {
  const { an, first, second, dataOf, send, end, all } = await bench()
  const put = old('one', 'put', dataOf(first, 'failed', { by: 'someone-else', at: '2040-01-01T00:00:00.000Z' }))
  const [made] = await send(put)
  assert.ok(made?.status === 'applied')
  assert.deepEqual([made.record.id, made.record.data?.['by'], String(made.record.data?.['at']).startsWith('2040')], ['one', an.accountId, false])
  const [again] = await send(put)
  assert.deepEqual(again, { mutationId: 'old-put-one', status: 'duplicate', first: { status: 'applied', seq: made.seq, record: made.record } })
  assert.equal(refusal((await send(old('one', 'patch', { status: 'passed' })))[0]), 'server_owned')
  assert.equal(refusal((await send({ ...old('one', 'put', dataOf(first, 'passed')), mutationId: 'over' }))[0]), 'server_owned')
  assert.equal(refusal((await send(old('odd', 'put', { status: 'great' })))[0]), 'invalid_mutation')
  assert.deepEqual((await send(end(), old('late', 'put', dataOf(second, 'passed')))).map(one => refusal(one) || one.status), ['applied', 'server_owned'])
  assert.deepEqual((await all()).map(one => [one.id, one.status]), [['one', 'failed']])
})

test('the undo of a page from before stays as a result, and a repeat adds nothing', async () => {
  const { first, dataOf, send, all } = await bench()
  const answers = await send(old('one', 'put', dataOf(first, 'failed')), old('two', 'put', dataOf(first, 'passed', { after: ['one'] })), old('two', 'delete'))
  assert.deepEqual(answers.map(one => (one.status === 'refused' ? one.reason : one.status)), ['applied', 'applied', 'deleted'])
  const kept = async () => (await all()).map(one => [one.status, one.undoes]).toSorted()
  const expected = [['failed', undefined], ['passed', undefined], ['untested', 'two']]
  assert.deepEqual(await kept(), expected)
  await send(old('two', 'delete'), { ...old('two', 'delete'), mutationId: 'once-more' }, old('never-there', 'delete'))
  assert.deepEqual(await kept(), expected)
})

test('taking back many results reads the kept ones once, however many there are', async () => {
  let reads = 0
  const counted = (records: WorkspaceHandle): WorkspaceHandle => ({ ...records, list: (accountId, collection, options) => {
    if (collection === 'testResults') reads++
    return records.list(accountId, collection, options)
  } })
  const module: Module<object> = { ...factory, start: (platform: Platform, use: Use) => factory.start(platform, other => ((other as unknown) === workspace ? counted(use(other) as unknown as WorkspaceHandle) as never : use(other))) }
  const { first, dataOf, send, all } = await bench(module)
  const readsFor = async (name: string, many: number) => {
    const ids = Array.from({ length: many }, (_, i) => `${name}-${i}`)
    await send(...ids.map(id => old(id, 'put', dataOf(first, 'failed'))))
    reads = 0
    const answers = await send(...ids.map(id => old(id, 'delete')), { ...old(ids[0]!, 'delete'), mutationId: `${name}-twice` })
    assert.ok(answers.every(one => refusal(one) === 'deleted'))
    return reads
  }
  assert.deepEqual([await readsFor('few', 3), await readsFor('many', 20)], [1, 1])
  const undone = (await all()).flatMap(one => one.undoes ?? [])
  assert.deepEqual([undone.length, new Set(undone).size], [23, 23])
})

test('a request saved in parts answers in the order it was sent, records each result once, and sent again adds nothing', async () => {
  const { t, an, first, second, dataOf, send, all } = await bench()
  await send({ mutationId: 'plan', collection: 'projects', id: 'portal', op: 'patch', data: { description: 'Invoices and reminders. '.repeat(30_000) } })
  const sent = Array.from({ length: 60 }, (_, n) => (n % 3 === 1 ? old(`r${n}`, 'put', dataOf(n % 2 ? first : second, n % 2 ? 'passed' : 'failed')) : { mutationId: `name-${n}`, collection: 'projects', id: 'portal', op: 'patch', data: { name: `Portal ${n}` } }))
  const keys = sent.map(one => one.mutationId)
  const results = sent.filter(one => one.collection === 'testResults').map(one => one.id)
  const save = t.platform.db.tx.bind(t.platform.db)
  let parts = 0
  t.platform.db.tx = work => {
    parts++
    return save(work)
  }
  for (const status of ['applied', 'duplicate']) {
    parts = 0
    assert.deepEqual((await send(...sent)).map(one => [one.mutationId, one.status]), keys.map(key => [key, status]))
    assert.ok(parts > 1)
    assert.deepEqual((await all()).map(one => one.id).toSorted(), results.toSorted())
    assert.equal((await t.record(an, 'projects', 'portal'))?.data?.['name'], 'Portal 59')
  }
})

test('a result that waits while its run is being ended isn’t recorded', async () => {
  const { t, an, first, record, send, end, all } = await bench()
  const waiting = async (n: number) => {
    for (let i = 0; i < 200; i++) {
      const { rowCount } = await t.platform.db.query(`select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`)
      if ((rowCount ?? 0) >= n) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail(`${n} requests never waited`)
  }
  const asked: Promise<unknown>[] = []
  await t.platform.db.tx(async tx => {
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [an.accountId])
    asked.push(send(end()))
    await waiting(1)
    asked.push(record('late', first, 'passed'))
    await waiting(2)
  })
  const [, late] = await Promise.all(asked) as [unknown, Awaited<ReturnType<typeof record>>]
  assert.deepEqual([late.status, late.body.error?.code, await all()], [409, 'run_ended', []])
})

test('one account can’t record in the run of another', async () => {
  const { t, first, dataOf } = await bench()
  const lan = await t.person('lan@example.com')
  assert.equal((await t.call(lan, 'POST', '/factory/test-results', { id: 'theirs', ...dataOf(first, 'passed') })).status, 404)
})

test('a failed result makes one fix with the case, the reason and the evidence in it and not how it was tested, linked both ways, however many tabs ask', async () => {
  const { t, an, first, record, fix } = await bench()
  await record('one', first, 'failed', { step: 's2', note: 'The client still got the email.', files: [{ fileId: 'file_1', name: 'inbox.png', size: 10 }] })
  const [a, b] = await Promise.all([fix('one', 'f1', { repository: 'github.com/kestrel/portal' }), fix('one', 'f2')])
  assert.equal(a.body.workOrder.id, b.body.workOrder.id)
  const { workOrder } = a.body
  assert.deepEqual([workOrder.key, workOrder.type, workOrder.stage, workOrder.pins, workOrder.title], ['WO-1', 'fix', 'draft', null, 'Fix: A paid invoice gets no reminder'])
  assert.deepEqual(workOrder.criteria.map(one => one.text), ['A client gets one reminder three days before the deadline.'])
  const words = workOrder.body.map(block => 'text' in block ? block.text : '').join('\n')
  assert.deepEqual(words.split('\n'), ['TC-1 failed in TR-1 Release 1.', 'The client still got the email.', 'Evidence', 'inbox.png'])
  assert.equal(workOrder.tests, undefined)
  assert.equal((await t.record(an, 'testResults', 'one'))?.data?.['workOrder'], workOrder.id)
})

test('a fix has the steps only when the person includes them, and then the work order says so', async () => {
  const { t, an, first, record, fix } = await bench()
  await record('one', first, 'failed', { step: 's2', note: 'The client still got the email.' })
  const { body: { workOrder } } = await fix('one', 'f1', { steps: true })
  const words = workOrder.body.map(block => 'text' in block ? block.text : '').join('\n')
  for (const part of ['TC-1 failed in TR-1 Release 1 at step 2.', 'One invoice due in three days.', 'Pay the invoice.', 'It failed here.']) assert.ok(words.includes(part), part)
  assert.deepEqual(workOrder.criteria.map(one => one.text), ['A client gets one reminder three days before the deadline.', 'No email goes out.'])
  assert.deepEqual(workOrder.tests, { cases: [first.id], how: 'included' })
  const hidden = await t.sync(an, { mutationId: 'hide', collection: 'workOrders', id: workOrder.id, op: 'patch', data: { tests: null } })
  assert.equal(hidden?.status, 'refused')
  assert.deepEqual((await t.record(an, 'workOrders', workOrder.id))?.data?.['tests'], workOrder.tests)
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
  const deliver = async (n: number, state: PullRequest['state'], of = blueprint.id, head: string | null = 'abc'): Promise<string> => {
    const { body: { workOrder: { id } } } = await t.call<{ workOrder: WorkOrder }>(an, 'POST', '/factory/work-orders', {
      requestId: `order-${n}`, project: 'portal', blueprint: of, title: `Part ${n}`, body: [{ id: 'b1', type: 'p', text: 'Build it.' }], criteria: [{ id: 'c1', text: 'It works.' }], repository,
    })
    await t.act(an, id, 'ready')
    const { order, title, outOfScope, criteria, pins } = await t.inTx(tx => t.orders.startAttempt(tx, an.accountId, id))
    const attempt: WorkAttempt = {
      id: `att-${n}`, order: order.id, project: order.project, n: 1, run: `run-${n}`, session: `wo-${id}`, state: 'done', title, outOfScope, criteria, pins, repository,
      target: { machine: 'm1', machineName: 'Studio', account: 'a1', accountLabel: 'Claude', accountMachine: 'm1', accountMachineName: 'Studio', agent: 'claude', model: null },
      checks: [], feedback: [], builtOn: null,
      evidence: { repository, base: 'base', head, branch: `legan/${n}`, files: [], patch: null, patchTruncated: false, redacted: false, checks: [] }, summary: null, error: null, reason: null, review: null, startedAt: AT, endedAt: AT,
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
    await t.call(an, 'POST', '/factory/test-results', { id: 'failed', run: testRun.id, case: testCase.id, status: 'failed', note: 'It fails.', tested, recordedAt: AT })
    return (await t.call<{ workOrder: WorkOrder }>(an, 'POST', '/factory/test-results/failed/fix', { requestId: 'fix', repository })).body.workOrder
  }
  return { t, an, deliver, fix }
}

test('a test run names an attempt only with the work order it belongs to and only when it left a commit, and a browser can’t change either', async () => {
  const { t, an, deliver } = await delivered()
  const [one, two] = [await deliver(57, 'open'), await deliver(58, 'open')]
  const { body: { testCase } } = await t.call<{ testCase: TestCase }>(an, 'POST', '/factory/test-cases', { requestId: 'case', project: 'portal', title: 'It works' })
  const run = (requestId: string, extra: object) => t.call<{ testRun: TestRun }>(an, 'POST', '/factory/test-runs', { requestId, project: 'portal', title: 'Release 1', cases: [testCase.id], ...extra })
  for (const [n, extra] of [{ attempt: 'att-57' }, { workOrder: one }, { attempt: 'att-57', workOrder: two }, { attempt: 'att-99', workOrder: one }].entries()) assert.equal((await run(`wrong-${n}`, extra)).body.error?.code, n === 3 ? 'not_found' : 'attempt_not_found')
  const empty = await deliver(60, 'open', undefined, null)
  assert.equal((await run('empty', { attempt: 'att-60', workOrder: empty })).body.error?.code, 'attempt_without_commit')
  const { body: { testRun } } = await run('right', { attempt: 'att-57', workOrder: one })
  assert.deepEqual([testRun.attempt, testRun.workOrder], ['att-57', one])
  for (const [n, data] of [{ attempt: 'att-58' }, { agentRun: { run: 'job', state: 'ended' } }].entries()) assert.equal((await t.sync(an, { mutationId: `swap-${n}`, collection: 'testRuns', id: testRun.id, op: 'patch', data }))?.status, 'refused')
  const { body: { testRun: sent } } = await run('sent', { attempt: 'att-57', workOrder: one, agentRun: { run: 'job', state: 'ended' } })
  assert.equal(sent?.agentRun, undefined)
})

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
