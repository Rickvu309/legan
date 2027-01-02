import assert from 'node:assert/strict'
import { test } from 'node:test'
import { waitFor } from '../../platform/testing/index.ts'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, setPollHold, type RunnerCommand } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { holdsRuns } from './store.ts'
import { CLAUDE, setup, sharedAccounts, type Setup } from './testing/setup.ts'

const HOLD_MS = 12_000
const AT_ONCE_MS = 6000
const HELD_WITHIN_MS = 10_000
const NOTHING: unknown[] = []
const REPO = 'github.com/acme/app'
const BUILDER = { commands: true, repos: [{ key: REPO, name: 'app', defaultBranch: 'main', host: 'github' }] }
const DOCUMENT = {}
const BUILD: Partial<StartInput> = { prompt: 'Build it.', work: { action: 'build', order: 'wor_1', key: 'WO-1', attempt: 1, title: 'Add the job', repository: REPO, from: null, account: 'agac_1', proxy: null } }

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const runsOf = (commands: RunnerCommand[]) => commands.flatMap(c => (c.type === 'run' ? [c.run] : []))

function holder({ db }: Setup['platform']) {
  let looks = 0
  const { tx } = db
  db.tx = async fn => {
    let ofPoll = false
    const result = await tx(inner => fn({
      ...inner,
      query: (sql, params) => {
        ofPoll ||= sql.includes('set stop_sent_at')
        return inner.query(sql, params)
      },
    }))
    if (ofPoll) looks++
    return result
  }
  return async <T>(ask: () => Promise<T>) => {
    const before = looks
    const isHeld = () => looks > before
    const answer = ask()
    for (const end = performance.now() + HELD_WITHIN_MS; !isHeld(); await pause(5)) assert.ok(performance.now() < end, 'the server never held the poll')
    return { answer }
  }
}

async function connected() {
  const s = await setup()
  const accountId = (await testSignIn(s.app, s.platform)).accountId
  const held = holder(s.platform)
  const { token, machineId } = await s.pair(accountId)
  const poll = async (agents: unknown[] = [CLAUDE], running: string[] = [], of = token) => runsOf(await s.poll(of, running, agents, { ...BUILDER, accounts: sharedAccounts([CLAUDE]) }))
  await poll()
  const start = (more: Partial<StartInput> = {}) => s.start(accountId, { machineId, ...more })
  const hold = async (apartMs: number, olderAgents: unknown[], newerAgents: unknown[], holdMs = HOLD_MS) => {
    setPollHold(s.platform, holdMs)
    const { answer: older } = await held(() => poll(olderAgents))
    s.platform.clock.advance(apartMs)
    const { answer: newer } = await held(() => poll(newerAgents))
    return { older, newer }
  }
  const confirm = async (runId: string, leaseToken: string | undefined) => (await s.report(token, runId, leaseToken ?? '', [])).status
  const state = async (runId: RunId) => (await s.runs.get(accountId, runId))?.state
  return { ...s, accountId, token, machineId, poll, start, held, hold, confirm, state }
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
    await waitFor('the test to allow the claim to finish', gate)
    return null
  }, { path: '/api/tools', tools: [] })
  const { older, newer } = await s.hold(1000, [CLAUDE], NOTHING)
  const run = await s.start()
  try {
    await waitFor('the older poll to begin writing its claim', claiming, { during: older })
    await pause(300)
  } finally {
    open()
  }
  const [[dead], [live]] = await waitFor('both polls to finish after the claim', Promise.all([older, newer]))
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
  setPollHold(s.platform, 2000)
  const { answer: laptops } = await s.held(() => s.poll())
  const { answer: desks } = await s.held(() => s.poll([CLAUDE], [], desk.token))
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

async function stoppable() {
  const s = await connected()
  setPollHold(s.platform, 0)
  const run = await s.start()
  const [spec] = await s.poll()
  assert.equal(await s.confirm(run.id, spec?.leaseToken), 200)
  const ask = async (heard: string[] | null, { of = s.token, running = [run.id] as string[] } = {}) => {
    s.platform.clock.advance(1000)
    const res = await s.request('POST', '/api/runner/poll', { token: of, body: { agents: [CLAUDE], running, version: LATEST_RUNNER_VERSION, ...(heard && { stopping: heard }) } })
    return ((await res.json()) as { commands: RunnerCommand[] }).commands
  }
  return { ...s, run, ask, stop: () => s.runs.stop(s.accountId, run.id), STOP: [{ type: 'stop', runId: run.id }] }
}

test('a stop taken by a poll the runner has cut comes with its next poll, and once the runner says it heard, never again', async () => {
  const s = await stoppable()
  setPollHold(s.platform, HOLD_MS)
  const { answer: cut } = await s.held(() => s.ask([]))
  await s.stop()
  assert.deepEqual(await cut, s.STOP)
  assert.deepEqual(await s.ask([]), s.STOP)
  setPollHold(s.platform, 0)
  for (const wait of [0, 9000, 60_000]) {
    s.platform.clock.advance(wait)
    assert.deepEqual(await s.ask([s.run.id]), [])
  }
  assert.equal(await s.state(s.run.id), 'stopping')
})

test('a stop taken by a poll the runner has cut reaches the newer poll that is held already', async () => {
  for (let round = 0; round < 5; round++) {
    const s = await stoppable()
    setPollHold(s.platform, HOLD_MS)
    await s.held(() => s.ask([]))
    const { answer: newer } = await s.held(() => s.ask([]))
    const began = performance.now()
    await s.stop()
    assert.deepEqual(await newer, s.STOP)
    assert.ok(performance.now() - began < AT_ONCE_MS)
  }
})

test('a runner that doesn’t say what it heard is told a stop again after ten seconds, as before', async () => {
  const s = await stoppable()
  await s.stop()
  assert.deepEqual(await s.ask(null), s.STOP)
  s.platform.clock.advance(8000)
  assert.deepEqual(await s.ask(null), [])
  assert.deepEqual(await s.ask(null), s.STOP)
})

test('a stop comes again when the runner restarts or is updated before the run has ended', async () => {
  const s = await stoppable()
  await s.stop()
  assert.deepEqual(await s.ask(null), s.STOP)
  assert.deepEqual(await s.ask([]), s.STOP, 'updated to a runner that says what it heard')
  assert.deepEqual(await s.ask([s.run.id]), [])
  assert.deepEqual(await s.ask([]), s.STOP, 'restarted')
  assert.deepEqual(await s.ask([s.run.id]), [])
  assert.deepEqual(await s.ask(null), [], 'back to an older runner')
  s.platform.clock.advance(10_000)
  assert.deepEqual(await s.ask(null), s.STOP)
})

test('what a computer says it heard changes nothing for another run or another computer, and stops no run', async () => {
  const s = await stoppable()
  const desk = await s.pair(s.accountId, 'Desk')
  assert.deepEqual(await s.ask([s.run.id, 'run_made_up', 'x']), [])
  assert.equal(await s.state(s.run.id), 'running')
  await s.stop()
  assert.deepEqual(await s.ask([], { of: desk.token }), [], 'only the computer that holds the run is told')
  await s.ask([s.run.id], { of: desk.token })
  assert.deepEqual(await s.ask(['run_made_up', 'x']), s.STOP)
  assert.deepEqual(await s.ask([s.run.id]), [])
  assert.equal(await s.state(s.run.id), 'stopping')
})
