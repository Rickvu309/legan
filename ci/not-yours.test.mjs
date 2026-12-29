import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { HALT_STEP, MARK, failuresOf, markOf, note, noteFor, rerunAfterGreen, rerunPlan, testsOf } from './not-yours.mjs'

const recorded = JSON.parse(readFileSync(join(import.meta.dirname, 'not-yours', 'runs.json'), 'utf8'))
const side = jobs => ({ description: [], unnamed: [], tests: [...new Set(jobs.flatMap(j => testsOf(j.job, j.log)))] })
const mainOf = (name, conclusion = 'failure') => ({ sha: `${recorded[name].mainSha}${'0'.repeat(33)}`, url: 'https://example.test/run', conclusion, tests: side(recorded[name].main).tests })

test('a recorded run is named per failing test, a story by its id and a server test by its title', () => {
  assert.deepEqual(side(recorded.storyOnMain.pr).tests.sort(), ['a11y: pages--initiative-description-fits', 'parity: pages--initiative-description-fits', 'stories: pages--initiative-description-fits'])
  assert.deepEqual(side(recorded.serverOnMain.pr).tests, ['server: every server table has one owning module, its prefix, and no other module names it'])
  assert.ok(side(recorded.commentsOnMain.pr).tests.some(t => t.startsWith('comments: .agents/skills/show-legan/bin/show-legan.mjs:7  part')))
  const journey = ['fail  journeys   40.1s  node ci/journeys.mjs "$LEGAN_ONLY"', '      FAIL email-reply [stand-in:report] Plan for 120 cups a day.', '      FAIL acceptance-channels in 6 s (17 steps passed)', '      1 of 1 journeys failed: acceptance-channels in 9 s'].join('\n')
  assert.deepEqual(testsOf('journeys (acceptance-channels)', journey), ['journeys: acceptance-channels'])
  assert.ok(side(recorded.commentsOnMain.pr).tests.every(t => !/ of \d+ checks failed|^comments: pass /.test(t)))
})

test('a run whose every failure was also failing on main at that time says it is not this change', () => {
  for (const name of ['storyOnMain', 'serverOnMain', 'commentsOnMain']) {
    const result = note(side(recorded[name].pr), mainOf(name))
    assert.equal(result.all, true, name)
    assert.equal(markOf(result.headline), recorded[name].mainSha, name)
    assert.ok(result.lines.slice(1).every(line => line.startsWith('  also on main  ')), name)
  }
  assert.equal(note(side(recorded.storyOnMain.pr), mainOf('storyOnMain')).headline, `${MARK}: every failing test also fails on main at a8bbe4f. If main turns green again on a8bbe4f, this run's failed jobs rerun by themselves. If a fix commit turns it green, node ci/dev.mjs land --follow waits for that and updates this branch so CI tests the fix.`)
})

test('a run that fails its own tests, some of them, an unnamed job or its description is this change', () => {
  const own = note(side(recorded.ownStories.pr), mainOf('ownStories'))
  assert.equal(own.all, false)
  assert.equal(own.headline, null)
  assert.deepEqual(own.lines.slice(1), ['  only here     stories: checks-sessions--delete-workspace', '  only here     stories: checks-assist--code-uses-selected-document'])
  const mixed = side([...recorded.ownStories.pr, ...recorded.storyOnMain.pr])
  assert.equal(note(mixed, mainOf('storyOnMain')).headline, '3 of 5 failing tests also fail on main at a8bbe4f; the rest are this change\'s.')
  assert.equal(note({ ...side(recorded.storyOnMain.pr), unnamed: ['ui'] }, mainOf('storyOnMain')).all, false)
  assert.equal(note({ ...side(recorded.storyOnMain.pr), description: ['pr-body'] }, mainOf('storyOnMain')).all, false)
  assert.equal(note(side(recorded.storyOnMain.pr), { ...mainOf('storyOnMain', 'success'), tests: [] }).all, false)
})

const fakeApi = routes => (...args) => {
  const route = args.filter(a => !a.startsWith('-') && a !== 'POST').at(-1)
  const key = Object.keys(routes).find(k => route.includes(k))
  if (!key) throw new Error(`no route for ${route}`)
  const value = typeof routes[key] === 'function' ? routes[key](args) : routes[key]
  return typeof value === 'string' ? value : JSON.stringify(value)
}

test('the verdict reads only the failing jobs of the run and of main, and says nothing for a stacked PR', () => {
  const reads = []
  const logs = { 11: recorded.storyOnMain.pr[0].log, 21: recorded.storyOnMain.main[1].log }
  const api = fakeApi({
    'runs/1/jobs': { jobs: [{ id: 10, name: 'server', conclusion: 'success' }, { id: 11, name: 'parity (3/3)', conclusion: 'failure' }, { id: 12, name: 'ci', conclusion: 'failure' }] },
    'runs/2/jobs': { jobs: [{ id: 21, name: 'parity (3/3)', conclusion: 'failure' }] },
    'workflows/ci.yml/runs': { workflow_runs: [{ id: 3, conclusion: 'cancelled' }, { id: 2, conclusion: 'failure', head_sha: 'a8bbe4f'.padEnd(40, '0'), html_url: 'u' }] },
    '/logs': args => (reads.push(args[0]), logs[args[0].match(/jobs\/(\d+)/)[1]]),
  })
  assert.equal(noteFor(api, { run: 1, base: 'main' }).all, true)
  assert.equal(reads.length, 2)
  assert.equal(noteFor(() => assert.fail('no call for a stacked PR'), { run: 1, base: 'some-feature' }), null)
})

const run = (id, extra = {}) => ({ id, run_attempt: 1, head_branch: `b${id}`, pull_requests: [{ number: id, base: { ref: 'main' } }], ...extra })
const green = { conclusion: 'success', run_attempt: 2, head_sha: 'a8bbe4f'.padEnd(40, '0'), created_at: '2026-12-18T21:12:21Z' }

test('main green again on the same commit reruns each marked PR run once, and nothing else', () => {
  const candidates = [
    { run: run(1), pr: 1, base: 'main', newest: 1, mark: 'a8bbe4f' },
    { run: run(2), pr: 2, base: 'feature', newest: 2, mark: 'a8bbe4f' },
    { run: run(3, { run_attempt: 2 }), pr: 3, base: 'main', newest: 3, mark: 'a8bbe4f' },
    { run: run(4), pr: 4, base: 'main', newest: 9, mark: 'a8bbe4f' },
    { run: run(5), pr: 5, base: 'main', newest: 5, mark: null },
    { run: run(6), pr: 6, base: 'main', newest: 6, mark: 'ab7b8d8' },
    { run: run(8, { pull_requests: [] }), pr: undefined, base: null, newest: 8, mark: 'a8bbe4f' },
  ]
  const plan = rerunPlan(green, candidates)
  assert.deepEqual(plan.filter(p => p.rerun).map(p => p.run), [1])
  assert.equal(plan.find(p => p.run === 8).why, 'it has no open pull request')
  assert.match(plan.find(p => p.run === 6).why, /turned green through a fix commit a8bbe4f; run node ci\/dev\.mjs land/)
})

test('the rerun step calls rerun-failed-jobs only for marked runs, and only after a green rerun of main', () => {
  const posts = []
  const api = fakeApi({
    'branch=main&event=push': { workflow_runs: [green] },
    'branch=b1&per_page=1': { workflow_runs: [{ id: 1 }] },
    'branch=b5&per_page=1': { workflow_runs: [{ id: 5 }] },
    'status=failure': { workflow_runs: [run(1), run(5), run(7, { pull_requests: [{ number: 7, base: { ref: 'stack' } }] })] },
    'runs/1/jobs': { jobs: [{ id: 100, name: 'ci' }] },
    'runs/5/jobs': { jobs: [{ id: 500, name: 'ci' }] },
    'check-runs/100/annotations': [{ message: 'Process completed with exit code 1.' }, { message: `${MARK}: every failing test also fails on main at a8bbe4f. If main…` }],
    'check-runs/500/annotations': [{ message: 'Failed: server. Read the failing lines with: node ci/dev.mjs land --status' }],
    'rerun-failed-jobs': args => (posts.push(args.at(-1)), ''),
  })
  rerunAfterGreen(api, { now: Date.parse('2026-12-18T22:00:00Z'), out: () => {} })
  assert.deepEqual(posts, ['repos/{owner}/{repo}/actions/runs/1/rerun-failed-jobs'])
  const lines = []
  rerunAfterGreen(fakeApi({ 'branch=main': { workflow_runs: [{ ...green, run_attempt: 1 }] } }), { out: line => lines.push(line) })
  assert.match(lines[0], /first attempt.*nothing is rerun/)
})

test('red-main writes actions only in the jobs that rerun or start runs, and reruns PRs from its own job', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/red-main.yml'), 'utf8')
  const jobs = Object.fromEntries(workflow.slice(workflow.indexOf('\njobs:\n')).split(/\n  (?=[\w-]+:\n)/).slice(1).map(part => [part.split(':')[0], part]))
  assert.deepEqual(Object.keys(jobs), ['settle', 'report', 'culprit', 'rerun'])
  assert.deepEqual(Object.keys(jobs).filter(name => /actions: write/.test(jobs[name])), ['settle', 'culprit', 'rerun'])
  assert.deepEqual(Object.keys(jobs).filter(name => /contents: write/.test(jobs[name])), ['culprit'])
  assert.match(jobs.rerun, /run: node ci\/not-yours\.mjs rerun "\$\{\{ inputs\.branch \|\| 'main' \}\}"/)
  assert.doesNotMatch(workflow.slice(0, workflow.indexOf('\njobs:\n')), /write/)
})

test('a job that only stopped at the start look is no failing test, and its log is not read', () => {
  const read = []
  const api = route => {
    read.push(route)
    if (route.includes('/logs')) return '##[error]Process completed with exit code 1.\n'
    return JSON.stringify({ jobs: [
      { id: 1, name: 'pr-body', conclusion: 'failure', steps: [] },
      { id: 2, name: 'stories (1/24)', conclusion: 'failure', steps: [{ name: HALT_STEP, conclusion: 'failure' }] },
      { id: 3, name: 'server (1/8)', conclusion: 'failure', steps: [{ name: HALT_STEP, conclusion: 'success' }] },
    ] })
  }
  const found = failuresOf(api, 9)
  assert.deepEqual(found.description, ['pr-body'])
  assert.ok(![...found.tests, ...found.unnamed].some(name => name.startsWith('stories')))
  assert.equal(read.filter(route => route.includes('/logs')).length, 1)
})
