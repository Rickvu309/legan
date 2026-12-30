import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { DAILY, MAX_COMMITS, SEARCH_MARK, between, blame, daily, failingStories, find, lanesOf, prOf, report, settle, spread, storiesIn, TELLS } from './culprit.mjs'

const recorded = JSON.parse(readFileSync(join(import.meta.dirname, 'not-yours', 'runs.json'), 'utf8'))
const sha = n => String(n).repeat(40).slice(0, 40)

function fakeGh(routes) {
  const calls = []
  const api = (...args) => {
    const route = args.find(a => a.startsWith('repos/'))
    const at = args.indexOf('-X')
    const method = at >= 0 ? args[at + 1] : 'GET'
    const fields = Object.fromEntries(args.flatMap((a, i) => ['-f', '-F'].includes(a) ? [args[i + 1].split(/=(.*)/s).slice(0, 2)] : []))
    calls.push({ method, route, fields })
    const key = Object.keys(routes).find(k => `${method} ${route}`.startsWith(k) || (!k.includes(' ') && route.includes(k) && method === 'GET'))
    if (!key) throw new Error(`no route for ${method} ${route}`)
    const value = typeof routes[key] === 'function' ? routes[key]({ method, route, fields, calls }) : routes[key]
    return typeof value === 'string' ? value : JSON.stringify(value ?? {})
  }
  return { api, calls, made: method => calls.filter(c => c.method === method) }
}

const RUNS = 'workflows/ci.yml/runs'
const run = (id, conclusion, attempt = 1, extra = {}) => ({ id, conclusion, run_attempt: attempt, head_sha: sha(id), html_url: `https://gh.test/runs/${id}`, created_at: `2026-12-23T0${id}:00:00Z`, updated_at: `2026-12-23T0${id}:30:00Z`, head_branch: 'main', ...extra })
const quiet = () => {}

test('a main run that fails on its first attempt has only its failed jobs rerun, and only by its own event', () => {
  const gh = fakeGh({ [RUNS]: { workflow_runs: [run(9, 'cancelled'), run(8, 'failure')] }, 'POST repos/{owner}/{repo}/actions/runs/8/rerun-failed-jobs': '' })
  assert.equal(settle(gh.api, { trigger: 8, out: quiet }).state, 'rerun')
  assert.deepEqual(gh.made('POST').map(c => c.route), ['repos/{owner}/{repo}/actions/runs/8/rerun-failed-jobs'])
  assert.match(gh.calls[0].route, /branch=main&event=push&status=completed&per_page=100/)
  const older = fakeGh({ [RUNS]: { workflow_runs: [run(8, 'failure')] } })
  assert.equal(settle(older.api, { trigger: 7, out: quiet }).state, 'wait')
  assert.equal(older.made('POST').length, 0)
  const again = fakeGh({ [RUNS]: { workflow_runs: [run(8, 'failure', 2)] } })
  assert.equal(settle(again.api, { trigger: 8, out: quiet }).state, 'red')
  assert.equal(again.made('POST').length, 0)
})

test('a main run that passes on its rerun is green and its first attempt\'s failures become shaky entries', () => {
  const log = recorded.serverOnMain.pr[0].log
  const gh = fakeGh({
    [RUNS]: { workflow_runs: [run(8, 'success', 2)] },
    'runs/8/attempts/1/jobs': { jobs: [{ id: 81, name: 'server', conclusion: 'failure' }, { id: 82, name: 'windows', conclusion: 'cancelled' }, { id: 83, name: 'ci', conclusion: 'failure' }] },
    'jobs/81/logs': log,
  })
  const result = settle(gh.api, { trigger: 8, out: quiet })
  assert.equal(result.state, 'green')
  assert.equal(result.flake.url, 'https://gh.test/runs/8')
  assert.deepEqual(result.flake.records.map(r => [r.lane, r.name, r.own]), [
    ['server', 'every server table has one owning module, its prefix, and no other module names it', false],
    ['windows', 'job windows', false],
  ])
  assert.match(result.flake.records[0].error, /then passed when its failed jobs ran once more/)
  assert.equal(settle(fakeGh({ [RUNS]: { workflow_runs: [run(8, 'success', 1)] } }).api, { trigger: 8, out: quiet }).flake, null)
  assert.equal(settle(fakeGh({ [RUNS]: { workflow_runs: [run(8, 'success', 2)] } }).api, { trigger: 6, out: quiet }).flake, null)
})

const issues = list => list.map(i => JSON.stringify(i)).join('\n')

test('the red issue waits for the rerun, then opens once, and a green run closes it', () => {
  const first = fakeGh({ [RUNS]: { workflow_runs: [run(8, 'failure')] }, 'repos/{owner}/{repo}/issues?': '' })
  assert.deepEqual(report(first.api, { out: quiet }), { issue: null, search: false })
  assert.equal(first.made('POST').length, 0)
  const opened = fakeGh({
    [RUNS]: { workflow_runs: [run(8, 'failure', 2)] },
    'repos/{owner}/{repo}/issues?': issues([{ number: 3, title: 'Shaky tests and stories' }]),
    'runs/8/jobs': { jobs: [{ name: 'static', conclusion: 'failure' }, { name: 'ci', conclusion: 'failure' }, { name: 'ui', conclusion: 'success' }] },
    'POST repos/{owner}/{repo}/issues': { number: 12 },
  })
  assert.deepEqual(report(opened.api, { out: quiet }), { issue: 12, search: true, run: 8 })
  const body = opened.made('POST')[0].fields.body
  assert.equal(opened.made('POST')[0].fields.title, 'main is red')
  assert.match(body, /failed again when its failed jobs ran once more \(attempt 2\)/)
  assert.match(body, /\n- static\n/)
  assert.doesNotMatch(body, /- ci\n/)
  const searched = fakeGh({
    [RUNS]: { workflow_runs: [run(9, 'failure', 2)] },
    'repos/{owner}/{repo}/issues?': issues([{ number: 12, title: 'main is red' }]),
    'repos/{owner}/{repo}/issues/12/comments': `${SEARCH_MARK} 8\nCulprit: aaaaaaa`,
    'repos/{owner}/{repo}/issues/12': 'body of run https://gh.test/runs/8',
    'runs/9/jobs': { jobs: [{ name: 'static', conclusion: 'failure' }] },
    'POST repos/{owner}/{repo}/issues/12/comments': {},
  })
  assert.deepEqual(report(searched.api, { out: quiet }), { issue: 12, search: false, run: 9 })
  assert.equal(searched.made('POST').length, 1)
  const green = fakeGh({
    [RUNS]: { workflow_runs: [run(10, 'success', 2)] },
    'repos/{owner}/{repo}/issues?': issues([{ number: 12, title: 'main is red' }]),
    'POST repos/{owner}/{repo}/issues/12/comments': {},
    'PATCH repos/{owner}/{repo}/issues/12': {},
  })
  report(green.api, { out: quiet })
  assert.match(green.made('POST')[0].fields.body, /^Green again at .* after its failed jobs ran once more/)
  assert.deepEqual(green.made('PATCH')[0].fields, { state: 'closed' })
})

test('failed jobs map to remote lanes, and story jobs with no named story and jobs no lane runs are named as not run', () => {
  assert.deepEqual(lanesOf(['static', 'stories (2/3)', 'stories (2/3)', 'journeys (acceptance-channels)', 'server', 'comments', 'pr-body', 'install (macos-15)']), {
    lanes: [
      { task: 'static', options: {}, label: 'static' },
      { task: 'journeys', options: {}, label: 'journeys' },
      { task: 'server', options: {}, label: 'server' },
    ],
    skipped: ['stories (2/3)', 'comments', 'pr-body', 'install (macos-15)'],
  })
})

const STORY_LOG = [
  '2026-12-23T06:57:00.0000000Z fail  stories    419.1s  node scripts/check-stories.mjs storybook-static --narrow --with-a11y --shard 2/10',
  '2026-12-23T06:57:00.0000000Z     862/876 stories passed (light)',
  '2026-12-23T06:57:00.0000000Z     a11y: left 1 entry to the stories lane, which reports their render, play and console failures: pages--c.',
  ...Array.from({ length: 12 }, (_, k) => `2026-12-23T06:57:00.0000000Z       pages-many--story-${k}: timed out`),
  '2026-12-23T06:57:00.0000000Z       pages--a [a11y]: Elements must only use supported ARIA attributes',
  '2026-12-23T06:57:00.0000000Z       pages--b: expect(element).toBeVisible()',
].join('\n')

test('failing story ids come from the whole job log, and a story lane with a job that names none is not probed', () => {
  assert.deepEqual(storiesIn(STORY_LOG), [...Array.from({ length: 12 }, (_, k) => `pages-many--story-${k}`), 'pages--a', 'pages--b'])
  assert.deepEqual(storiesIn('      pages--work-home [probe] failed: Still changing after 5000ms\n      pages--issue [rhythm] h1 clips the issue ID'), ['pages--work-home', 'pages--issue'])
  const passed = '    40/42 stories passed (light)\n'
  const logs = { 1: `${passed}      pages--b: timed out`, 2: `${passed}      pages--a [a11y]: bad`, 3: 'Error: No matching entries in storybook-static', 5: '      pages--d: timed out' }
  const api = route => logs[route.split('/').at(-2)]
  const stories = failingStories(api, [
    { id: 1, name: 'stories (2/10)', conclusion: 'failure' },
    { id: 2, name: 'stories (5/10)', conclusion: 'failure' },
    { id: 3, name: 'parity (1/7)', conclusion: 'failure' },
    { id: 4, name: 'static', conclusion: 'failure' },
  ])
  assert.deepEqual(stories, { stories: new Set(['pages--b', 'pages--a']), parity: null })
  assert.deepEqual(failingStories(api, [{ id: 5, name: 'parity (2/7)', conclusion: 'failure' }]), { parity: null })
  assert.deepEqual(lanesOf(['stories (2/10)', 'stories (5/10)', 'parity (1/7)', 'static'], stories), {
    lanes: [
      { task: 'stories', options: { only: '^(?:pages--a|pages--b)$' }, label: 'stories' },
      { task: 'static', options: {}, label: 'static' },
    ],
    skipped: ['parity (1/7)'],
  })
  const many = new Set(Array.from({ length: 30 }, (_, k) => `pages-long-name--story-${k}`))
  assert.deepEqual(lanesOf(['stories (3/10)'], { stories: many }), { lanes: [], skipped: ['stories (3/10)'] })
})

test('at most 20 commits are picked, evenly, with the first and the last', () => {
  const items = Array.from({ length: 45 }, (_, k) => k)
  const picked = spread(items, MAX_COMMITS)
  assert.equal(picked.length, MAX_COMMITS)
  assert.equal(picked[0].at, 0)
  assert.equal(picked.at(-1).at, 44)
  assert.deepEqual(spread([1, 2], MAX_COMMITS).map(p => p.at), [0, 1])
})

test('the culprit is the first failing commit right after the last passing one', () => {
  const commits = Array.from({ length: 6 }, (_, k) => ({ sha: sha(k + 1) }))
  const t = (at, verdict) => ({ at, verdict })
  assert.deepEqual(blame(commits, [t(0, 'pass'), t(1, 'pass'), t(2, 'fail'), t(3, 'fail'), t(5, 'fail')]), { culprit: sha(3), from: 2, to: 2, shaky: [] })
  assert.deepEqual(blame(commits, [t(0, 'fail'), t(1, 'pass'), t(2, 'fail'), t(5, 'fail')]), { culprit: sha(3), from: 2, to: 2, shaky: [sha(1)] })
  assert.deepEqual(blame(commits, [t(0, 'pass'), t(1, 'unknown'), t(2, 'fail'), t(5, 'fail')]), { culprit: null, from: 1, to: 2, shaky: [] })
  assert.deepEqual(blame(commits, [t(0, 'fail'), t(5, 'fail')]), { culprit: sha(1), from: 0, to: 0, shaky: [] })
  assert.deepEqual(blame(commits, [t(0, 'pass'), t(5, 'fail')]), { culprit: null, from: 1, to: 5, shaky: [] })
  assert.equal(prOf('feat(x): thing (#1063)\n\nbody (#4)'), '1063')
  assert.equal(prOf('wip'), null)
})

function remoteGh({ commits, fails, notStarted = [], setupFails = [], timeouts = [], logs = {} }) {
  let next = 500
  const byRun = new Map()
  return fakeGh({
    'repos/{owner}/{repo}/compare/': { status: 'ahead', commits },
    'POST repos/{owner}/{repo}/git/refs': ({ fields }) => {
      if (notStarted.some(s => fields.sha === s)) throw new Error('HTTP 422 Reference already exists')
      return { ref: fields.ref }
    },
    'POST repos/{owner}/{repo}/actions/workflows/remote.yml/dispatches': ({ fields }) => {
      const id = next++
      byRun.set(id, { sha: fields['inputs[sha]'], task: fields['inputs[task]'], options: fields['inputs[options]'], ref: fields.ref })
      return { workflow_run_id: id, html_url: `https://gh.test/runs/${id}` }
    },
    'repos/{owner}/{repo}/actions/runs/': ({ route }) => {
      const [id, rest] = route.split('actions/runs/')[1].split('/')
      const r = byRun.get(Number(id))
      const setup = setupFails.includes(r.sha) || timeouts.includes(r.sha)
      const failed = fails.includes(r.sha) && !setup
      if (rest?.startsWith('jobs')) return { jobs: [{ id: Number(id), name: 'remote', steps: [{ name: 'Run ./.github/actions/setup-app', conclusion: setup ? (timeouts.includes(r.sha) ? 'cancelled' : 'failure') : 'success' }, { name: 'Run node ci/remote.mjs run', conclusion: setup ? 'skipped' : failed ? 'failure' : 'success' }] }] }
      return { id: Number(id), status: 'completed', conclusion: timeouts.includes(r.sha) ? 'timed_out' : setup || failed ? 'failure' : 'success', html_url: `https://gh.test/runs/${id}` }
    },
    'repos/{owner}/{repo}/actions/jobs/': ({ route }) => logs[byRun.get(Number(route.split('/').at(-2))).sha] ?? '',
    'DELETE repos/{owner}/{repo}/git/refs/heads/': '',
  })
}

test('a search runs each lane on each commit on its own scratch ref, names the break and deletes every ref', async () => {
  const commits = [1, 2, 3].map(k => ({ sha: sha(k), commit: { message: `change ${k} (#10${k})` } }))
  const gh = remoteGh({ commits, fails: [sha(2), sha(3)] })
  const result = await between(gh.api, { good: sha(0), bad: sha(3), lanes: lanesOf(['static']).lanes, scope: 'x', wait: async () => {}, out: quiet })
  assert.equal(result.culprit, sha(2))
  const refs = gh.made('POST').filter(c => c.route.endsWith('git/refs')).map(c => c.fields.ref)
  assert.deepEqual(refs, ['refs/heads/remote/culprit-x/1111111/static', 'refs/heads/remote/culprit-x/2222222/static', 'refs/heads/remote/culprit-x/3333333/static'])
  assert.deepEqual(gh.made('DELETE').map(c => `refs/heads/${c.route.split('git/refs/heads/')[1]}`), refs)
  const dispatches = gh.made('POST').filter(c => c.route.endsWith('dispatches'))
  assert.deepEqual(dispatches.map(c => [c.fields.ref, c.fields['inputs[sha]'], c.fields['inputs[task]']]), refs.map((ref, k) => [ref.slice('refs/heads/'.length), sha(k + 1), 'static']))
  assert.match(result.body, /^Culprit search for run x\n\nCulprit: 2222222 \(#102\), "change 2 \(#102\)"\. It fails static while 1111111 \(#101\) before it passes\./)
  assert.match(result.body, /\| 2222222 \(#102\) \| fail \| \[failure\]\(https:\/\/gh\.test\/runs\/501\) \|/)
})

test('a ref that could not be made leaves a gap, and the refs that were made are still deleted', async () => {
  const commits = [1, 2, 3].map(k => ({ sha: sha(k), commit: { message: `change ${k}` } }))
  const gh = remoteGh({ commits, fails: [sha(2), sha(3)], notStarted: [sha(1)] })
  const result = await between(gh.api, { good: sha(0), bad: sha(3), lanes: lanesOf(['static']).lanes, scope: 'y', wait: async () => {}, out: quiet })
  assert.equal(result.culprit, null)
  assert.deepEqual(result.found, { ...result.found, from: 0, to: 1 })
  assert.equal(gh.made('DELETE').length, 2)
})

test('a probe that fails or times out before its lane runs proves nothing about its commit', async () => {
  for (const setup of [{ setupFails: [sha(1)] }, { timeouts: [sha(1)] }]) {
    const commits = [1, 2, 3].map(k => ({ sha: sha(k), commit: { message: `change ${k}` } }))
    const gh = remoteGh({ commits, fails: [sha(2), sha(3)], ...setup })
    const result = await between(gh.api, { good: sha(0), bad: sha(3), lanes: lanesOf(['static']).lanes, scope: 'z', wait: async () => {}, out: quiet })
    assert.equal(result.culprit, null)
    assert.deepEqual(result.found, { ...result.found, from: 0, to: 1 })
    assert.match(result.body, /\| 1111111 \| unknown \| \[setup failed\]\(https:\/\/gh\.test\/runs\/500\) \|/)
  }
})

test('a story probe counts as a fail only when its own log names a failing story it was given', async () => {
  const commits = [1, 2, 3].map(k => ({ sha: sha(k), commit: { message: `change ${k}` } }))
  const logs = { [sha(1)]: 'Error: No matching entries in storybook-static', [sha(2)]: '      pages--new: timed out' }
  const gh = remoteGh({ commits, fails: [sha(1), sha(2)], logs })
  const lanes = lanesOf(['stories (2/10)'], { stories: new Set(['pages--new']) }).lanes
  const result = await between(gh.api, { good: sha(0), bad: sha(3), lanes, scope: 'w', wait: async () => {}, out: quiet })
  assert.deepEqual(result.found.tested.map(t => t.verdict), ['unknown', 'fail', 'pass'])
  assert.match(result.body, /\| 1111111 \| unknown \| \[no named story failed\]/)
  const dispatched = gh.made('POST').filter(c => c.route.endsWith('dispatches')).map(c => c.fields['inputs[options]'])
  assert.deepEqual([...new Set(dispatched)], [JSON.stringify({ only: '^(?:pages--new)$' })])
})

test('a range longer than one comparison lists is reported without a search', async () => {
  const listed = [1, 2].map(k => ({ sha: sha(k), commit: { message: `change ${k}` } }))
  const gh = fakeGh({
    'repos/{owner}/{repo}/actions/runs/5': run(5, 'failure', 2),
    [RUNS]: { workflow_runs: [run(5, 'failure', 2), run(4, 'success')] },
    'repos/{owner}/{repo}/compare/': { status: 'ahead', total_commits: 300, commits: listed },
  })
  const result = await find(gh.api, { run: 5, out: quiet })
  assert.equal(result.culprit, undefined)
  assert.match(result.body, /300 commits landed since the last green run at 4444444, more than GitHub lists in one comparison/)
  assert.equal(gh.calls.filter(c => c.route.includes('dispatches')).length, 0)
})

test('a red main run with one merge since green names it with no runs, and with more it searches all but the red head', async () => {
  const one = [{ sha: sha(5), commit: { message: 'fix(x): y (#77)' } }]
  const single = fakeGh({
    'runs/5/jobs': { jobs: [{ name: 'static', conclusion: 'failure' }] },
    'repos/{owner}/{repo}/actions/runs/5': run(5, 'failure', 2),
    [RUNS]: { workflow_runs: [run(5, 'failure', 2), run(4, 'success')] },
    'repos/{owner}/{repo}/compare/': { status: 'ahead', commits: one },
    'POST repos/{owner}/{repo}/issues/12/comments': {},
  })
  const named = await find(single.api, { run: 5, issue: 12, out: quiet })
  assert.equal(named.culprit, sha(5))
  assert.match(single.made('POST')[0].fields.body, /Culprit: 5555555 \(#77\).*only commit since the last green run at 4444444/)
  assert.equal(single.calls.filter(c => c.route.includes('dispatches')).length, 0)

  const commits = [1, 2, 3].map(k => ({ sha: sha(k), commit: { message: `change ${k} (#10${k})` } }))
  const gh = remoteGh({ commits, fails: [sha(2)] })
  const routes = gh.api
  const api = (...args) => {
    const route = args.find(a => a.startsWith('repos/'))
    if (route === 'repos/{owner}/{repo}/actions/runs/3') return JSON.stringify(run(3, 'failure', 2))
    if (route.includes(RUNS)) return JSON.stringify({ workflow_runs: [run(3, 'failure', 2), run(2, 'cancelled'), run(1, 'success')] })
    if (route.includes('runs/3/jobs')) return JSON.stringify({ jobs: [{ name: 'static', conclusion: 'failure' }, { name: 'comments', conclusion: 'failure' }] })
    return routes(...args)
  }
  const result = await find(api, { run: 3, out: quiet, wait: async () => {} })
  assert.equal(result.culprit, null)
  assert.equal(result.found.culprit, sha(2))
  assert.equal(gh.made('POST').filter(c => c.route.endsWith('dispatches')).length, 2)
  assert.match(result.body, /^Culprit search for run 3\n\nCulprit for static only: 2222222 \(#102\)/)
  assert.match(result.body, /Not run on single commits: comments, so their break may be anywhere in the range, even before the culprit above\./)
  assert.match(result.body, /\| 3333333 \(#103\) \| fail \| the red run on main \|/)
})

test('a red daily run opens one issue, the next red one adds to it, and a green one closes it', () => {
  const jobs = conclusion => [{ name: 'Codex latest', conclusion }, { name: 'Codex 0.177.3', conclusion: 'success' }]
  const routes = (open, conclusion) => ({
    'runs/9/jobs': { jobs: [...(conclusion === 'none ran' ? [] : jobs(conclusion)), { name: TELLS, conclusion: null }] },
    'runs/9': { html_url: 'https://gh.test/runs/9' },
    'issues?state=open': open ? `${JSON.stringify({ number: 4, title: DAILY })}\n` : '',
    'POST repos/{owner}/{repo}/issues/4/comments': {},
    'POST repos/{owner}/{repo}/issues': { number: 4 },
    'PATCH repos/{owner}/{repo}/issues/4': {},
  })
  const made = (open, conclusion) => {
    const gh = fakeGh(routes(open, conclusion))
    daily(gh.api, { run: 9, out: quiet })
    return [...gh.made('POST'), ...gh.made('PATCH')].map(({ method, route, fields }) => [method, route.split('/').slice(3).join('/'), fields.title ?? fields.state ?? fields.body])
  }
  const [[method, route, title]] = made(false, 'failure')
  assert.deepEqual([method, route, title], ['POST', 'issues', DAILY])
  const [[, more, body]] = made(true, 'timed_out')
  assert.equal(more, 'issues/4/comments')
  assert.match(body, /- Codex latest: timed_out\n\nRun: https:\/\/gh\.test\/runs\/9/)
  for (const conclusion of ['cancelled', 'skipped', 'neutral', null, 'none ran']) {
    assert.deepEqual(made(false, conclusion).map(one => one[1]), ['issues'], `${conclusion} opens an issue`)
    assert.deepEqual(made(true, conclusion).map(one => one[1]), ['issues/4/comments'], `${conclusion} closes nothing`)
  }
  assert.deepEqual(made(true, 'success').map(one => one[1]), ['issues/4/comments', 'issues/4'])
  assert.deepEqual(made(false, 'success'), [])
})

test('the daily Codex check tells somebody after a scheduled run, whatever its jobs ended with', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/codex.yml'), 'utf8')
  const job = workflow.slice(workflow.indexOf('\n  tell:'))
  assert.match(job, /if: always\(\) && github\.event_name == 'schedule'/)
  assert.ok(job.includes(`\n    name: ${TELLS}\n`))
  assert.match(job, /issues: write/)
  assert.match(job, /node ci\/culprit\.mjs daily/)
  assert.doesNotMatch(workflow.slice(0, workflow.indexOf('\n  tell:')), /: write/)
})
