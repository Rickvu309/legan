import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestCase, TestResult, TestRun } from '../../../../shared/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import { HEAD, REPO, branchOf, evidence, setupBuilds } from './testing/builds.ts'

const RUNNER = { version: LATEST_RUNNER_VERSION }
const STEPS = [{ id: 's1', action: 'Pay the invoice.', expected: 'It shows as paid.' }]

type Pressed = { testRun?: TestRun; error?: { code: string; message: string } }

async function bench(count = 2, options: Parameters<typeof setupBuilds>[1] = {}) {
  const s = await setupBuilds({}, options)
  await s.press('a1')
  const [build] = await s.desk.claim([], RUNNER)
  assert.ok(build?.work?.action === 'build')
  await s.desk.report(build, [{ seq: 1, type: 'done', text: 'Built.', files: [], evidence: evidence({ branch: build.work.branch ?? branchOf(1) }) }])
  const addCase = async (n: number, proof: 'command' | 'person' = 'command') =>
    (await s.call<{ testCase: TestCase }>(s.person, 'POST', '/factory/test-cases', { requestId: `case-${n}`, project: 'portal', title: `Case ${n}`, preconditions: 'One invoice.', requirement: s.requirement.id, criterion: 'c1', steps: STEPS, proof })).body.testCase
  const cases: TestCase[] = []
  for (let n = 1; n <= count; n++) cases.push(await addCase(n))
  const byHand = await addCase(count + 1, 'person')
  const made = await s.call<{ testRun: TestRun }>(s.person, 'POST', '/factory/test-runs', { requestId: 'run', project: 'portal', title: 'Release 1', cases: [...cases, byHand].map(one => one.id), attempt: `${s.id}:1`, workOrder: s.id })
  assert.equal(made.status, 200)
  const id = made.body.testRun.id
  const act = async (requestId: string, what: 'start' | 'stop' = 'start', who: TestSignIn = s.person) => {
    const { status, body } = await s.settle(s.call<Pressed>(who, 'POST', `/factory/test-runs/${id}/agent`, { requestId, act: what }))
    return { status, code: body.error?.code, message: body.error?.message, agentRun: body.testRun?.agentRun }
  }
  const claimed = async (): Promise<RunSpec> => {
    const [run, ...more] = await s.desk.claim([], RUNNER)
    assert.ok(run?.work?.action === 'test' && !more.length)
    await s.platform.outbox.drain()
    return run
  }
  const now = async () => ((await s.record(s.person, 'testRuns', id))?.data as TestRun | undefined)?.agentRun
  const results = async (): Promise<TestResult[]> => (await s.records.snapshot(s.person.accountId)).records.filter(r => r.collection === 'testResults' && r.data).map(r => ({ ...r.data, id: r.id }) as unknown as TestResult)
  const said = async () => (await results()).map(one => [cases.findIndex(({ id: of }) => of === one.case) + 1, one.status, one.note, !!one.agent] as const).toSorted(([a], [b]) => a - b)
  const plan = (run: RunSpec, commands: string[] = cases.map((_, i) => `npm test -- case-${i + 1}`)) => ({ type: 'testPlan', plan: (run.work?.action === 'test' ? run.work.cases : []).map((of, i) => ({ case: of, command: commands[i] ?? '', expected: 'It passes.' })) })
  const ran = (n: number, more: Record<string, unknown> = {}) => ({ type: 'testResult', result: { case: cases[n - 1]!.id, command: `npm test -- case-${n}`, exitCode: 0, durationMs: 9, log: null, blocked: null, ...more } })
  const record = (of: TestCase, status: string, more: object = {}) => s.call(s.person, 'POST', '/factory/test-results', { id: `mine-${of.id}`, run: id, case: of.id, status, note: 'Seen.', tested: { title: of.title, preconditions: of.preconditions, steps: of.steps }, recordedAt: '2027-01-10T08:00:00.000Z', ...more })
  const change = (data: object) => s.settle(s.sync(s.person, { mutationId: `change-${Object.keys(data).join('-')}`, collection: 'testRuns', id, op: 'patch', data }))
  return { ...s, cases, testRun: id, act, claimed, now, results, said, plan, ran, record, change }
}

test('a press gives the agent the cases a command can prove, and records what each command did', async () => {
  const t = await bench()
  const { status, agentRun } = await t.act('p1')
  assert.deepEqual([status, agentRun?.state, agentRun?.machineName, agentRun?.cases, agentRun?.plan], [200, 'queued', 'Desk', t.cases.map(one => one.id), null])
  const run = await t.claimed()
  assert.deepEqual({ ...run.work, proxy: null, account: null }, { action: 'test', order: t.id, key: 'WO-1', attempt: 1, testRun: t.testRun, repository: REPO, commit: HEAD, cases: t.cases.map(one => one.id), account: null, proxy: null })
  assert.match(run.prompt, /<test-case n="1" key="TC-1">[^]*Pay the invoice\.[^]*<test-case n="2" key="TC-2">/)
  assert.doesNotMatch(run.prompt, /TC-3/)
  assert.equal((await t.now())?.state, 'planning')
  const log = await t.desk.upload(run, 'test-1.log', 'ok 1')
  assert.equal(await t.desk.report(run, [{ seq: 1, ...t.plan(run) }]), 200)
  assert.deepEqual([(await t.now())?.state, (await t.now())?.plan?.map(item => item.command)], ['running', ['npm test -- case-1', 'npm test -- case-2']])
  assert.equal(await t.desk.report(run, [{ seq: 2, ...t.ran(1, { log }) }]), 200)
  assert.deepEqual(await t.said(), [[1, 'passed', '', true]])
  await t.desk.report(run, [{ seq: 3, ...t.ran(2, { exitCode: 1, log }) }, { seq: 4, type: 'done', text: '', files: [], costUsd: 0.01 }])
  assert.deepEqual(await t.said(), [[1, 'passed', '', true], [2, 'failed', '', true]])
  assert.deepEqual([(await t.now())?.state, (await t.now())?.reason, !!(await t.now())?.endedAt], ['ended', null, true])
  const [first] = await t.results()
  assert.deepEqual([first?.agent?.expected, first?.agent?.run, first?.tested.title], ['It passes.', run.id, 'Case 1'])
  assert.equal((await t.order()).acceptedAttempt, null, 'nothing about the work order is decided')
})

test('the plan is saved before a result, can not change afterwards, and only its commands count', async () => {
  const t = await bench()
  await t.act('p1')
  const run = await t.claimed()
  const [one, two] = [await t.desk.upload(run, 'a.log', 'x'), await t.desk.upload(run, 'b.log', 'y')]
  assert.equal(await t.desk.report(run, [{ seq: 1, ...t.ran(1, { log: one }) }]), 422, 'no result before the plan')
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'testPlan', plan: [{ case: 'another', command: 'true', expected: '' }] }]), 422, 'only the cases that were asked')
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'testPlan', plan: t.plan(run).plan.map(item => ({ ...item, command: 'echo\u202E x' })) }]), 422, 'no hidden characters')
  assert.equal(await t.desk.report(run, [{ seq: 1, ...t.plan(run) }]), 200)
  assert.equal(await t.desk.report(run, [{ seq: 2, ...t.plan(run, ['true', 'true']) }]), 200)
  assert.deepEqual((await t.now())?.plan?.map(item => item.command), ['npm test -- case-1', 'npm test -- case-2'])
  assert.equal(await t.desk.report(run, [{ seq: 3, ...t.ran(1, { command: 'true', log: one }) }]), 422)
  assert.deepEqual(await t.said(), [])
  await t.desk.report(run, [{ seq: 3, ...t.ran(1, { log: one }) }, { seq: 4, ...t.ran(1, { exitCode: 1, log: two }) }])
  assert.deepEqual(await t.said(), [[1, 'passed', '', true]], 'the first result of a command stays')
})

test('a command that said nothing about the code is blocked with its reason, and never failed', async () => {
  const t = await bench()
  await t.act('p1')
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, ...t.plan(run) }, { seq: 2, ...t.ran(1, { exitCode: null, blocked: 'The command was still running after 15 minutes, so Legan stopped it.' }) }, { seq: 3, ...t.ran(2, { exitCode: 1, log: 'file_of_nobody' }) }])
  assert.deepEqual(await t.said(), [[1, 'blocked', 'The command was still running after 15 minutes, so Legan stopped it.', true], [2, 'blocked', 'What the command printed wasn’t saved.', true]])
})

test('ending the test run stops the agent, also one that still waits, and Stop keeps the results', async () => {
  const t = await bench()
  await t.act('p1')
  const run = await t.claimed()
  const log = await t.desk.upload(run, 'a.log', 'x')
  await t.desk.report(run, [{ seq: 1, ...t.plan(run) }, { seq: 2, ...t.ran(1, { log }) }])
  assert.equal((await t.act('s1', 'stop')).agentRun?.state, 'stopping')
  await t.desk.report(run, [{ seq: 3, type: 'stopped' }])
  assert.deepEqual([(await t.now())?.state, (await t.now())?.reason, await t.said()], ['stopped', null, [[1, 'passed', '', true]]])
  assert.equal((await t.act('p2')).agentRun?.state, 'queued')
  await t.change({ completedAt: '2027-01-10T09:00:00.000Z' })
  const second = await t.claimed()
  assert.equal((await t.now())?.state, 'stopping')
  await t.desk.report(second, [{ seq: 1, type: 'stopped' }])
  assert.deepEqual([(await t.now())?.state, (await t.act('p3')).code], ['stopped', 'run_ended'])
})

test('two presses with one id start one job, and another press is refused while an agent works', async () => {
  const t = await bench()
  const [a, b] = await Promise.all([t.act('p1'), t.act('p1')])
  assert.deepEqual([a.status, b.status, a.agentRun?.run], [200, 200, b.agentRun?.run])
  assert.deepEqual((await t.act('p2')).code, 'agent_active')
  const run = await t.claimed()
  assert.equal((await t.act('p3')).code, 'agent_active')
  await t.desk.report(run, [{ seq: 1, ...t.plan(run) }])
  assert.equal((await t.act('p4')).code, 'agent_active')
  assert.deepEqual(await t.desk.claim([run.id], RUNNER), [])
})

test('a second round adds results, changes none, and leaves out what a person recorded, also while the agent works', async () => {
  const t = await bench(3)
  await t.act('p1')
  const first = await t.claimed()
  const log = await t.desk.upload(first, 'a.log', 'x')
  assert.equal((await t.record(t.cases[2]!, 'failed')).status, 200)
  await t.desk.report(first, [{ seq: 1, ...t.plan(first) }, { seq: 2, ...t.ran(1, { log }) }, { seq: 3, ...t.ran(2, { exitCode: 1, log }) }, { seq: 4, ...t.ran(3, { log }) }, { seq: 5, type: 'done', text: '', files: [] }])
  assert.deepEqual(await t.said(), [[1, 'passed', '', true], [2, 'failed', '', true], [3, 'failed', 'Seen.', false]])
  const before = await t.results()
  await t.act('p2')
  const second = await t.claimed()
  assert.deepEqual(second.work?.action === 'test' && second.work.cases, [t.cases[0]!.id, t.cases[1]!.id])
  const again = await t.desk.upload(second, 'b.log', 'x')
  await t.desk.report(second, [{ seq: 1, ...t.plan(second) }, { seq: 2, ...t.ran(1, { exitCode: 2, log: again }) }])
  const after = await t.results()
  assert.equal(after.length, before.length + 1)
  for (const one of before) assert.deepEqual(after.find(({ id }) => id === one.id), one)
})

test('a job that breaks after its first result has stopped with a reason, before that it has failed with one, and neither is a failed test', async () => {
  const t = await bench()
  await t.act('p1')
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'The sandbox didn’t start.' }])
  assert.deepEqual([(await t.now())?.state, (await t.now())?.reason, await t.said()], ['failed', 'The sandbox didn’t start.', []])
  await t.act('p2')
  const second = await t.claimed()
  const log = await t.desk.upload(second, 'a.log', 'x')
  await t.desk.report(second, [{ seq: 1, ...t.plan(second) }, { seq: 2, ...t.ran(1, { log }) }, { seq: 3, type: 'failed', error: 'The computer restarted.' }])
  assert.deepEqual([(await t.now())?.state, (await t.now())?.reason], ['stopped', 'The computer restarted.'])
  await t.act('p3')
  const third = await t.claimed()
  await t.desk.report(third, [{ seq: 1, type: 'step', tool: 'Legan', label: 'Getting it ready', detail: '' }])
  await t.lose()
  assert.deepEqual([(await t.now())?.state, (await t.now())?.reason], ['failed', 'Legan lost contact with the computer.'])
  await t.desk.report(third, [{ seq: 2, ...t.plan(third) }])
  assert.equal((await t.now())?.state, 'running', 'it came back')
  await t.desk.report(third, [{ seq: 3, type: 'done', text: '', files: [] }])
  assert.deepEqual([(await t.now())?.state, !!(await t.now())?.reason], ['failed', true], 'a job without its results is not finished')
  assert.deepEqual((await t.said()).map(([, status]) => status), ['passed'])
})

test('one press takes twenty cases, says so on the others, and the next press starts with those', async () => {
  const t = await bench(22)
  await t.act('p1')
  const run = await t.claimed()
  assert.deepEqual(run.work?.action === 'test' && run.work.cases, t.cases.slice(0, 20).map(one => one.id))
  assert.deepEqual(await t.said(), [21, 22].map(n => [n, 'blocked', 'The agent takes at most 20 test cases at a time. Run it again for this one.', true]))
  await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'No.' }])
  await t.act('p2')
  const second = await t.claimed()
  assert.equal(second.work?.action === 'test' && second.work.cases.length, 20)
})

test('it tests only on the computer that built the attempt, with its own Claude Code account, and not while the order is being built', async () => {
  const t = await bench(1)
  const other = await t.computer(t.person, 'Studio')
  await t.act('p1')
  assert.deepEqual(await other.claim([], RUNNER), [])
  assert.deepEqual(await t.desk.claim([], { version: '0.2.97' }), [], 'an older runner never gets it')
  await t.act('s1', 'stop')
  await t.desk.claim([], { version: '0.2.97' })
  assert.equal((await t.act('p2')).code, 'runner_outdated')
  await t.desk.claim([], { ...RUNNER, agents: [], accounts: [] })
  const refused = await t.act('p3')
  assert.equal(refused.status, 409)
  assert.ok(refused.message)
  await t.desk.claim([], RUNNER)
  await t.call(t.person, 'POST', `/factory/attempts/${t.id}:1/review`, { requestId: 'rev', after: null, decision: 'changes_requested', criteria: (await t.attempt(1)).criteria.map(({ id }) => ({ id, verdict: 'unmet' })), note: 'Again.', changesShown: true })
  await t.press('a2')
  assert.equal((await t.order()).stage, 'queued')
  assert.equal((await t.act('p4')).code, 'being_built')
})

test('the agent tests for nobody else, and only where building is open', async () => {
  const t = await bench(1)
  const lan = await t.someone('lan@example.com')
  assert.equal((await t.act('p1', 'start', lan)).status >= 400, true)
  t.mayBuild(t.person, false)
  assert.equal((await t.act('p2')).code, 'build_not_open')
  assert.equal(await t.now(), undefined)
})
