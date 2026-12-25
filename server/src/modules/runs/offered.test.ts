import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { LATEST_RUNNER_VERSION, setPollHold, type RunnerCommand } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { holdsRuns } from './store.ts'
import { CLAUDE, newAccount, setup, sharedAccounts } from './testing/setup.ts'

const HOLD_MS = 12_000
const AT_ONCE_MS = 6000
const NOTHING: unknown[] = []
const REPO = 'github.com/acme/app'
const BUILDER = { commands: true, repos: [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github' }] }
const DOCUMENT = {}
const BUILD: Partial<StartInput> = { prompt: 'Build it.', work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add the job', repository: REPO, from: null, account: 'agac_1', proxy: null } }

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const runsOf = (commands: RunnerCommand[]) => commands.flatMap(c => (c.type === 'run' ? [c.run] : []))

async function connected() {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  const told = { ...BUILDER, accounts: sharedAccounts([CLAUDE]) }
  const poll = async (agents: unknown[] = [CLAUDE], running: string[] = [], of = token) => runsOf(await s.poll(of, running, agents, told))
  const held = async (holdMs: number, agents: unknown[] = [CLAUDE], of = token) => {
    const { commands } = await s.heldPoll(holdMs, of, [], agents, told)
    return { runs: commands.then(runsOf) }
  }
  await poll()
  const start = (more: Partial<StartInput> = {}) => s.start(accountId, { machineId, ...more })
  const hold = async (apartMs: number, olderAgents: unknown[], newerAgents: unknown[], holdMs = HOLD_MS) => {
    const { runs: older } = await held(holdMs, olderAgents)
    s.platform.clock.advance(apartMs)
    const { runs: newer } = await held(holdMs, newerAgents)
    return { older, newer }
  }
  const confirm = async (runId: string, leaseToken: string | undefined) => (await s.report(token, runId, leaseToken ?? '', [])).status
  const state = async (runId: RunId) => (await s.runs.get(accountId, runId))?.state
  return { ...s, accountId, token, machineId, poll, held, start, hold, confirm, state }
}

for (const [kind, more] of [['document run', DOCUMENT], ['build', BUILD]] as const) {
  test(`a ${kind} handed to a poll its computer has dropped reaches the poll it holds now, at once, and once received it is never handed out again`, async () => {
    for (let round = 0; round < 5; round++) {
      const s = await connected()
      const { newer } = await s.hold(1000, [CLAUDE], [CLAUDE])
      const began = performance.now()
      const run = await s.start(more)
      const [spec] = await newer
      const took = performance.now() - began
      assert.equal(spec?.id, run.id)
      assert.ok(took < AT_ONCE_MS, `round ${round} took ${took} ms`)
      assert.equal(await s.confirm(run.id, spec?.leaseToken), 200)
      setPollHold(s.platform, 0)
      s.platform.clock.advance(1000)
      assert.deepEqual(await s.poll([CLAUDE], [run.id]), [])
      assert.equal(await s.confirm(run.id, spec?.leaseToken), 200)
    }
  })
}

test('a run whose claim is still being written when the newer poll looks reaches that poll once the claim is done', async () => {
  const s = await connected()
  const { promise: gate, resolve: open } = Promise.withResolvers<void>()
  const { promise: claiming, resolve: began } = Promise.withResolvers<void>()
  s.runs.tools(async () => {
    began()
    await gate
    return null
  })
  const { older, newer } = await s.hold(1000, [CLAUDE], NOTHING)
  const run = await s.start()
  await claiming
  await pause(300)
  open()
  const [[dead], [live]] = await Promise.all([older, newer])
  assert.deepEqual([dead?.id, live?.id], [run.id, run.id])
  assert.equal(await s.confirm(run.id, live?.leaseToken), 200)
  assert.equal(await s.confirm(run.id, dead?.leaseToken), 409)
})

test('a dropped poll that wakes after the newer poll got the run takes nothing', async () => {
  const s = await connected()
  const { older, newer } = await s.hold(1000, NOTHING, [CLAUDE], 3000)
  const run = await s.start()
  const [spec] = await newer
  assert.equal(spec?.id, run.id)
  await s.start({ agent: 'codex' })
  s.platform.clock.advance(5000)
  await s.start({ agent: 'codex' })
  assert.deepEqual(await older, [])
  assert.equal(await s.confirm(run.id, spec?.leaseToken), 200)
})

test('a run the computer received stays with it when a dropped poll reached the server after the live one', async () => {
  const s = await connected()
  const { older: live, newer: late } = await s.hold(5, [CLAUDE], NOTHING, 3000)
  const run = await s.start()
  const [spec] = await live
  await pause(300)
  assert.equal(await s.confirm(run.id, spec?.leaseToken), 200)
  s.platform.clock.advance(5000)
  await s.start()
  assert.deepEqual(await late, [])
  assert.equal(await s.confirm(run.id, spec?.leaseToken), 200)
})

test('of two polls that came almost together, the newer gets the run when a second passes with no sign that it was received', async () => {
  const s = await connected()
  const { older, newer } = await s.hold(5, [CLAUDE], NOTHING)
  const run = await s.start()
  assert.equal((await older)[0]?.id, run.id)
  await pause(300)
  const began = performance.now()
  s.platform.clock.advance(1000)
  assert.equal((await newer)[0]?.id, run.id)
  assert.ok(performance.now() - began < AT_ONCE_MS)
})

test('a stop asked after a dropped poll took the run ends it, and the newer poll gets no run', async () => {
  const s = await connected()
  const { older, newer } = await s.hold(5, [CLAUDE], NOTHING)
  const run = await s.start()
  assert.equal((await older)[0]?.id, run.id)
  await s.runs.stop(s.accountId, run.id)
  s.platform.clock.advance(1000)
  for (const end = performance.now() + AT_ONCE_MS; performance.now() < end && (await s.state(run.id)) !== 'stopped';) await pause(50)
  assert.equal(await s.state(run.id), 'stopped')
  await s.platform.close()
  assert.deepEqual(await newer, [])
})

test('two computers of one account wake for each other’s runs and take only their own', async () => {
  const s = await connected()
  const desk = await s.pair(s.accountId, 'Desk')
  const { runs: laptops } = await s.held(2000)
  const { runs: desks } = await s.held(2000, [CLAUDE], desk.token)
  s.platform.clock.advance(5000)
  const mine = await s.start()
  assert.deepEqual((await laptops).map(run => run.id), [mine.id])
  assert.deepEqual(await desks, [])
  const again = s.poll([CLAUDE], [mine.id])
  const theirs = await s.start({ machineId: desk.machineId })
  assert.deepEqual((await s.poll([CLAUDE], [], desk.token)).map(run => run.id), [theirs.id])
  assert.deepEqual(await again, [])
})

test('the runner this server gives out holds a run, on every system but Windows', () => {
  for (const [agent, first, before] of [['claude', '0.2.30', '0.2.29'], ['codex', '0.2.34', '0.2.33']] as const) {
    for (const os of ['Ubuntu 24.04', 'macOS 15.2']) {
      assert.equal(holdsRuns(agent, { runnerVersion: LATEST_RUNNER_VERSION, os }), true)
      assert.equal(holdsRuns(agent, { runnerVersion: first, os }), true)
      for (const runnerVersion of [null, before, '0.1.99', 'x']) assert.equal(holdsRuns(agent, { runnerVersion, os }), false)
    }
    for (const os of ['Windows 11 Pro', 'windows', 'Windows Server 2022 Datacenter', null]) {
      assert.equal(holdsRuns(agent, { runnerVersion: LATEST_RUNNER_VERSION, os }), false)
      assert.equal(holdsRuns(agent, { runnerVersion: before, os }, true), false)
    }
    assert.equal(holdsRuns(agent, { runnerVersion: LATEST_RUNNER_VERSION, os: 'Windows 11 Pro' }, true), true)
  }
})
