import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { decide, follow, pending, recheck, runForPull, settled } from './recheck.mjs'

const failed = { id: 7, status: 'completed', conclusion: 'failure', run_started_at: '2026-12-28T15:19:14Z', updated_at: '2026-12-28T15:23:59Z' }
const jobs = red => ['changes', 'comments', 'title', 'pr-body', 'server', 'ci'].map(name => ({ name, conclusion: red.includes(name) ? 'failure' : 'success' }))

test('a run red only on the body or title, and on ci because of them, is rerun', () => {
  assert.equal(decide(failed, jobs(['pr-body', 'ci'])).rerun, true)
  assert.equal(decide(failed, jobs(['title', 'pr-body', 'ci'])).line, 'ci run 7 failed only on title and pr-body. Rerunning its failed jobs to check the edited title and body.')
})

test('a run also red on a lane, red on no description job, green or missing is left alone', () => {
  assert.equal(decide(failed, jobs(['pr-body', 'server', 'ci'])).all, true)
  assert.equal(decide(failed, jobs(['server', 'ci'])).line, 'ci run 7 failed on server, ci, not on the title or body.')
  assert.equal(decide(failed, jobs(['server', 'ci'])).rerun, false)
  assert.equal(decide({ ...failed, conclusion: 'success' }, jobs([])).rerun, false)
  assert.equal(decide(null, []).rerun, false)
  assert.equal(decide({ ...failed, conclusion: 'cancelled' }, jobs(['pr-body'])).line, 'ci run 7 was cancelled, so the newer run on this PR checks the title and body.')
  assert.equal(decide({ ...failed, conclusion: 'cancelled' }, jobs(['pr-body', 'ci'])).rerun, false)
  assert.equal(decide(failed, [...jobs(['pr-body', 'ci']).map(job => job.name === 'server' ? { ...job, conclusion: 'cancelled' } : job)]).all, true)
  assert.equal(decide({ ...failed, status: 'in_progress' }, []).rerun, false)
})

const open = { state: 'open', head: { sha: 'abc' } }
const newer = { state: 'open', head: { sha: 'def' } }
const running = { ...failed, status: 'in_progress', conclusion: null }

async function edit(options = {}) {
  const reruns = []
  const verdict = await recheck('abc', {
    pr: 3,
    current: number => {
      assert.equal(number, 3)
      return open
    },
    read: () => failed,
    jobs: () => jobs(['pr-body', 'ci']),
    out: () => {},
    ...options,
    rerun: run => reruns.push(run.id),
  })
  assert.equal(verdict.rerun, reruns.length === 1)
  return reruns
}

test('an edit repeats the failed check on the open pull request’s current tip', async () => {
  assert.deepEqual(await edit(), [7])
})

test('recheck uses this pull request’s ci run when another pull request shares the commit', () => {
  const runs = [
    { id: 9, pull_requests: [{ number: 2264 }] },
    { id: 8, pull_requests: [{ number: 2255 }] },
    { id: 7, pull_requests: [] },
  ]
  assert.equal(runForPull(runs, 2255).id, 8)
  assert.equal(runForPull(runs, '2264').id, 9)
  assert.equal(runForPull(runs, 3), null)
})

test('an edit that leaves the title failing does not rerun the halted jobs', async () => {
  const all = []
  const verdict = await recheck('abc', {
    pr: 3,
    current: () => ({ ...open, title: 'bad title for the halt measurement' }),
    read: () => failed,
    jobs: () => jobs(['title', 'server', 'ci']),
    rerun: () => assert.fail('unexpected failed-job rerun'),
    rerunAll: run => all.push(run.id),
    wait: () => assert.fail('unexpected wait'),
    out: () => {},
  })
  assert.equal(verdict.rerun, false)
  assert.equal(verdict.line, 'Skipping ci run 7 because the title still fails.')
  assert.deepEqual(all, [])
})

test('an edit after an early halt reruns the whole run, because the other jobs were cancelled', async () => {
  const cancelled = jobs(['pr-body', 'ci']).map(job => job.name === 'server' ? { ...job, conclusion: 'cancelled' } : job)
  const all = []
  const failedOnly = []
  const verdict = await recheck('abc', {
    pr: 3,
    current: () => open,
    read: () => failed,
    jobs: () => cancelled,
    rerun: run => failedOnly.push(run.id),
    rerunAll: run => all.push(run.id),
    wait: () => assert.fail('unexpected wait'),
    out: () => {},
  })
  assert.equal(verdict.rerun, true)
  assert.equal(verdict.all, true)
  assert.deepEqual(all, [7])
  assert.deepEqual(failedOnly, [])
})

test('an earlier edit leaves the newer tip’s run alone', async () => {
  const latest = { ...failed, head_sha: 'def', id: 8 }
  assert.deepEqual(await edit({ current: () => newer, read: sha => sha === 'abc' ? failed : latest }), [])
})

test('an earlier edit leaves the old run alone while the newer tip awaits its first run', async () => {
  assert.deepEqual(await edit({ current: () => newer, read: sha => sha === 'abc' ? failed : null }), [])
})

test('a push during the job lookup ends the recheck before the repeat', async () => {
  let pull = open
  assert.deepEqual(await edit({
    current: () => pull,
    jobs: () => {
      pull = newer
      return jobs(['pr-body', 'ci'])
    },
  }), [])
  assert.equal(pull, newer)
})

test('a closed pull request leaves its run alone', async () => {
  assert.deepEqual(await edit({ current: () => ({ ...open, state: 'closed' }) }), [])
})

function slot(event, sha, attempt, number) {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  const group = workflow.match(/^concurrency:\n  group: (.+)$/m)[1]
  const github = {
    event_name: event,
    event: { pull_request: number ? { number, head: { sha } } : {} },
    sha: number ? 'merge-' + sha : sha,
    run_attempt: String(attempt),
    ref_name: 'main',
  }
  const format = (pattern, ...values) => pattern.replace(/\{(\d+)\}/g, (_, i) => values[i])
  return group.replace(/\$\{\{ (.+?) \}\}/g, (_, expression) => runInNewContext(expression, { github, format }))
}

test('first attempts share a slot per pull request and repeats share a separate slot per tip', () => {
  const first = slot('pull_request', 'abc', 1, 3)
  const next = slot('pull_request', 'def', 1, 3)
  const repeat = slot('pull_request', 'abc', 2, 3)
  assert.equal(first, next)
  assert.notEqual(repeat, next)
  assert.equal(repeat, slot('pull_request', 'abc', 3, 3))
  assert.notEqual(repeat, slot('pull_request', 'def', 2, 3))
  assert.notEqual(first, slot('pull_request', 'abc', 1, 4))
  assert.notEqual(repeat, slot('pull_request', 'abc', 2, 4))
})

test('main pushes and merge queue runs keep their existing slots', () => {
  assert.equal(slot('push', 'abc', 1), 'ci-push-abc')
  assert.equal(slot('push', 'def', 1), 'ci-push-def')
  assert.notEqual(slot('push', 'abc', 1), slot('push', 'def', 1))
  assert.equal(slot('push', 'abc', 2), 'ci-push-abc-attempt-2')
  assert.equal(slot('merge_group', 'abc', 1), 'ci-merge_group-abc')
  assert.equal(slot('merge_group', 'abc', 2), 'ci-merge_group-abc')
})

test('an edit made while ci runs exits at once and leaves the rerun to the finished run', async () => {
  const reruns = []
  const lines = []
  const verdict = await recheck('abc', { pr: 3, current: () => open, read: () => running, jobs: () => jobs(['title']), rerun: run => reruns.push(run.id), out: line => lines.push(line) })
  assert.equal(verdict.rerun, false)
  assert.deepEqual(reruns, [])
  assert.deepEqual(lines, ['ci run 7 is still running.'])
})

test('a finished ci run reruns failed title or body jobs only when the title or body changed while it ran', async () => {
  const during = [{ created_at: '2026-12-28T15:19:44Z', job: 'success' }]
  const later = [{ created_at: '2026-12-28T15:24:10Z', job: 'success' }]
  const skipped = [{ created_at: '2026-12-28T15:19:44Z', job: 'skipped' }]
  assert.equal(pending(failed, during), true)
  assert.equal(pending(failed, later), false)
  assert.equal(pending(failed, skipped), false)
  assert.equal(pending(failed, []), false)

  const reruns = []
  const hit = await follow('abc', { pr: 3, current: () => open, read: () => failed, jobs: () => jobs(['title', 'ci']), edited: () => true, rerun: run => reruns.push(run.id), out: () => {} })
  assert.equal(hit.rerun, true)
  assert.deepEqual(reruns, [7])

  const missed = []
  const lines = []
  const skip = await follow('abc', { pr: 3, current: () => open, read: () => failed, jobs: () => jobs(['title', 'ci']), edited: () => false, rerun: run => missed.push(run.id), out: line => lines.push(line) })
  assert.equal(skip.rerun, false)
  assert.deepEqual(missed, [])
  assert.deepEqual(lines, ['ci run 7 finished, and this pull request had no title or body edit while it ran.'])
})

test('a follow-up after ci passed or was cancelled leaves the run alone', async () => {
  for (const [run, listed] of [
    [{ ...failed, conclusion: 'success' }, jobs([])],
    [{ ...failed, conclusion: 'cancelled' }, jobs(['pr-body'])],
  ]) {
    const reruns = []
    const verdict = await follow('abc', { pr: 3, current: () => open, read: () => run, jobs: () => listed, edited: () => true, rerun: item => reruns.push(item.id), rerunAll: item => reruns.push(item.id), out: () => {} })
    assert.equal(verdict.rerun, false)
    assert.deepEqual(reruns, [])
  }
})

test('a follow-up after a title or body failure that stopped the other jobs reruns the whole run', async () => {
  const all = []
  const verdict = await follow('abc', { pr: 3, current: () => open, read: () => failed, jobs: () => jobs(['pr-body', 'server', 'ci']), edited: () => true, rerun: () => assert.fail('unexpected failed-job rerun'), rerunAll: item => all.push(item.id), out: () => {} })
  assert.equal(verdict.rerun, true)
  assert.equal(verdict.all, true)
  assert.deepEqual(all, [7])
})

test('a follow-up leaves the run alone when the pull request tip changed', async () => {
  const reruns = []
  const verdict = await follow('abc', { pr: 3, current: () => newer, read: () => failed, jobs: () => jobs(['pr-body', 'ci']), edited: () => true, rerun: run => reruns.push(run.id), out: () => {} })
  assert.equal(verdict.rerun, false)
  assert.deepEqual(reruns, [])
})

const during = states => Object.entries(states).map(([name, conclusion]) => ({ name, conclusion }))

test('while ci runs, the edit job ends as soon as no end of the run can be rerun for the title or body', async () => {
  for (const [states, line] of [
    [{ title: 'success', 'pr-body': 'success', server: null, ci: null }, 'ci run 7 is still running, and its title and pr-body jobs already passed, so no end of it is rerun.'],
    [{ title: 'success', 'pr-body': 'success', server: 'failure', ci: null }, 'ci run 7 is still running and has already failed on server. Fix that and push: the new run checks the title and body again.'],
    [{ title: null, 'pr-body': null, 'journeys (group-1)': 'cancelled' }, 'ci run 7 is still running and has already failed on journeys (group-1). Fix that and push: the new run checks the title and body again.'],
  ]) {
    const lines = []
    const verdict = await recheck('abc', { pr: 3, current: () => open, read: () => running, jobs: () => during(states), rerun: () => assert.fail('nothing is rerun'), out: text => lines.push(text) })
    assert.equal(verdict.rerun, false)
    assert.deepEqual(lines, [line])
  }
})

test('while ci runs, a cancelled sibling after a title or body failure is left for the finished run', () => {
  assert.equal(settled(running, during({ title: 'success', 'pr-body': 'failure', 'journeys (group-1)': 'cancelled' })), null)
})

test('while ci runs, a title or body job that is red, not done or not listed yet is left for the finished run', () => {
  for (const states of [{ title: 'success', 'pr-body': 'failure', server: null }, { title: 'success', 'pr-body': null }, { title: 'success' }, {}, { title: 'failure', 'pr-body': 'success', server: 'success', ci: 'failure' }]) {
    assert.equal(settled(running, during(states)), null, JSON.stringify(states))
  }
})

test('every early end is one the whole wait would have reached too', () => {
  const ends = ['success', 'failure']
  for (const title of ends) for (const body of ends) for (const lane of ends) {
    const all = during({ title, 'pr-body': body, server: lane, ci: [title, body, lane].includes('failure') ? 'failure' : 'success' })
    const seen = all.map(job => job.name === 'ci' || (job.name === 'server' && lane === 'success') ? { ...job, conclusion: null } : job)
    const early = settled(running, seen)
    const late = decide({ ...failed, conclusion: all.at(-1).conclusion }, all)
    if (early) assert.equal(late.rerun, false, JSON.stringify(all))
  }
})

test('the description workflow reruns only on a title or body edit, with the least it needs', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/description.yml'), 'utf8')
  assert.match(workflow, /pull_request:\n {4}types: \[edited\]/)
  assert.match(workflow, /workflow_run:\n {4}workflows: \[ci\]\n {4}types: \[completed\]/)
  assert.match(workflow, /github\.event\.changes\.title \|\| github\.event\.changes\.body/)
  assert.match(workflow, /github\.event\.workflow_run\.event == 'pull_request'/)
  assert.match(workflow, /github\.event\.workflow_run\.conclusion == 'failure'/)
  assert.match(workflow, /actions: write/)
  assert.match(workflow, /pull-requests: read/)
  assert.ok(workflow.includes('PR: ${{ github.event.pull_request.number || github.event.workflow_run.pull_requests[0].number }}'))
  assert.ok(workflow.includes('HEAD_SHA: ${{ github.event.pull_request.head.sha || github.event.workflow_run.head_sha }}'))
  assert.doesNotMatch(workflow, /contents: write|pull-requests: write/)
  assert.match(workflow, /run: node ci\/recheck\.mjs/)
  assert.doesNotMatch(workflow, /timeout-minutes: 25/)
})
