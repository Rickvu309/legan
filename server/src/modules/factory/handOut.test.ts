import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkCheck, WorkSpec } from '../../../../shared/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { CHECKS_BUILDS_FROM, oneBefore } from '../machines/testing/install.ts'
import { evidence, REPO, setupBuilds } from './testing/builds.ts'

type Bench = Awaited<ReturnType<typeof setupBuilds>>
type Runner = { version: string; repos: object[] }

const runner = (version: string, online = true): Runner => ({ version, repos: [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [{ name: 'Links', command: 'npm run links', online }] }] })
const NEW = runner(CHECKS_BUILDS_FROM)
const OLD = runner(oneBefore(CHECKS_BUILDS_FROM))
const OLD_TRY = runner('0.2.85')
const OFFLINE_CHECKS = runner(oneBefore(CHECKS_BUILDS_FROM), false)
const waits: WorkCheck = { name: 'Links', command: 'npm run links', status: 'not_run', exitCode: null, durationMs: null, log: null, reason: 'It needs the internet, and this build changed the code.', online: true, waits: true }

const only = ([run, ...more]: RunSpec[]): RunSpec => {
  assert.ok(run && !more.length)
  return run
}
const build = async (s: Bench, request = 'b1', from = NEW) => {
  await s.desk.claim([], from)
  assert.equal((await s.press(request)).status, 200)
}
const given = async (s: Bench, from = NEW) => {
  const run = only(await s.desk.claim([], from))
  s.platform.clock.advance(5_000)
  return run
}
const pressed = async (s: Bench) => {
  await build(s)
  await s.desk.report(only(await s.desk.claim([], NEW)), [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ checks: [waits] }) }])
  assert.equal((await s.settle(s.call(s.person, 'POST', `/factory/attempts/${s.id}:1/checks`, { requestId: 'p1', install: null }))).status, 200)
}
const tried = async (s: Bench) => {
  await s.desk.claim([], NEW)
  assert.equal((await s.settle(s.call(s.person, 'POST', '/factory/checks', { requestId: 't1', machine: s.desk.machineId, repository: REPO }))).status, 200)
}
const lineAgain = async (s: Bench) => {
  await given(s)
  s.platform.clock.advance(10 * 60_000)
  await s.runs.sweep()
}

const WAYS: Array<[string, string, (s: Bench) => Promise<unknown>, Runner?]> = [
  ['the first build', 'build', s => build(s)],
  ['a build after one that failed', 'build', async s => {
    await build(s)
    await s.desk.report(only(await s.desk.claim([], NEW)), [{ seq: 1, type: 'failed', error: 'x' }])
    await build(s, 'b2')
  }],
  ['a build with the person’s answer', 'build', async s => {
    await build(s)
    const run = only(await s.desk.claim([], NEW))
    await s.desk.report(run, [{ seq: 1, type: 'question', text: 'Which time zone?' }])
    await s.settle(s.runs.answer(s.person.accountId, run.id, { text: 'UTC' }))
  }],
  ['a build whose hand-out got no answer', 'build', async s => { await build(s, 'b1', OFFLINE_CHECKS); await given(s, OFFLINE_CHECKS) }],
  ['a build that is back in line after its time ran out', 'build', async s => { await build(s); await lineAgain(s) }],
  ['a press', 'run these checks', pressed],
  ['a press whose hand-out got no answer', 'run these checks', async s => { await pressed(s); await given(s) }],
  ['a press that is back in line after its time ran out', 'run these checks', async s => { await pressed(s); await lineAgain(s) }],
  ['a try', 'run these checks', tried, OLD_TRY],
  ['a try whose hand-out got no answer', 'run these checks', async s => { await tried(s); await given(s) }, OLD_TRY],
]

for (const router of [false, true]) for (const [way, does, prepare, older = OLD] of WAYS) test(`${way} goes only to a Legan that can do it, and says why it waits, ${router ? 'with' : 'without'} the router`, async () => {
  const s = await setupBuilds({}, { router })
  await prepare(s)
  assert.deepEqual(await s.desk.claim([], older), [], 'the older one gets nothing')
  const inLine = async () => (await s.records.snapshot(s.person.accountId)).records.filter(r => r.collection === 'agentRuns' && r.data?.['state'] === 'queued')
  const [waiting, ...others] = await inLine()
  assert.ok(waiting && !others.length)
  const reason = async () => (await inLine())[0]?.data?.['queuedReason']
  const expected = `Legan on “Desk” is too old to ${does}. It updates itself when it is idle, or you can update it there, and the work begins.`
  for (let i = 0; i < 6; i++) await s.runs.sweep()
  assert.equal(await reason(), expected)
  assert.deepEqual(await s.desk.claim([], older), [], 'also when it asks again')
  assert.equal(only(await s.desk.claim([], NEW)).id, waiting.id)
  assert.deepEqual(await inLine(), [])
})

test('a build that goes back in line has its reason at once', async () => {
  const s = await setupBuilds()
  await build(s, 'b1', OFFLINE_CHECKS)
  const run = await given(s, OFFLINE_CHECKS)
  assert.deepEqual(await s.desk.claim([], OLD), [])
  const now = await s.runs.get(s.person.accountId, run.id)
  assert.deepEqual([now?.state, now?.queuedReason], ['queued', 'Legan on “Desk” is too old to build. It updates itself when it is idle, or you can update it there, and the work begins.'])
})

for (const router of [false, true]) test(`builds that wait for a newer Legan hold up no other work, ${router ? 'with' : 'without'} the router`, async () => {
  const s = await setupBuilds({}, { router })
  const { accountId } = s.person
  await s.desk.claim([], NEW)
  for (const n of [1, 2, 3, 4, 5]) {
    const work: WorkSpec = { action: 'build', order: `wor_${n}`, key: `WO-${n}`, attempt: 1, title: 'x', repository: REPO, branch: `legan/wo-${n}`, from: null, account: s.desk.account, proxy: null }
    await s.runs.start(accountId, { sessionId: `wo-${n}`, requestId: `r${n}`, message: 'Attempt 1', prompt: 'Build it.', agent: 'claude', machineId: s.desk.machineId, work, ...(router && { pick: { source: `${s.desk.account}/1`, machine: s.desk.machineId } }) })
  }
  const chat = await s.runs.start(accountId, { sessionId: 'chat', requestId: 'chat', message: 'Hi', agent: 'claude', machineId: s.desk.machineId })
  assert.equal(only(await s.desk.claim([], OLD)).id, chat.id)
})
