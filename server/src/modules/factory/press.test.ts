import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SaidByNumber, WorkAttempt, WorkCheck, WorkEvidence } from '../../../../shared/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { CHECKS_BUILDS_FROM, oneBefore } from '../machines/testing/install.ts'
import { evidence, HEAD, REPO, setupBuilds } from './testing/builds.ts'

const RUNNER = { version: '9.0.0' }
const lint: WorkCheck = { name: 'Lint', command: 'npm run lint', status: 'passed', exitCode: 0, durationMs: 9, log: null }
const waiting: WorkCheck = { name: 'Tests', command: 'npm test', status: 'not_run', exitCode: null, durationMs: null, log: null, reason: 'It needs the internet, and this build changed the code.', online: true, waits: true }
const last: WorkCheck = { ...waiting, name: 'Size', command: 'npm run size', reason: 'It waits for the check before it.' }
delete last.online
const passed: WorkCheck = { ...lint, name: 'Tests', command: 'npm test', online: true }
const failed: WorkCheck = { ...lint, name: 'Size', command: 'npm run size', status: 'failed', exitCode: 1 }

type Answer = { attempt?: WorkAttempt; error?: { code: string; message: string } }

async function setup(more: Partial<WorkEvidence> = {}, said?: SaidByNumber) {
  const s = await setupBuilds()
  await s.desk.claim([], RUNNER)
  const claimed = async (): Promise<RunSpec> => {
    const [run, ...others] = await s.desk.claim([], RUNNER)
    assert.ok(run && !others.length)
    return run
  }
  const build = async (n: number, choice = {}) => {
    assert.equal((await s.press(`b${n}`, choice)).status, 200)
    const run = await claimed()
    const branch = run.work?.action === 'build' ? run.work.branch ?? '' : ''
    await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', ...(said && { said }), evidence: evidence({ branch, checks: [lint, waiting, last], ...more }) }])
    return run
  }
  const first = await build(1)
  const ask = async (requestId: string, { n = 1, install = null }: { n?: number; install?: string | null } = {}, who: TestSignIn = s.person) => {
    const { status, body } = await s.settle(s.call<Answer>(who, 'POST', `/factory/attempts/${s.id}:${n}/checks`, { requestId, install }))
    return { status, code: body.error?.code, message: body.error?.message, attempt: body.attempt }
  }
  const refused = async (requestId: string, options = {}, who?: TestSignIn) => {
    const { status, code } = await ask(requestId, options, who)
    assert.deepEqual(await s.desk.claim([], RUNNER), [], 'nothing started')
    return [status, code]
  }
  const answer = (run: RunSpec, checks: WorkCheck[] = [passed, failed], install: WorkCheck | null = null, seq = 1) => s.desk.report(run, [{ seq, type: 'done', text: '', checked: { commit: HEAD, install, checks } }])
  const review = async (requestId: string, fields: Record<string, unknown> = {}) => {
    const { status, body } = await s.settle(s.call<Answer>(s.person, 'POST', `/factory/attempts/${s.id}:1/review`, { requestId, after: null, decision: 'accepted', acceptUnproved: true, changesShown: true, ...fields }))
    return [status, body.error?.code]
  }
  const names = async (n = 1) => (await s.attempt(n)).evidence?.checks.map(({ name, status, waits }) => [name, status, waits])
  const lateNews = (name: string) => s.settle(s.inTx(tx => s.platform.outbox.add(tx, 'runs.changed.factory', `${first.id}:${name}`, { runId: first.id, accountId: s.person.accountId })))
  return { ...s, first, lateNews, build, claimed, ask, refused, answer, review, names }
}

const SHOWN = [{ command: 'npm run lint', online: false }, { command: 'npm test', online: true }, { command: 'npm run size', online: false }]
const HELD = [['Lint', 'passed', undefined], ['Tests', 'not_run', true], ['Size', 'not_run', true]]

test('a press starts one job without AI on the computer and the commit of the build, and its results take the place of the rows that waited', async () => {
  const t = await setup()
  assert.deepEqual(await t.names(), HELD)
  const { status, attempt } = await t.ask('p1')
  assert.deepEqual([status, attempt?.press?.state, attempt?.press?.install], [200, 'running', false])
  assert.deepEqual([(await t.ask('p1')).attempt?.press?.run, (await t.ask('p2')).attempt?.press?.run], [attempt?.press?.run, attempt?.press?.run], 'one at a time')
  const run = await t.claimed()
  assert.deepEqual(run.work, { action: 'checks', order: t.id, key: 'WO-1', attempt: 1, repository: REPO, commit: HEAD, install: false, online: true, shown: { checks: SHOWN, install: null } })
  assert.deepEqual(await t.names(), HELD, 'until the results are there')
  await t.answer(run)
  const done = await t.attempt(1)
  assert.deepEqual(done.evidence?.checks, [lint, passed, failed])
  assert.deepEqual([done.evidence?.again, done.press?.state, done.state, (await t.order()).stage], [{ at: attempt?.press?.at, install: null }, 'done', 'done', 'review'])
  assert.equal((await t.ask('p3')).attempt?.press?.state, 'running', 'it may run again')
})

test('after an install by press every row is new, and the install is kept with its time', async () => {
  const t = await setup({ packages: { changed: ['package.json'] } })
  await t.ask('p1', { install: 'npm ci' })
  const run = await t.claimed()
  assert.deepEqual(run.work?.action === 'checks' && [run.work.install, run.work.shown], [true, { checks: SHOWN, install: 'npm ci' }])
  const install: WorkCheck = { ...lint, name: 'Install', command: 'npm ci' }
  await t.answer(run, [{ ...lint, status: 'failed', exitCode: 2 }, passed, failed], install)
  const { evidence: now } = await t.attempt(1)
  assert.deepEqual([now?.checks.map(({ status }) => status), now?.again?.install, now?.packages], [['failed', 'passed', 'failed'], install, { changed: ['package.json'] }])
  assert.deepEqual(await t.refused('p2'), [409, 'install_again'], 'the first rows and the later ones come from the same packages')
  assert.equal((await t.ask('p3', { install: 'npm ci' })).status, 200)
})

test('the list the agent wrote and the results of a press both stay, whichever is written last', async () => {
  const t = await setup({}, { criteria: [{ n: 1, claim: 'done', places: [] }], decisions: [], differs: ['One mail a day.'], notRun: [], missing: [], alsoFound: [] })
  const { said } = await t.attempt(1)
  assert.equal(said?.criteria[0]?.claim, 'done')
  await t.ask('p1')
  await t.answer(await t.claimed())
  const kept = async () => { const { said: list, evidence: facts, press } = await t.attempt(1); return [list, facts?.checks, press?.state] }
  assert.deepEqual(await kept(), [said, [lint, passed, failed], 'done'])
  await t.lateNews('again')
  assert.deepEqual(await kept(), [said, [lint, passed, failed], 'done'])
})

test('a press that fails, is stopped or is lost changes no row, says why, and may be pressed again', async () => {
  const t = await setup()
  await t.ask('p1')
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'Why it failed.', reason: 'commit_missing' }])
  const state = async () => (await t.attempt(1)).press
  assert.deepEqual([(await state())?.state, (await state())?.reason, (await state())?.error, await t.names()], ['failed', 'commit_missing', 'Why it failed.', HELD])
  await t.ask('p2')
  const second = await t.claimed()
  await t.settle(t.call(t.person, 'POST', `/runs/${second.id}/stop`, {}))
  await t.desk.report(second, [{ seq: 1, type: 'stopped' }])
  assert.deepEqual([(await state())?.state, (await state())?.reason, await t.names()], ['failed', 'stopped', HELD])
  await t.ask('p3')
  const third = await t.claimed()
  await t.desk.report(third, [{ seq: 1, type: 'step', tool: 'Legan', label: 'Running Tests', detail: '' }])
  await t.lose()
  assert.deepEqual([(await state())?.reason, await t.names()], ['machine_offline', HELD])
  await t.answer(third, [passed, failed], null, 2)
  assert.deepEqual([(await state())?.state, (await t.names())?.[1]], ['done', ['Tests', 'passed', undefined]], 'a late answer still counts')
})

test('when the checks on the computer changed since the build, no row changes and the page names the computer', async () => {
  const t = await setup()
  const before = (await t.attempt(1)).evidence
  await t.ask('p1')
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'They changed on this computer.', reason: 'checks_changed' }])
  const { press, evidence: now, target } = await t.attempt(1)
  assert.deepEqual(now, before)
  assert.deepEqual([press?.state, press?.reason, press?.error], ['failed', 'checks_changed', `The checks of this repository changed on ${target.machineName} since this build. Build again to use the new ones.`])
})

test('who may not build, a computer that can not run it and a build with nothing to run are refused, and nothing starts', async () => {
  const t = await setup()
  assert.deepEqual(await t.refused('p1', {}, await t.someone('binh@example.com', 'site')), [404, 'not_found'])
  assert.deepEqual(await t.refused('p2', { n: 7 }), [404, 'not_found'])
  assert.deepEqual(await t.refused('p3', { install: 'npm ci' }), [409, 'no_checks'])
  const on = async (runner: Record<string, unknown>) => { await t.desk.claim([], { ...RUNNER, ...runner }); return (await t.ask(`on-${Object.keys(runner)[0]}`)).code }
  assert.equal(await on({ version: oneBefore(CHECKS_BUILDS_FROM) }), 'runner_outdated')
  assert.equal(await on({ commands: false }), 'sandbox_unavailable')
  assert.equal(await on({ repos: [] }), 'repo_missing')
  await t.desk.claim([], RUNNER)
  await t.lose()
  assert.equal((await t.ask('p4')).code, 'machine_offline')
  await t.desk.claim([], RUNNER)
  await t.settle(t.machines.setPaused(t.person.accountId, t.desk.machineId, true))
  assert.equal((await t.ask('p5')).code, 'machine_paused')
  await t.settle(t.machines.setPaused(t.person.accountId, t.desk.machineId, false))
  await t.settle(t.machines.revoke(t.person.accountId, t.desk.machineId))
  assert.equal((await t.ask('p6')).code, 'machine_revoked')

  const none = await setup({ checks: [lint] })
  assert.deepEqual(await none.refused('p1'), [409, 'no_checks'])
})

test('a runner that got older after the press does not get the job', async () => {
  const t = await setup()
  await t.ask('p1')
  assert.deepEqual(await t.desk.claim([], { version: oneBefore(CHECKS_BUILDS_FROM) }), [])
  assert.equal((await t.claimed()).work?.action, 'checks')
})

test('a decision ends a press: what runs is stopped, its results do not count, and no new one starts', async () => {
  const t = await setup()
  await t.ask('p1')
  const run = await t.claimed()
  await t.platform.outbox.drain()
  assert.deepEqual(await t.review('r1'), [200, undefined])
  const record = async () => (await t.records.snapshot(t.person.accountId)).records.find(r => r.collection === 'agentRuns' && r.id === run.id)?.data
  assert.ok((await record())?.['stopRequested'], 'the job is asked to stop')
  await t.answer(run)
  const { press, evidence: kept } = await t.attempt(1)
  assert.deepEqual([press?.state, press?.reason, kept?.again, await t.names()], ['failed', 'too_late', undefined, HELD])
  assert.deepEqual(await t.refused('p2'), [409, 'attempt_decided'])
})

test('a press that comes back after a decision is stopped, and its results do not count', async () => {
  const t = await setup()
  await t.ask('p1')
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'step', tool: 'Legan', label: 'Running Tests', detail: '' }])
  await t.lose()
  assert.deepEqual([(await t.attempt(1)).press?.reason, await t.review('r1')], ['machine_offline', [200, undefined]])
  await t.desk.report(run, [{ seq: 2, type: 'step', tool: 'Legan', label: 'Running Size', detail: '' }])
  const record = (await t.records.snapshot(t.person.accountId)).records.find(r => r.collection === 'agentRuns' && r.id === run.id)?.data
  assert.ok(record?.['stopRequested'], 'the job is asked to stop')
  await t.answer(run, [passed, failed], null, 3)
  const { press, evidence: kept } = await t.attempt(1)
  assert.deepEqual([press?.state, kept?.again, await t.names()], ['failed', undefined, HELD])
})

test('while a newer attempt exists the checks of an earlier one can not be pressed', async () => {
  const t = await setup()
  const first = await t.attempt(1)
  await t.inTx(tx => t.orders.record(tx, t.person.accountId, { attempt: { ...first, id: `${t.id}:2`, n: 2 } }))
  assert.deepEqual(await t.refused('p1'), [409, 'attempt_superseded'])
})

test('an account that may not build is told so before anything about its computer', async () => {
  const t = await setup()
  await t.settle(t.machines.setPaused(t.person.accountId, t.desk.machineId, true))
  t.mayBuild(t.person, false)
  assert.deepEqual([(await t.ask('p1')).code, (await t.attempt(1)).press ?? null], ['build_not_open', null])
  t.mayBuild(t.person, true)
  assert.equal((await t.ask('p2')).code, 'machine_paused')
})

test('canceling a work order stops its press, and no press starts while it is canceled', async () => {
  const t = await setup()
  await t.ask('p1')
  await t.settle(t.call(t.person, 'POST', `/factory/work-orders/${t.id}/cancel`, { requestId: 'c1' }))
  assert.deepEqual([(await t.attempt(1)).press?.state, await t.refused('p2')], ['failed', [409, 'work_order_canceled']])
})

test('a decision is made on the results the person saw', async () => {
  const t = await setup()
  await t.ask('p1')
  await t.answer(await t.claimed())
  const at = (await t.attempt(1)).evidence?.again?.at
  assert.ok(at)
  assert.deepEqual(await t.review('r1'), [409, 'checks_changed'], '“Accept anyway” over “Not run”, and then a check failed')
  assert.deepEqual(await t.review('r2', { decision: 'changes_requested', note: 'It was not run.', checkedAt: null }), [409, 'checks_changed'])
  assert.equal((await t.attempt(1)).review, null)
  assert.deepEqual(await t.review('r3', { checkedAt: at }), [200, undefined])
})

test('a late word about the build does not bring back the rows that waited', async () => {
  const t = await setup()
  await t.ask('p1')
  await t.answer(await t.claimed())
  await t.lateNews('late')
  assert.deepEqual((await t.names())?.map(([, status]) => status), ['passed', 'passed', 'failed'])
})
