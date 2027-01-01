import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CheckTry, WorkCheck } from '../../../../shared/index.ts'
import type { TestPlatformOptions } from '../../platform/testing/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { REPO, setupBuilds } from './testing/builds.ts'

const COMMIT = 'c'.repeat(40)
const RUNNER = { version: '9.0.0' }
const passed: WorkCheck = { name: 'Tests', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 9, log: null }
const failed: WorkCheck = { ...passed, name: 'Lint', status: 'failed', exitCode: 1 }
const checked = (more = {}) => ({ commit: COMMIT, install: null, checks: [passed, failed], ...more })
const done = (more = {}) => [{ seq: 1, type: 'done', text: '', checked: checked(more) }]

type Pressed = { tried?: CheckTry; error?: { code: string } }

async function setup(options: TestPlatformOptions = {}) {
  const s = await setupBuilds({}, options)
  await s.desk.claim([], RUNNER)
  const tries = async (who: TestSignIn = s.person) => (await s.records.snapshot(who.accountId)).records.filter(r => r.collection === 'checkTries' && r.data).map(r => ({ id: r.id, ...r.data }) as unknown as CheckTry)
  const ask = async (requestId: string, more: Record<string, unknown> = {}, who: TestSignIn = s.person) => {
    const answer = await s.settle(s.call<Pressed>(who, 'POST', '/factory/checks', { requestId, machine: s.desk.machineId, repository: REPO, ...more }))
    return { status: answer.status, code: answer.body.error?.code, tried: answer.body.tried }
  }
  const refused = async (requestId: string, more: Record<string, unknown> = {}, who?: TestSignIn) => {
    const { status, code } = await ask(requestId, more, who)
    assert.deepEqual([await s.desk.claim([], RUNNER), await tries(who)], [[], []], 'nothing started')
    return [status, code]
  }
  const claimed = async (): Promise<RunSpec> => {
    const [run, ...more] = await s.desk.claim([], RUNNER)
    assert.ok(run && !more.length)
    return run
  }
  const only = async (): Promise<CheckTry> => {
    const [tried, ...more] = await tries()
    assert.ok(tried && !more.length)
    return tried
  }
  return { ...s, tries, ask, refused, claimed, only }
}

test('a press starts one try on that computer, and its result is kept for the computer and the repository', async () => {
  const t = await setup()
  const { status, tried } = await t.ask('t1')
  assert.deepEqual([status, tried?.state, tried?.machine, tried?.repository, tried?.commit], [200, 'running', t.desk.machineId, REPO, null])
  const run = await t.claimed()
  assert.deepEqual(run.work, { action: 'checks', order: null, key: null, attempt: null, repository: REPO, commit: null, install: true, online: true })
  const install: WorkCheck = { ...passed, name: 'Install', command: 'npm ci', log: await t.desk.upload(run, 'install.log', 'added 3 packages') }
  await t.desk.report(run, done({ install }))
  const { at, ...result } = await t.only()
  assert.deepEqual(result, { id: tried?.id, run: run.id, machine: t.desk.machineId, repository: REPO, state: 'done', reason: null, error: null, commit: COMMIT, install, checks: [passed, failed] })
  assert.ok(at)
  await t.ask('t2')
  const again = await t.only()
  assert.deepEqual([again.id, again.state, again.commit, again.checks], [tried?.id, 'running', null, []])
})

test('a finished try keeps the branch and commit that were checked, whatever the default branch is later', async () => {
  const t = await setup()
  const naming = (defaultBranch: string) => t.desk.claim([], { ...RUNNER, repos: [{ key: REPO, name: 'client-portal', defaultBranch, host: 'github', checks: [{ name: 'Tests', command: 'npm test' }] }] })
  await t.ask('t1')
  await t.desk.report(await t.claimed(), done({ branch: 'nhánh/chính' }))
  for (const later of ['nhánh/chính', 'next']) {
    await naming(later)
    const { state, branch, commit } = await t.only()
    assert.deepEqual([state, branch, commit], ['done', 'nhánh/chính', COMMIT])
  }
  await t.ask('t2')
  const again = await t.only()
  assert.deepEqual([again.state, again.commit, 'branch' in again], ['running', null, false])
  await t.desk.report(await t.claimed(), done())
  assert.deepEqual([(await t.only()).state, 'branch' in await t.only()], ['done', false])
})

test('a result whose branch is missing or can not be shown counts without it', async () => {
  const t = await setup()
  for (const [i, branch] of [undefined, null, 7, '', ' ', 'two words', 'two\nlines', 'left\u202eright', 'x'.repeat(301)].entries()) {
    await t.ask(`t${i}`)
    await t.desk.report(await t.claimed(), done({ branch }))
    const tried = await t.only()
    assert.deepEqual([tried.state, tried.commit, tried.checks, 'branch' in tried], ['done', COMMIT, [passed, failed], false], JSON.stringify(branch))
  }
})

test('a try is a run that can be stopped', async () => {
  const t = await setup()
  const kept = async (collection: string) => (await t.records.snapshot(t.person.accountId)).records.filter(r => r.collection === collection && r.data)
  const [sessions, inbox] = [await kept('agentSessions'), await kept('inbox')]
  const { tried } = await t.ask('t1')
  assert.ok(tried)
  const run = await t.claimed()
  await t.desk.report(run, [{ seq: 1, type: 'step', tool: 'Legan', label: 'Running Tests', detail: '' }])
  const shown = (await kept('agentRuns')).find(r => r.id === tried.run)
  assert.deepEqual([shown?.data?.['state'], shown?.data?.['work']], ['running', { action: 'checks', order: null, key: null, attempt: null, repository: REPO }])
  await t.settle(t.call(t.person, 'POST', `/runs/${tried.run}/stop`, {}))
  assert.equal((await t.only()).state, 'running')
  await t.desk.report(run, [{ seq: 2, type: 'stopped' }])
  assert.deepEqual([(await t.only()).state, (await t.only()).reason], ['failed', 'stopped'])
  const ended = (await kept('agentRuns')).find(r => r.id === tried.run)?.data
  assert.deepEqual([ended?.['work'], ended?.['machine'], ended?.['state']], [{ action: 'checks', order: null, key: null, attempt: null, repository: REPO }, t.desk.machineId, 'stopped'])
  for (const time of ['createdAt', 'claimedAt', 'endedAt']) assert.ok(Date.parse(String(ended?.[time])), time)
  assert.deepEqual([await kept('agentSessions'), await kept('inbox')], [sessions, inbox])
  assert.equal((await t.ask('t2')).tried?.state, 'running', 'it may be pressed again at once')
})

test('a try that is done, that fails or that is lost puts no notice in the inbox', async () => {
  const t = await setup()
  const inbox = async () => (await t.records.snapshot(t.person.accountId)).records.filter(r => r.collection === 'inbox' && r.data).map(r => r.id)
  const before = await inbox()
  await t.ask('t1')
  await t.desk.report(await t.claimed(), done())
  assert.deepEqual([(await t.only()).state, await inbox()], ['done', before])
  await t.ask('t2')
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'Why it failed.', reason: 'fetch_failed' }])
  assert.deepEqual([(await t.only()).state, await inbox()], ['failed', before])
  await t.ask('t3')
  await t.desk.report(await t.claimed(), [{ seq: 1, type: 'step', tool: 'Legan', label: 'Running Tests', detail: '' }])
  await t.lose()
  assert.deepEqual([(await t.only()).reason, await inbox()], ['machine_offline', before])
})

test('a try is not among the latest runs of the sessions, while it runs and after it', async () => {
  const t = await setup()
  const latest = async () => (await t.runs.latest(t.person.accountId)).map(run => run.sessionId)
  const { tried } = await t.ask('t1')
  assert.deepEqual([tried?.state, await latest()], ['running', []])
  await t.desk.report(await t.claimed(), done())
  assert.deepEqual([(await t.only()).state, await latest()], ['done', []])
})

test('pressing twice starts one try, and another repository or person has its own', async () => {
  const t = await setup()
  const [one, two, three] = [await t.ask('t1'), await t.ask('t1'), await t.ask('t2')]
  assert.deepEqual([two.tried?.run, three.tried?.run], [one.tried?.run, one.tried?.run])
  await t.claimed()
  assert.deepEqual(await t.tries(await t.someone('binh@example.com', 'site')), [])
})

test('a saved check still needs the computer that ran it', async () => {
  const t = await setup()
  const first = await t.ask('t1')
  assert.equal(first.status, 200)
  await t.desk.report(await t.claimed(), done())
  const laptop = await t.computer(t.person, 'Laptop')
  assert.equal((await t.ask('t1', { machine: laptop.machineId })).tried?.run, first.tried?.run)
  await t.machines.revoke(t.person.accountId, t.desk.machineId)
  assert.deepEqual(await t.ask('t1', { machine: laptop.machineId }), { status: 409, code: 'machine_revoked', tried: undefined })
  assert.deepEqual(await laptop.claim(), [])
})

test('a try that fails keeps the reason of the computer, and a restart can be pressed again at once', async () => {
  const t = await setup()
  for (const [i, [reason, why]] of [['fetch_failed', 'Why it failed.'], ['runner_restarted', '“Desk” restarted while Legan was working, so this did not finish.']].entries()) {
    assert.equal((await t.ask(`t${i}`)).tried?.state, 'running')
    await t.desk.report(await t.claimed(), [{ seq: 1, type: 'failed', error: 'Why it failed.', reason }])
    const { state, reason: said, error, commit } = await t.only()
    assert.deepEqual([state, said, error, commit], ['failed', reason, why, null])
  }
})

test('a computer that is lost fails the try, its late answer still counts, and never after a newer press', async () => {
  const t = await setup()
  await t.ask('t1')
  const first = await t.claimed()
  await t.desk.report(first, [{ seq: 1, type: 'step', tool: 'Legan', label: 'Running Tests', detail: '' }])
  await t.lose()
  assert.deepEqual([(await t.only()).state, (await t.only()).reason], ['failed', 'machine_offline'])
  await t.desk.report(first, [{ ...done()[0], seq: 2 }])
  assert.equal((await t.only()).state, 'done')

  await t.desk.claim([], RUNNER)
  await t.ask('t2')
  const second = await t.claimed()
  await t.desk.report(second, [{ seq: 1, type: 'step', tool: 'Legan', label: 'Running Tests', detail: '' }])
  await t.lose()
  await t.desk.claim([], RUNNER)
  const newer = (await t.ask('t3')).tried
  await t.desk.report(second, [{ ...done()[0], seq: 2 }])
  assert.deepEqual([(await t.only()).run, (await t.only()).state], [newer?.run, 'running'])
})

test('a result that names a file this run did not send, or no commit, does not count', async () => {
  const t = await setup()
  for (const [i, wrong] of [{ checks: [{ ...passed, log: 'fil_other' }] }, { install: { ...passed, log: 'fil_other' } }, { commit: 'main' }].entries()) {
    await t.ask(`t${i}`)
    await t.desk.report(await t.claimed(), done(wrong))
    assert.deepEqual([(await t.only()).state, (await t.only()).reason], ['failed', 'report_unreadable'])
  }
})

test('an account that may not build is refused at the press, and again when a computer takes the work', async () => {
  const t = await setup()
  t.mayBuild(t.person, false)
  assert.deepEqual(await t.refused('t1'), [403, 'build_not_open'])
  t.mayBuild(t.person, true)
  await t.ask('t2')
  t.mayBuild(t.person, false)
  assert.deepEqual(await t.settle(t.desk.claim([], RUNNER)), [])
  assert.deepEqual([(await t.only()).state, (await t.only()).reason], ['failed', 'build_not_open'])
})

test('a try is refused while the factory is off', async () => {
  const t = await setup()
  await t.turn(t.person, false)
  assert.deepEqual(await t.refused('t1'), [403, 'factory_off'])
})

test('a try is refused on a computer that is paused', async () => {
  const t = await setup()
  await t.machines.setPaused(t.person.accountId, t.desk.machineId, true)
  assert.deepEqual(await t.refused('t1'), [409, 'machine_paused'])
})

test('a try is refused on a computer that is offline, and does not wait for it', async () => {
  const t = await setup()
  t.platform.clock.advance(10 * 60_000)
  assert.equal((await t.ask('t1')).code, 'machine_offline')
  assert.deepEqual([await t.tries(), await t.desk.claim([], RUNNER)], [[], []])
})

test('a try is refused on a computer that was removed, or that is another person’s', async () => {
  const t = await setup()
  assert.deepEqual(await t.refused('t1', {}, await t.someone('binh@example.com', 'site')), [409, 'machine_revoked'])
  await t.machines.revoke(t.person.accountId, t.desk.machineId)
  assert.equal((await t.ask('t2')).code, 'machine_revoked')
  assert.deepEqual(await t.tries(), [])
})

test('a try is refused for a repository the computer does not have, can not use, or has no checks for', async () => {
  const t = await setup()
  assert.deepEqual(await t.refused('t1', { repository: 'github.com/kestrel/other' }), [409, 'repo_missing'])
  const held = { key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [{ name: 'Tests', command: 'npm test' }] }
  await t.desk.claim([], { ...RUNNER, repos: [{ ...held, problem: 'The folder is gone from this computer.' }] })
  assert.equal((await t.ask('t2')).code, 'repo_missing')
  await t.desk.claim([], { ...RUNNER, repos: [{ ...held, checks: [] }] })
  assert.equal((await t.ask('t3')).code, 'no_checks')
  assert.deepEqual(await t.tries(), [])
})

test('an older runner is refused at the press, and is never given a try that waits', async () => {
  const t = await setup()
  await t.ask('t1')
  assert.deepEqual(await t.desk.claim([], { version: '0.2.85' }), [])
  assert.equal((await t.claimed()).work?.action, 'checks')
  const s = await setup()
  await s.desk.claim([], { version: '0.2.85' })
  assert.equal((await s.ask('t1')).code, 'runner_outdated')
  assert.deepEqual(await s.tries(), [])
})

for (const router of [true, false]) {
  test(`with ROUTER=${router ? 'on' : 'off'} a try runs only on the computer that was pressed, also when that computer is signed out`, async () => {
    const t = await setup({ router })
    const laptop = await t.computer(t.person, 'Laptop')
    const signedOut = { ...RUNNER, accounts: [], agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet', problem: 'signed_out' }] }
    await laptop.claim([], signedOut)
    const account = (await t.records.snapshot(t.person.accountId)).records.find(r => r.id === laptop.account)
    assert.equal(account?.data?.['state'], 'signed_out')
    const { status, tried } = await t.ask('t1', { machine: laptop.machineId })
    assert.deepEqual([status, tried?.state, tried?.machine], [200, 'running', laptop.machineId])
    assert.deepEqual(await t.desk.claim([], RUNNER), [])
    const [run, ...more] = await laptop.claim([], signedOut)
    assert.ok(run && !more.length)
    assert.deepEqual([run.work?.action, run.model, run.source], ['checks', null, undefined])
    await laptop.report(run, done())
    assert.deepEqual([(await t.only()).machine, (await t.only()).state, (await t.only()).checks], [laptop.machineId, 'done', [passed, failed]])
  })
}

test('a browser can not write, change or remove a result', async () => {
  const t = await setup()
  await t.ask('t1')
  const before = await t.only()
  for (const [i, change] of [{ id: before.id, op: 'patch', data: { state: 'done' } }, { id: 'try-mine', op: 'put', data: { ...before, state: 'done' } }, { id: before.id, op: 'delete' }].entries()) {
    const { body } = await t.call<{ results?: { status: string }[] }>(t.person, 'POST', '/sync/mutations', { mutations: [{ mutationId: `m${i}`, collection: 'checkTries', baseRev: 1, ...change }] })
    assert.equal(body.results?.[0]?.status, 'refused')
  }
  assert.deepEqual(await t.tries(), [before])
})

test('a try asked from a page that was opened before the computer was paired again runs on that computer, once', async () => {
  const t = await setup()
  const desk = await t.computer(t.person, 'Desk', t.desk.token)
  await desk.claim([], RUNNER)
  const { status, tried } = await t.ask('t1')
  assert.deepEqual([status, tried?.machine], [200, desk.machineId])
  assert.equal((await t.ask('t1')).tried?.run, tried?.run)
  assert.equal((await t.ask('t2', { machine: desk.machineId })).tried?.run, tried?.run)
  assert.deepEqual((await desk.claim([], RUNNER)).map(run => run.id), [tried?.run])
})
