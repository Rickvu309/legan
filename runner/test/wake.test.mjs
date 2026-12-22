import assert from 'node:assert/strict'
import test from 'node:test'
import { createApi, Unreachable } from '../api.mjs'
import { alive } from '../home.mjs'
import { calls } from './fake-agents.mjs'
import { eventually, setup, sleep } from './harness.mjs'

const started = (backend, runId) => backend.until(() => backend.events(runId).some(e => e.type === 'started'), 10000, 'started')

function watched(config, plan = [], { answerAfterMs = 0 } = {}) {
  const api = createApi(config)
  const polls = []
  const poll = async (body, signal) => {
    const step = plan.shift()
    const seen = { at: Date.now(), running: body.running, runs: [] }
    polls.push(seen)
    if (step === 'hang') {
      await sleep(600)
      throw new Unreachable(`Couldn't reach ${api.origin}: The operation was aborted due to timeout`)
    }
    if (step === 'fail') throw new Unreachable(`${api.origin} answered 502.`)
    const answer = await api.poll(body, signal)
    seen.runs = (answer?.commands ?? []).flatMap(c => (c.type === 'run' ? [c.run.id] : []))
    if (seen.runs.length && answerAfterMs) await sleep(answerAfterMs)
    return answer
  }
  return { polls, api: { ...api, poll } }
}

test('a poll that hung until it timed out, as after a sleep or a dropped network, is followed by a new poll at once', async t => {
  const { config, start } = await setup(t)
  const seen = watched(config, ['hang'])
  start({ api: seen.api, pollRetryMs: [500, 2000] })
  await eventually(() => seen.polls.length >= 2, 'the poll after the hang')
  const gap = seen.polls[1].at - seen.polls[0].at
  assert.ok(gap < 600 + 250, `the next poll came ${gap} ms after the hung one began`)
})

test('a poll the server failed at once still waits before the next one', async t => {
  const { config, start } = await setup(t)
  const seen = watched(config, ['fail'])
  start({ api: seen.api, pollRetryMs: [1000, 2000] })
  await eventually(() => seen.polls.length >= 2, 'the poll after the failure', 5000)
  const gap = seen.polls[1].at - seen.polls[0].at
  assert.ok(gap >= 900, `the next poll came ${gap} ms after the failed one`)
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
  const { backend, start, dir } = await setup(t, { backend: { transferMs: 3000 } })
  start({ heartbeatMs: 60000 })
  const brief = backend.addFile('brief.md', 'x')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'confirm-1', inputs: [{ fileId: brief, path: 'brief.md' }] })
  await backend.until(() => run.posts > 0, 10000, 'the first report')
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
  await backend.until(() => !alive(pid), 5000, 'the old agent to end')
  assert.equal(calls(dir).length, 2)
  assert.notEqual(calls(dir)[1].pid, pid)
  assert.ok(lines.some(l => l.includes('gave this run out again')))
})

test('a runner whose run went to someone else while it was away sends no files and no done for it, and ends the agent', async t => {
  const { backend, start, dir } = await setup(t)
  start({ heartbeatMs: 60000 })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'loser-1' })
  run.onEvent.push(e => { if (e.type === 'started') backend.loseLease(run.id) })
  await eventually(() => calls(dir).length === 1 && !alive(calls(dir)[0].pid), 'the agent to end')
  await sleep(1000)
  assert.deepEqual(run.uploads, [])
  assert.ok(!backend.events(run.id).some(e => e.type === 'done'))
  assert.equal(run.status, 'lost')
})
