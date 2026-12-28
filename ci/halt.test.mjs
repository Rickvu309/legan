import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gate, start, stoppable, watch } from './halt.mjs'

const job = (name, status, conclusion = null) => ({ name, status, conclusion })

test('a failed title or body stops the watch, and two green gates let it finish', () => {
  assert.deepEqual(gate([job('title', 'completed', 'success'), job('pr-body', 'completed', 'failure')]), { stop: true, done: true, failed: ['pr-body'] })
  assert.deepEqual(gate([job('title', 'completed', 'failure'), job('pr-body', 'in_progress')]), { stop: true, done: true, failed: ['title'] })
  assert.deepEqual(gate([job('title', 'completed', 'success'), job('pr-body', 'completed', 'success')]), { stop: false, done: true, failed: [] })
  assert.deepEqual(gate([job('title', 'in_progress'), job('pr-body', 'queued')]), { stop: false, done: false, failed: [] })
})

test('halt leaves changes, halt and ci running and names every other live job', () => {
  const live = stoppable([
    job('changes', 'in_progress'),
    job('static (checks)', 'in_progress'),
    job('title', 'completed', 'failure'),
    job('pr-body', 'completed', 'failure'),
    job('halt', 'in_progress'),
    job('ci', 'queued'),
    job('journeys (group-1)', 'queued'),
    job('comments', 'completed', 'success'),
  ])
  assert.deepEqual(live.map(item => item.name), ['static (checks)', 'journeys (group-1)'])
})

test('watch stops as soon as a gate fails and does not stop the runner in tests', async () => {
  const stops = []
  const seen = await watch({
    jobs: () => [job('title', 'completed', 'success'), job('pr-body', 'completed', 'failure')],
    stop: () => stops.push('stop'),
    sleep: () => assert.fail('unexpected wait'),
  })
  assert.equal(seen.stop, true)
  assert.deepEqual(stops, ['stop'])
})

test('the first look fails the step without killing the runner, and a jobs list error leaves the job running', async () => {
  const stops = []
  const failed = await start({
    env: { GITHUB_EVENT_NAME: 'pull_request' },
    jobs: () => [job('title', 'completed', 'failure'), job('pr-body', 'in_progress')],
    stop: () => stops.push('stop'),
    sleep: () => assert.fail('unexpected wait'),
  })
  assert.equal(failed.stop, true)
  assert.deepEqual(stops, [])
  const missed = await start({
    env: { GITHUB_EVENT_NAME: 'pull_request' },
    jobs: () => {
      throw new Error('jobs list failed')
    },
    stop: () => stops.push('stop'),
    sleep: () => assert.fail('unexpected wait'),
  })
  assert.equal(missed.stop, false)
  process.exitCode = 0
})
