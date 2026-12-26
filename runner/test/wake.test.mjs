import assert from 'node:assert/strict'
import test from 'node:test'
import { createApi, Unreachable } from '../api.mjs'
import { alive } from '../home.mjs'
import { within } from './clock.mjs'
import { calls } from './fake-agents.mjs'
import { eventually, setup, sleep, WIDE } from './harness.mjs'

const HOUR = 60 * 60 * 1000
const started = (backend, runId) => backend.until(() => backend.events(runId).some(e => e.type === 'started'), WIDE, 'started')

function watched(config, plan = [], { answerAfterMs = 0 } = {}) {
  const api = createApi(config)
  const polls = []
  const poll = async (body, signal) => {
    const step = plan.shift()
    const seen = { running: body.running, runs: [] }
    polls.push(seen)
    if (step?.hang) {
      step.hang()
      throw new Unreachable(`Couldn't reach ${api.origin}: The operation was aborted due to timeout`)
    }
    if (step === 'fail') throw new Unreachable(`${api.origin} answered 500.`, 500)
    const answer = await api.poll(body, signal)
    seen.runs = (answer?.commands ?? []).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
    if (seen.runs.length && answerAfterMs) await sleep(answerAfterMs)
    return answer
  }
  return { polls, api: { ...api, poll } }
}

test('a poll that hung until it timed out, as after a sleep or a dropped network, is followed by a new poll at once', async t => {
  const { config, start } = await setup(t)
  const clock = Date.now
  let hung = 0
  const up = performance.now.bind(performance)
  t.mock.method(Date, 'now', () => clock() + hung)
  t.mock.method(performance, 'now', () => up() + hung)
  const seen = watched(config, [{ hang: () => { hung = HOUR } }])
  const again = Promise.withResolvers()
  const poll = (...args) => {
    if (hung) again.resolve()
    return seen.api.poll(...args)
  }
  start({ api: { ...seen.api, poll }, gapRetryMs: [HOUR], clock })
  await within(WIDE, again.promise, 'the poll after the hang')
})

test('after a wake the next poll comes at once, also when the runner was waiting between two polls', async t => {
  const { config, start } = await setup(t)
  let slept = 0
  const seen = watched(config, ['fail'])
  const { lines } = start({ api: seen.api, pollRetryMs: [HOUR], wakeCheckMs: 50, clock: () => Date.now() + slept })
  await eventually(() => lines.some(l => l.endsWith('Trying again.')), 'the failed poll')
  await sleep(300)
  assert.equal(seen.polls.length, 1)
  slept = HOUR
  await eventually(() => seen.polls.length >= 2, 'the poll after the wake', 10_000)
})

test('a poll the server failed at once still waits before the next one', async t => {
  const { config, start } = await setup(t)
  const seen = watched(config, ['fail'])
  const { lines } = start({ api: seen.api, pollRetryMs: [HOUR] })
  await eventually(() => lines.some(l => l.endsWith('Trying again.')), 'the failed poll')
  await sleep(1000)
  assert.equal(seen.polls.length, 1)
})

test('every poll after the one that handed out a run lists that run, even when the answer was slow to arrive', async t => {
  const { backend, config, start } = await setup(t)
  const seen = watched(config, [], { answerAfterMs: 500 })
  start({ api: seen.api, heartbeatMs: 60000 })
  const run = backend.queueRun({ prompt: '[wait]', folder: 'order-1' })
  await started(backend, run.id)
  const handed = seen.polls.findIndex(p => p.runs.includes(run.id))
  await eventually(() => seen.polls.length >= handed + 4, 'three more polls')
  assert.ok(handed >= 0)
  for (const later of seen.polls.slice(handed + 1)) assert.ok(later.running.includes(run.id), JSON.stringify(later.running))
})

test('the runner tells the server it has a run as soon as it takes it, before the agent says anything', async t => {
  const { backend, start, dir } = await setup(t)
  backend.holdTransfers('input')
  start({ heartbeatMs: 60000 })
  const brief = backend.addFile('brief.md', 'x')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'confirm-1', inputs: [{ fileId: brief, path: 'brief.md' }] })
  await backend.until(() => run.posts > 0, WIDE, 'the first report')
  assert.deepEqual(backend.events(run.id), [])
  assert.deepEqual(calls(dir), [])
})

test('a run the server gives out again under a new lease ends the old copy and runs under the new one', async t => {
  const { backend, start, dir } = await setup(t)
  const { lines } = start({ heartbeatMs: 60000 })
  const first = backend.queueRun({ prompt: '[wait]', folder: 'again-1' })
  await started(backend, first.id)
  const { pid } = calls(dir)[0]
  const second = backend.queueRun({ id: first.id, prompt: '[wait]', folder: 'again-1' })
  await started(backend, second.id)
  await backend.until(() => !alive(pid), WIDE, 'the old agent to end')
  assert.equal(calls(dir).length, 2)
  assert.notEqual(calls(dir)[1].pid, pid)
  assert.ok(lines.some(l => l.includes('gave this run out again')))
})

test('a runner whose run went to someone else while it was away sends no files and no done for it, and ends the agent', async t => {
  const { backend, config, start } = await setup(t)
  const api = createApi(config)
  const tried = []
  let agent
  t.after(() => agent?.kill('SIGKILL'))
  const events = (runId, leaseToken, batch, options) => {
    if (runId === run.id) {
      if (batch.length) {
        agent ??= runner.runs.get(runId).child
        backend.loseLease(runId)
      }
      tried.push(...batch.map(e => e.type))
    }
    return api.events(runId, leaseToken, batch, options)
  }
  const artifact = (runId, leaseToken, path, ...rest) => {
    if (runId === run.id) tried.push(path)
    return api.artifact(runId, leaseToken, path, ...rest)
  }
  const { runner } = start({ api: { ...api, events, artifact }, heartbeatMs: 60000, killGraceMs: WIDE })
  const run = backend.queueRun({ prompt: '[interrupt-done] write', folder: 'loser-1' })
  await eventually(() => agent && (agent.exitCode ?? agent.signalCode) !== null, 'the agent to end')
  await eventually(() => !runner.runs.has(run.id), 'the runner to let the run go')
  const next = backend.queueRun({ prompt: 'write a note', folder: 'loser-2' })
  await backend.settled(next.id)
  assert.equal(next.status, 'done')
  assert.ok(tried.includes('started'), 'the runner reported to the server after it lost the run')
  assert.deepEqual(tried.filter(what => !['started', 'text'].includes(what)), [])
  assert.deepEqual([run.status, run.uploads, backend.events(run.id)], ['lost', [], []])
})

for (const lost of ['request', 'answer']) {
  test(`a run that finishes while a heartbeat hangs still delivers its result (the ${lost} is lost)`, async t => {
    const { backend, config, start, dir } = await setup(t)
    const api = createApi(config)
    let hung = 0
    const events = async (runId, leaseToken, batch, options) => {
      if (batch.length || !calls(dir).length || hung) return api.events(runId, leaseToken, batch, options)
      hung++
      if (lost === 'answer') await api.events(runId, leaseToken, batch, options)
      await eventually(() => runner.runs.get(runId).state === 'settling' && !alive(calls(dir)[0].pid), 'the result to wait while the heartbeat hangs')
      throw new Unreachable(`Couldn't reach ${api.origin}: The operation was aborted due to timeout`)
    }
    const { runner } = start({ api: { ...api, events }, heartbeatMs: 200 })
    const run = backend.queueRun({ prompt: '[streamed] [pause]', folder: `hung-${lost}` })
    await backend.settled(run.id)
    assert.deepEqual([run.status, hung, calls(dir).length], ['done', 1, 1])
  })

  test(`a confirm that is lost is sent again, and only then the agent starts, once (the ${lost} is lost)`, async t => {
    const { backend, config, start, dir } = await setup(t)
    const api = createApi(config)
    let posts = 0
    const events = async (runId, leaseToken, batch, options) => {
      if (++posts > 1) return api.events(runId, leaseToken, batch, options)
      if (lost === 'answer') await api.events(runId, leaseToken, batch, options)
      await sleep(500)
      assert.equal(calls(dir).length, 0)
      throw new Unreachable(`Couldn't reach ${api.origin}: The operation was aborted due to timeout`)
    }
    start({ api: { ...api, events }, heartbeatMs: 60000 })
    const run = backend.queueRun({ prompt: 'write a note', folder: `lost-${lost}` })
    await backend.settled(run.id)
    assert.deepEqual([run.status, calls(dir).length], ['done', 1])
  })
}

test('a confirm that hangs gives way to the first events after a few seconds, not after the full request timeout', async t => {
  const { backend, start } = await setup(t)
  start({ heartbeatMs: 60000, beatTimeoutMs: 500 })
  backend.dropEvents('hang')
  const run = backend.queueRun({ prompt: '[wait]', folder: 'hung-beat' })
  await started(backend, run.id)
  const at = route => backend.log.find(l => l.route === route).at
  const waited = at('event') - at('POST /api/runner/runs/:/events')
  assert.ok(waited < 20000, `the first events came ${waited} ms after the confirm that hung`)
})

test('the agent of a run given out again starts only after the old agent has exited', async t => {
  const { backend, start, dir } = await setup(t)
  start({ heartbeatMs: 60000, killGraceMs: 1500 })
  const first = backend.queueRun({ prompt: '[wait] [ignore-term]', folder: 'overlap-1' })
  await started(backend, first.id)
  const { pid } = calls(dir)[0]
  const second = backend.queueRun({ id: first.id, prompt: '[wait]', folder: 'overlap-1' })
  const overlap = []
  const watching = setInterval(() => { if (calls(dir).length > 1) overlap.push(alive(pid)) }, 5)
  await started(backend, second.id).finally(() => clearInterval(watching))
  assert.equal(calls(dir).length, 2)
  assert.ok(!overlap.includes(true), 'both agents were alive at once')
})
