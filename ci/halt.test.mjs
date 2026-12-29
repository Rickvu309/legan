import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gate, look, start, stoppable } from './halt.mjs'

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

test('one look names the failed gate for the jobs after it, and a jobs list error lets them run', () => {
  const env = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_RUN_ATTEMPT: '2' }
  const out = () => {}
  assert.equal(look({ env, out, jobs: () => [job('title', 'completed', 'failure'), job('pr-body', 'in_progress')] }), '2:title')
  assert.equal(look({ env, out, jobs: () => [job('title', 'in_progress'), job('pr-body', 'queued')] }), '')
  assert.equal(look({ env, out, jobs: () => { throw new Error('jobs list failed') } }), '')
  assert.equal(look({ env: { GITHUB_EVENT_NAME: 'push' }, out, jobs: () => assert.fail('push runs do not list jobs') }), '')
})

test('a job stops on a look of its own attempt, and a rerun of failed jobs does not stop on an earlier one', () => {
  assert.equal(start({ HALT: '1:title and pr-body', GITHUB_RUN_ATTEMPT: '1' }), 'title and pr-body')
  assert.equal(start({ HALT: '1:title', GITHUB_RUN_ATTEMPT: '2' }), null)
  assert.equal(start({ HALT: '', GITHUB_RUN_ATTEMPT: '1' }), null)
  assert.equal(start({ GITHUB_RUN_ATTEMPT: '1' }), null)
})

test('halt.mjs has no process-kill path and starts no background watcher', () => {
  const source = readFileSync(new URL('./halt.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /pkill|taskkill|Runner\.Worker|detached/)
  assert.match(source, /Usage: node ci\/halt\.mjs look\|start\|report/)
})
