import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestCase, TestResult, TestRun, TestStatus } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import type { MutationResult } from '../workspace/index.ts'
import { workspace } from '../workspace/index.ts'
import { factory } from './index.ts'
import { createResults, type AgentRan, type Results } from './results.ts'
import { createStore } from './store.ts'
import { setup } from './testing/bench.ts'

const STEPS = [{ id: 's1', action: 'Pay the invoice.', expected: 'It shows as paid.' }]
const CRITERION = 'A client gets one reminder three days before the deadline.'
const CHECK = { run: 'job', command: 'npm test -- paid', expected: 'No email goes out.', exitCode: 0, log: 'file_log', durationMs: 900 }

async function bench() {
  let results: Results | undefined
  const watched: Module<object> = { ...factory, start(platform, use) {
    const records = use(workspace)
    results = createResults({ platform, records, store: createStore(platform, records) })
    return factory.start(platform, use)
  } }
  const t = await setup(watched)
  const an = await t.person('an@example.com')
  const requirement = await t.requirement(an)
  const { body: { testCase } } = await t.call<{ testCase: TestCase }>(an, 'POST', '/factory/test-cases', { requestId: 'c', project: 'portal', title: 'A paid invoice', preconditions: 'One invoice.', requirement: requirement.id, criterion: 'c1', steps: STEPS, proof: 'command' })
  const { body: { testRun } } = await t.call<{ testRun: TestRun }>(an, 'POST', '/factory/test-runs', { requestId: 'r', project: 'portal', title: 'Release 1', cases: [testCase.id] })
  const tested = { title: testCase.title, preconditions: testCase.preconditions, steps: testCase.steps, criterion: CRITERION }
  const report = (id: string, check: Partial<AgentRan['check']> = {}, more: Partial<AgentRan> = {}): AgentRan =>
    ({ id, run: testRun.id, case: testCase.id, tested, check: { ...CHECK, ...check }, blocked: null, ...more })
  const batch = (items: AgentRan[]) => t.platform.db.tx(tx => results!.addFromAgent(tx, an.accountId, items))
  const add = async (...args: Parameters<typeof report>) => (await batch([report(...args)]))[0]
  const send = (id: string, status: TestStatus, more: object = {}) => t.call<{ testResult: TestResult; error?: { code: string } }>(an, 'POST', '/factory/test-results', { id, run: testRun.id, case: testCase.id, status, tested, recordedAt: '2027-01-10T08:00:00.000Z', ...more })
  const change = async (collection: string, id: string, data: object) => {
    const done: MutationResult | undefined = await t.sync(an, { mutationId: `${collection}-${JSON.stringify(data).length}`, collection, id, op: 'patch', data })
    assert.equal(done?.status, 'applied')
  }
  return { t, an, requirement, testCase, testRun, add, send, change, report, batch }
}

test('the exit code and the kept output decide the agent’s result, and everything else is blocked with the reason', async () => {
  const { add } = await bench()
  const said = async (id: string, check: Partial<AgentRan['check']>, blocked: string | null = null) => {
    const made = await add(id, check, { blocked })
    return [made?.status, made?.note]
  }
  assert.deepEqual(await said('ok', {}), ['passed', ''])
  for (const exitCode of [1, 126, 127]) assert.deepEqual(await said(`bad-${exitCode}`, { exitCode }), ['failed', ''])
  assert.deepEqual(await said('time', { exitCode: 0 }, 'It took longer than 10 minutes.'), ['blocked', 'It took longer than 10 minutes.'])
  assert.deepEqual(await said('no-command', { command: ' ' }), ['blocked', 'The agent named no command.'])
  assert.deepEqual(await said('no-end', { exitCode: null }), ['blocked', 'The command didn’t end.'])
  assert.deepEqual(await said('no-log', { log: null }), ['blocked', 'What the command printed wasn’t saved.'])
})

test('a person’s pass confirms the agent’s, once, with the agent’s result kept as it was', async () => {
  const { t, an, add, send } = await bench()
  const made = await add('pass')
  const yes = await send('yes', 'passed', { confirms: 'pass' })
  assert.deepEqual([yes.status, yes.body.testResult.confirms, yes.body.testResult.agent, yes.body.testResult.tested], [200, 'pass', undefined, made?.tested])
  assert.deepEqual((await t.record(an, 'testResults', 'pass'))?.data, { ...made })
  const twice = await send('twice', 'passed', { confirms: 'pass' })
  assert.deepEqual([twice.status, twice.body.error?.code], [422, 'nothing_to_confirm'])
  assert.equal((await send('undo', 'untested', { undoes: 'yes' })).status, 200)
  assert.equal((await send('again', 'passed', { confirms: 'pass' })).status, 200)
})

test('only the newest pass of the agent in the same run can be confirmed, and only with a pass', async () => {
  const { add, send, testCase } = await bench()
  await add('failed', { exitCode: 1 })
  await add('old')
  await add('new')
  for (const [n, confirms] of ['failed', 'old', 'nobody'].entries()) assert.equal((await send(`no-${n}`, 'passed', { confirms })).body.error?.code, 'nothing_to_confirm', confirms)
  assert.equal((await send('odd', 'failed', { confirms: 'new', note: 'x' })).status, 400)
  assert.equal((await send('yes', 'passed', { confirms: 'new', case: testCase.id })).status, 200)
})

test('a pass can’t be confirmed once the steps or the criterion changed', async () => {
  const { requirement, testCase, add, send, change } = await bench()
  await add('pass')
  await change('testCases', testCase.id, { title: 'Another title' })
  assert.equal((await send('a', 'passed', { confirms: 'pass' })).body.error?.code, 'text_changed')
  await change('testCases', testCase.id, { title: testCase.title })
  await change('requirements', requirement.id, { criteria: [{ id: 'c1', text: 'Another rule for reminders.' }] })
  assert.equal((await send('b', 'passed', { confirms: 'pass' })).body.error?.code, 'text_changed')
})

test('a batch skips a duplicate and follows earlier writes to the same case in order', async () => {
  const { batch, report } = await bench()
  const [first, again, missing, next] = await batch([report('first'), report('first', { exitCode: 1 }), report('other', {}, { case: 'absent' }), report('next')])
  assert.equal(first?.status, 'passed')
  assert.deepEqual(again, first)
  assert.equal(missing, null)
  assert.deepEqual(next?.after, ['first'])
})

test('a result follows the same case in another run without carrying over the person’s decision', async () => {
  const { t, an, add, send, testCase } = await bench()
  assert.equal((await send('mine', 'failed', { note: 'Seen.' })).status, 200)
  const { body: { testRun } } = await t.call<{ testRun: TestRun }>(an, 'POST', '/factory/test-runs', { requestId: 'next', project: 'portal', title: 'Release 2', cases: [testCase.id] })
  assert.deepEqual((await add('later', {}, { run: testRun.id }))?.after, ['mine'])
  assert.equal(await add('still-mine'), null)
})

test('the agent never adds to a case that a person decided, and does after the person cleared it', async () => {
  const { add, send } = await bench()
  await add('first', { exitCode: 1 })
  await send('mine', 'failed', { note: 'Seen.' })
  assert.equal(await add('late'), null)
  await send('clear', 'untested', { after: ['mine'] })
  assert.equal((await add('later'))?.status, 'passed')
})

test('nothing arrives in a run that ended or is archived, or for a case it doesn’t hold, and the same result is added once', async () => {
  const { testRun, add, change } = await bench()
  assert.equal(await add('elsewhere', {}, { case: 'other' }), null)
  const made = await add('one')
  assert.deepEqual(await add('one', { exitCode: 1 }), made)
  await change('testRuns', testRun.id, { completedAt: '2027-01-10T09:00:00.000Z' })
  assert.equal(await add('two'), null)
  await change('testRuns', testRun.id, { completedAt: null, archivedAt: '2027-01-10T09:00:00.000Z' })
  assert.equal(await add('three'), null)
})

test('a browser can’t write a result as the agent, by the call or by sync', async () => {
  const { t, an, testCase, testRun, send } = await bench()
  assert.equal((await send('call', 'passed', { agent: CHECK })).body.testResult.agent, undefined)
  const data = { id: 'sync', project: 'portal', run: testRun.id, case: testCase.id, status: 'passed', step: null, note: '', files: [], agent: CHECK, tested: { title: testCase.title, preconditions: testCase.preconditions, steps: STEPS }, recordedAt: '2027-01-10T08:00:00.000Z' }
  assert.equal((await t.sync(an, { mutationId: 'sync', collection: 'testResults', id: 'sync', op: 'put', data }))?.status, 'applied')
  assert.equal((await t.record(an, 'testResults', 'sync'))?.data?.['agent'], undefined)
})
