import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestCase, TestResult, TestRun } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { startModules } from '../../platform/index.ts'
import { eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity, type TestSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, type RunSpec } from '../machines/index.ts'
import { oneBefore, TESTS_FROM } from '../machines/testing/install.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { factory } from './index.ts'
import { HEAD, REPO, branchOf, evidence, setupBuilds } from './testing/builds.ts'

const RUNNER = { version: LATEST_RUNNER_VERSION }
const OLDER = { version: oneBefore(TESTS_FROM) }
const STEPS = [{ id: 's1', action: 'Pay the invoice.', expected: 'It shows as paid.' }]

const upTo = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1)
const numbers = ({ work }: RunSpec, cases: readonly TestCase[]): number[] => (work?.action === 'test' ? work.cases : []).map(id => cases.findIndex(one => one.id === id) + 1)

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
  const first = (await t.results()).find(one => one.case === t.cases[0]!.id)
  assert.deepEqual([first?.agent?.expected, first?.agent?.run, first?.tested.title], ['It passes.', run.id, 'Case 1'])
  assert.equal((await t.order()).acceptedAttempt, null, 'nothing about the work order is decided')
})

test('the plan is saved before a result, can not change afterwards, and only its commands count', async () => {
  const t = await bench()
  await t.act('p1')
  const run = await t.claimed()
  const [one, two] = [await t.desk.upload(run, 'a.log', 'x'), await t.desk.upload(run, 'b.log', 'y')]
  assert.equal(await t.desk.report(run, [{ seq: 1, ...t.plan(run) }]), 200)
  assert.equal(await t.desk.report(run, [{ seq: 2, ...t.plan(run, ['true', 'true']) }]), 200)
  assert.deepEqual((await t.now())?.plan?.map(item => item.command), ['npm test -- case-1', 'npm test -- case-2'])
  await t.desk.report(run, [{ seq: 3, ...t.ran(1, { log: one }) }, { seq: 4, ...t.ran(1, { exitCode: 1, log: two }) }])
  assert.deepEqual(await t.said(), [[1, 'passed', '', true]], 'the first result of a command stays')
})

for (const [name, planned, events] of [
  ['a result before the plan', false, t => [t.ran(1)]],
  ['a plan for other cases', false, t => [{ type: 'testPlan', plan: [{ case: 'another', command: 'true', expected: '' }] }, t.ran(1)]],
  ['a plan with a hidden character', false, (t, run) => [{ type: 'testPlan', plan: t.plan(run).plan.map(item => ({ ...item, command: 'echo\u202E x' })) }]],
  ['a command that is not in the plan', true, t => [t.ran(1, { command: 'true' }), t.ran(2), { type: 'done', text: '', files: [] }]],
  ['a result without its command', true, t => [{ type: 'testResult', result: { case: t.cases[0]!.id } }]],
] as [string, boolean, (t: Awaited<ReturnType<typeof bench>>, run: RunSpec) => object[]][]) {
  test(`${name} ends the job at once with a reason, and nothing of it counts`, async () => {
    const t = await bench()
    await t.act('p1')
    const run = await t.claimed()
    if (planned) assert.equal(await t.desk.report(run, [{ seq: 1, ...t.plan(run) }]), 200)
    const from = planned ? 2 : 1
    const sent = events(t, run).map((event, i) => ({ seq: from + i, ...event }))
    assert.equal(await t.desk.report(run, sent), 200, 'the runner does not send it again')
    const { state, reason } = (await t.now())!
    assert.equal(state, 'failed')
    assert.match(String(reason), /couldn’t read what it reported/)
    assert.deepEqual(await t.said(), [])
    assert.equal(await t.desk.report(run, [{ seq: from + sent.length, type: 'done', text: '', files: [] }]), 409)
    assert.equal((await t.act('p2')).status, 200, 'another round can start')
  })
}

test('deleting the account removes the texts that were kept for its tests, and no other account’s', async t => {
  const b = await bench()
  await b.act('p1')
  const rows = async () => (await b.platform.db.query<{ account_id: string }>('select account_id from factory_test_jobs order by account_id')).rows.map(row => row.account_id)
  assert.deepEqual(await rows(), [b.person.accountId])
  await b.platform.db.query(`insert into factory_test_jobs (account_id, run_id, cases) values ('acct_other', 'run_other', '{}')`)
  const own = await testPlatform({ database: b.platform.database, start: b.platform.clock.now() })
  t.after(() => own.close())
  const handles = startModules([identity, workspace, files, machines, runs, decks, documents, factory], own)
  await eraseAccount({ db: own.db, log: own.log, files: b.platform.files }, handles, b.person.accountId, { settleMs: 0, stopMs: 0 })
  assert.deepEqual(await rows(), ['acct_other'])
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

test('one press takes twenty cases, says so on the others, and the next press starts with those, also when the first one ended without a result', async () => {
  const t = await bench(22)
  await t.act('p1')
  const run = await t.claimed()
  assert.deepEqual(run.work?.action === 'test' && run.work.cases, t.cases.slice(0, 20).map(one => one.id))
  assert.deepEqual(await t.said(), [21, 22].map(n => [n, 'blocked', 'The agent takes at most 20 test cases at a time. Run it again for this one.', true]))
  await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'No.' }])
  t.platform.clock.advance(1000)
  await t.act('p2')
  const second = await t.claimed()
  assert.deepEqual(numbers(second, t.cases), [21, 22, ...upTo(18)])
})

test('pressing again and again reaches every case, whatever became of the jobs before', async () => {
  const t = await bench(45)
  const taken: number[][] = []
  for (const press of ['p1', 'p2', 'p3']) {
    assert.equal((await t.act(press)).status, 200)
    const run = await t.claimed()
    taken.push(numbers(run, t.cases))
    await t.desk.report(run, [{ seq: 1, type: 'failed', error: 'No.' }])
    t.platform.clock.advance(1000)
  }
  assert.deepEqual(taken, [upTo(20), upTo(20).map(n => n + 20), [41, 42, 43, 44, 45, ...upTo(15)]])
})

test('a case that has to wait keeps the result it has, and among cases of one press the blocked ones go first', async () => {
  const t = await bench(22)
  await t.act('p1')
  const run = await t.claimed()
  const log = await t.desk.upload(run, 'a.log', 'x')
  await t.desk.report(run, [{ seq: 1, ...t.plan(run) }, ...upTo(20).map(n => ({ seq: n + 1, ...t.ran(n, n === 20 ? { exitCode: null, blocked: 'It took too long.' } : { exitCode: n === 19 ? 1 : 0, log }) })), { seq: 22, type: 'done', text: '', files: [] }])
  const before = await t.results()
  assert.equal(before.length, 22)
  t.platform.clock.advance(1000)
  await t.act('p2')
  assert.deepEqual(numbers(await t.claimed(), t.cases), [21, 22, 20, ...upTo(17)])
  assert.deepEqual((await t.said()).filter(([n]) => n === 18 || n === 19), [[18, 'passed', '', true], [19, 'failed', '', true]])
  assert.deepEqual((await t.results()).map(one => one.id).toSorted(), before.map(one => one.id).toSorted(), 'nothing is recorded for a case that waits with a result')
})

test('test cases that are too long together are refused with the longest one named, and nothing is stored', async () => {
  const t = await bench(2)
  const steps = Array.from({ length: 31 }, (_, i) => ({ id: `s${i}`, action: 'x'.repeat(20_000), expected: '' }))
  const { body: { testCase } } = await t.call<{ testCase: TestCase }>(t.person, 'POST', '/factory/test-cases', { requestId: 'long', project: 'portal', title: 'Long', requirement: t.requirement.id, criterion: 'c1', steps, proof: 'command' })
  await t.change({ cases: [...t.cases.map(one => one.id), testCase.id] })
  const { status, code, message } = await t.act('p1')
  assert.deepEqual([status, code, message], [422, 'too_much_text', `These test cases are too long for the agent. The longest is ${testCase.key}. Shorten it, or record its result yourself.`])
  const { rows } = await t.platform.db.query('select 1 from factory_test_jobs')
  assert.deepEqual([rows.length, await t.now() ?? null, await t.results(), await t.desk.claim([], RUNNER)], [0, null, [], []])
  assert.equal((await t.record(testCase, 'passed')).status, 200)
  assert.deepEqual((await t.act('p2')).agentRun?.cases, t.cases.map(one => one.id), 'recording it yourself leaves the others for the agent')
})

test('it tests only on the computer that built the attempt, with its own Claude Code account, and not while the order is being built', async () => {
  const t = await bench(1)
  const other = await t.computer(t.person, 'Studio')
  await t.act('p1')
  assert.deepEqual(await other.claim([], RUNNER), [])
  assert.deepEqual(await t.desk.claim([], OLDER), [], 'an older runner never gets it')
  await t.runs.sweep()
  await t.platform.outbox.drain()
  assert.match((await t.now())?.reason ?? '', /is too old to test\. It updates itself/)
  await t.act('s1', 'stop')
  await t.desk.claim([], OLDER)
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

test('a test keeps the model of Claude Code when the default agent, which can’t test, is closed to the person', async t => {
  const b = await bench(1)
  t.after(() => Object.assign(AGENTS.codex, { byChoice: false }))
  Object.assign(AGENTS.codex, { byChoice: true })
  await b.records.mutate(b.person.accountId, 'browser', [{ mutationId: 'default', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'codex', models: { claude: 'opus' } } }])
  b.platform.config.openAgents = async () => agent => agent !== 'codex'
  assert.equal((await b.act('p1')).status, 200)
  const run = await b.claimed()
  assert.deepEqual([run.agent, run.model], ['claude', 'opus'])
})

test('a test starts with the default model as a default, because nobody chose it', async t => {
  const b = await bench(1)
  await b.records.mutate(b.person.accountId, 'browser', [{ mutationId: 'default', op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: { claude: 'opus' } } }])
  const start = t.mock.method(b.runs, 'start')
  assert.equal((await b.act('p1')).status, 200)
  const pick = start.mock.calls[0]?.arguments[1]?.pick
  assert.deepEqual([pick?.model, pick?.usualModel], ['opus', true])
})

test('it never tests with an agent that a person has to choose', async t => {
  const b = await bench(1)
  t.after(() => Object.assign(AGENTS.claude, { byChoice: false }))
  Object.assign(AGENTS.claude, { byChoice: true })
  assert.equal((await b.act('p1')).code, 'account_missing')
})
