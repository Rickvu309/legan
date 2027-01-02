import assert from 'node:assert/strict'
import test from 'node:test'
import { Unreachable, createApi } from '../api.mjs'
import { HOURS, ownClock } from './clock.mjs'
import { CACHED, eventually, gated, rememberAccounts, setup, sleep } from './harness.mjs'

const beating = { backend: { beatMs: 100, holdMs: 1000, joins: false } }

test('a poll whose server beats and then goes quiet is given up after two missed beats, and a run sent meanwhile starts at once', async t => {
  const ctx = await setup(t, beating)
  const { backend, start } = ctx
  await rememberAccounts(ctx)
  backend.pollModes.push(null, 'quiet')
  start({ pollRetryMs: [60000], gapRetryMs: [50] })
  await eventually(() => backend.pollTimes.length === 2, 'the quiet poll')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'quiet-1' })
  await backend.settled(run.id)
  const gap = backend.pollTimes[2] - backend.pollTimes[1]
  assert.ok(gap >= 2100 && gap < 20000, `the next poll came after ${gap} ms`)
})

test('once a server is known to beat, a poll it never answers is given up as soon', async t => {
  const ctx = await setup(t, beating)
  const { backend, start } = ctx
  await rememberAccounts(ctx)
  backend.pollModes.push(null, 'silent')
  start({ gapRetryMs: [50] })
  await eventually(() => backend.pollTimes.length === 3, 'the poll after the silent one')
  const gap = backend.pollTimes[2] - backend.pollTimes[1]
  assert.ok(gap >= 2100 && gap < 20000, `the next poll came after ${gap} ms`)
})

test('a poll that beats is held to its end, and one whose beats never come through or that never beats is not cut short', async t => {
  await Promise.all([[100, false], [100, true], [0, false]].map(async ([beatMs, buffered]) => {
    const { backend, start } = await setup(t, { backend: { beatMs, buffered, holdMs: 4000, joins: false } })
    const { runner } = start()
    await eventually(() => backend.pollTimes.length === 3, 'the third poll')
    const gap = backend.pollTimes[2] - backend.pollTimes[1]
    assert.ok(gap >= 3900, `beat ${beatMs}, buffered ${buffered}: the next poll came after ${gap} ms`)
    await runner.close()
  }))
})

test('an answer cut off in the middle is a failed poll, not an empty one', async t => {
  const { backend, config } = await setup(t, beating)
  backend.pollModes.push('cut')
  await assert.rejects(createApi(config).poll({ agents: [], running: [] }), /cut off/)
})

test('after a gap in which the server is down, the runner polls again within seconds however long the gap was', async t => {
  const { backend, start } = await setup(t)
  backend.pollModes.push(...Array.from({ length: 12 }, () => ({ status: 502 })))
  start({ pollRetryMs: [60000], gapRetryMs: [100, 200] })
  await eventually(() => backend.pollTimes.length > 12, 'the poll after the gap')
})

test('after server errors, as during a restart, the runner polls again within seconds', async t => {
  const { backend, start } = await setup(t)
  backend.pollModes.push(...[500, 521, 500, 503, 500, 522, 500, 500].map(status => ({ status })))
  start({ pollRetryMs: [60000], gapRetryMs: [100, 200] })
  await eventually(() => backend.pollTimes.length > 8, 'the poll after the errors')
})

test('a computer that slept polls again at once, even while the old poll still looks open', async t => {
  const { backend, start } = await setup(t, { backend: { holdMs: 600000 } })
  let jump = 0
  const { lines } = start({ wakeCheckMs: 50, clock: () => Date.now() + jump })
  let before = 0
  await eventually(async () => {
    before = backend.pollTimes.length
    await sleep(600)
    return before > 0 && backend.pollTimes.length === before
  }, 'a poll that stays open')
  jump = 90000
  await eventually(() => backend.pollTimes.length === before + 1, 'the poll after the wake')
  assert.ok(lines.some(l => l.includes('asleep')))
})

test('a runner that learned the beats settles back to full holds when the server is rolled back to one without them', async t => {
  const { backend, start } = await setup(t, beating)
  const { lines } = start({ gapRetryMs: [50] })
  await eventually(() => lines.some(l => l.includes('sign of life')), 'the runner to learn the beats')
  backend.behave({ beatMs: 0, holdMs: 5000 })
  const before = backend.pollTimes.length
  await eventually(() => backend.pollTimes.length >= before + 7, 'the polls after the rollback', 60000)
  const gaps = backend.pollTimes.slice(1).map((at, i) => at - backend.pollTimes[i])
  assert.ok(gaps.slice(-2).every(gap => gap >= 4900), `the last polls were held in full: ${gaps}`)
  assert.equal(lines.filter(l => l.includes('went quiet')).length, 1)
  assert.ok(lines.some(l => l.startsWith('Polling ')))
})

test('a new agent list, a wake and a silent server each end the open poll and are logged as what they are', async t => {
  const { backend, home, start, dir } = await setup(t, { backend: { beatMs: 100, holdMs: 600000 } })
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  let jump = 0
  const { lines } = start({ wakeCheckMs: 50, gapRetryMs: [50], clock: () => Date.now() + jump })
  const since = async (label, act) => {
    const polls = backend.pollTimes.length
    const from = lines.length
    await act()
    await eventually(() => backend.pollTimes.length > polls, label)
    return lines.slice(from).filter(l => /asleep|quiet|poll http/i.test(l) && !l.startsWith('Polling'))
  }
  await eventually(() => lines.some(l => l.includes('sign of life')), 'the first beat')
  assert.deepEqual(await since('the poll with the new list', () => probe.open()), [])
  assert.deepEqual(await since('the poll after the wake', () => { jump = 90000 }), ['This computer was asleep. Polling again.'])
  backend.pollModes.push('quiet')
  await since('the poll that goes quiet', () => { jump = 180000 })
  const quiet = await since('the poll after the silence', () => {})
  assert.equal(quiet.length, 1)
  assert.match(quiet[0], /went quiet\. Trying again\.$/)
})

test('after a poll that failed the next one comes in its time, also when the clock jumps back', async t => {
  const { config, start } = await setup(t)
  const setClock = ownClock(t)
  const api = createApi(config)
  const { poll } = api
  const times = []
  api.poll = async (...args) => {
    times.push(performance.now())
    if (times.length > 1) return poll(...args)
    setClock(-HOURS)
    throw new Unreachable('No answer in this test.')
  }
  start({ api, gapRetryMs: [200] })
  await eventually(() => times.length > 1, 'the next poll', 10_000)
  assert.ok(times[1] - times[0] < 10_000)
})

async function quietRun(t, options) {
  const ctx = await setup(t)
  const api = createApi(ctx.config)
  const { events } = api
  let beats = 0
  api.events = (runId, leaseToken, batch, ...rest) => {
    if (!batch.length) beats++
    return events(runId, leaseToken, batch, ...rest)
  }
  const { runner } = ctx.start({ api, ...options })
  const run = ctx.backend.queueRun({ prompt: '[wait]', folder: 'quiet-run' })
  await eventually(() => ctx.backend.events(run.id).some(({ type }) => type === 'started') && !runner.runs.get(run.id)?.pending.length, 'a job that says nothing more')
  return { beats: () => beats, between: () => !runner.runs.get(run.id).flushing }
}

test('a job that says nothing keeps telling Legan that it goes on, also when the clock jumps back', async t => {
  const setClock = ownClock(t)
  const { beats, between } = await quietRun(t, { heartbeatMs: 300 })
  await eventually(() => beats() > 1 && between(), 'the first signs of life')
  setClock(-HOURS)
  const before = beats()
  await eventually(() => beats() >= before + 3, 'the signs of life after the jump', 10_000)
})

test('a job tells Legan at once that it goes on when the computer has slept', async t => {
  let jump = 0
  const { beats } = await quietRun(t, { heartbeatMs: 600_000, wakeCheckMs: 50, clock: () => Date.now() + jump })
  await sleep(300)
  const before = beats()
  jump = 90_000
  await eventually(() => beats() > before, 'the sign of life after the wake', 10_000)
})

const reportsOf = backend => backend.log.filter(({ route }) => route === 'POST /api/runner/runs/:/events').map(({ line }) => line)

for (const [name, beatMs] of [['in one piece', 0], ['after signs of life', 100]]) test(`the first report of a run goes over the connection that brought the run, when the poll is answered ${name}`, async t => {
  const { backend, start } = await setup(t, { backend: { beatMs, holdMs: 600000, joins: false } })
  start({ heartbeatMs: 60000 })
  await eventually(() => backend.pollTimes.length > 0, 'a poll')
  await sleep(300)
  const run = backend.queueRun({ prompt: 'write a note', folder: 'line-1' })
  await eventually(() => reportsOf(backend).length > 0, 'the first report')
  assert.equal(reportsOf(backend)[0], run.broughtOver)
  await backend.settled(run.id)
})

test('a run whose connection ends right behind the poll starts within a second', async t => {
  const { backend, start } = await setup(t, { backend: { holdMs: 600000, joins: false } })
  backend.pollModes.push(...Array(20).fill('closes'))
  start({ retryMs: [250, 500, 1000] })
  await eventually(() => backend.pollTimes.length > 0, 'a poll')
  await sleep(300)
  const began = Date.now()
  const run = backend.queueRun({ prompt: 'write a note', folder: 'line-2' })
  await eventually(() => run.posts > 0, 'the first report')
  assert.ok(Date.now() - began < 1000, `the first report came after ${Date.now() - began} ms`)
  await backend.settled(run.id)
})

test('a poll that follows a cut one at once still hands its connection to the run it brings', async t => {
  const { backend, config } = await setup(t, { backend: { holdMs: 60_000 } })
  const api = createApi(config)
  const report = { agents: [], running: [] }
  for (let round = 1; round <= 5; round++) {
    const cut = new AbortController()
    const first = api.poll(report, cut.signal).catch(() => null)
    await eventually(() => backend.pollTimes.length === 2 * round - 1, 'the poll that is cut')
    cut.abort()
    const next = api.poll(report)
    await eventually(() => backend.pollTimes.length === 2 * round, 'the next poll')
    await first
    const run = backend.queueRun({ prompt: 'write a note', folder: `cut-${round}` })
    const { commands: [{ run: { id, leaseToken } }] } = await next
    await api.events(id, leaseToken, [{ seq: 1, type: 'started', sessionId: 'a' }], { line: api.takeLine() })
    assert.equal(reportsOf(backend).at(-1), run.broughtOver, `round ${round}`)
  }
})
