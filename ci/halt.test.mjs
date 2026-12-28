import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gate, start, stoppable } from './halt.mjs'

const job = (name, status, conclusion = null) => ({ name, status, conclusion })

test('a failed title or body stops the start look, and two green gates let the job continue', () => {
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

test('the start look fails the step when a gate already failed, and a jobs list error leaves the job running', async () => {
  const failed = await start({
    env: { GITHUB_EVENT_NAME: 'pull_request' },
    jobs: () => [job('title', 'completed', 'failure'), job('pr-body', 'in_progress')],
  })
  assert.equal(failed.stop, true)
  const pending = await start({
    env: { GITHUB_EVENT_NAME: 'pull_request' },
    jobs: () => [job('title', 'in_progress'), job('pr-body', 'queued')],
  })
  assert.equal(pending.stop, false)
  const missed = await start({
    env: { GITHUB_EVENT_NAME: 'pull_request' },
    jobs: () => {
      throw new Error('jobs list failed')
    },
  })
  assert.equal(missed.stop, false)
  const skipped = await start({
    env: { GITHUB_EVENT_NAME: 'push' },
    jobs: () => assert.fail('push runs do not list jobs'),
  })
  assert.equal(skipped.stop, false)
  process.exitCode = 0
})

test('halt.mjs has no process-kill path and starts no background watcher', () => {
  const source = readFileSync(new URL('./halt.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /pkill|taskkill|Runner\.Worker|detached/)
  assert.match(source, /Usage: node ci\/halt\.mjs start\|report/)
})
