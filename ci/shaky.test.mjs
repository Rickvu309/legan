import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dataOf, firstFailureOf, judge, rerunFailures, rerunStateFile, judgeRun, MAX_FRESH, prOf, merge, passedOnRetry, readList, readShaky, render, runRecord, shakyAnnotation, shakyReport, sightingOf, STORY_LANES } from './shaky.mjs'
import { verdict, JOBS, envName } from './verdict.mjs'

const story = { lane: 'a11y', name: 'pages--toast-inside-agent-panel', files: ['app/src/pages/assist/Assist.stories.jsx'], error: 'color-contrast (1) at .toast' }
const film = { lane: 'ui', name: 'a film draws a persistent entrance already on the page fully', files: ['ci/verify/core/drive.ui-test.mjs'], error: 'AssertionError: frames differ' }
const passing = () => ({
  LANES: JSON.stringify({ lanes: ['ui'], stories: null }),
  ...Object.fromEntries(JOBS.map(job => [envName(job), 'skipped'])),
  RESULT_CHANGES: 'success',
  RESULT_COMMENTS: 'success',
  RESULT_UI: 'success',
})

test('a shaky story the pull request changed is its own and turns ci red', () => {
  const judged = judge([story], { event: 'pull_request', changed: ['app/src/pages/assist/Assist.stories.jsx'] })
  assert.deepEqual(judged.own, [story])
  const report = shakyReport(judged)
  assert.match(report.error, /^Shaky in this PR: a11y pages--toast-inside-agent-panel failed, then passed when run once more\. This PR changed it or a file in its folder, and no run that left it alone saw it shaky in the last 30 days\. A rerun cannot clear this: a pass on a retry is not proof\. Make it steady in this PR, or, if the cause is elsewhere, land that fix and update this branch\.$/)
  assert.match(verdict(passing(), report).error, /^Shaky in this PR: /)
})

test('a change to another file in the folder of a shaky test makes it the pull request\'s own', () => {
  const judged = judge([film], { event: 'pull_request', changed: ['ci/verify/core/driver.mjs'] })
  assert.deepEqual(judged.own, [film])
})

test('a shaky story the pull request did not touch passes with a loud mark', () => {
  const judged = judge([story], { event: 'pull_request', changed: ['server/src/app.ts', 'app/src/pages/assist/work/Work.jsx'] })
  assert.deepEqual(judged, { own: [], known: [], unrelated: [story], unread: false, listError: null })
  const result = verdict(passing(), shakyReport(judged))
  assert.equal(result.error, null)
  assert.deepEqual(result.notes, ['Shaky, not this PR: a11y pages--toast-inside-agent-panel failed, then passed when run once more. First failure: color-contrast (1) at .toast'])
})

test('on main every shaky entry passes with the mark, so it opens no main is red issue', () => {
  const judged = judge([story, film], { event: 'push', changed: null })
  assert.deepEqual(judged.own, [])
  assert.equal(verdict(passing(), shakyReport(judged)).error, null)
})

test('when the pull request\'s files cannot be read a shaky entry counts as its own', () => {
  const report = shakyReport(judge([story], { event: 'pull_request', changed: null }))
  assert.match(report.error, /could not be read, so it counts as this PR's own/)
})

test('a failed job still names the failure first, and the shaky notes ride along', () => {
  const env = { ...passing(), RESULT_UI: 'failure' }
  const result = verdict(env, shakyReport(judge([story], { event: 'pull_request', changed: [] })))
  assert.match(result.error, /^Failed: ui\./)
  assert.equal(result.notes.length, 1)
})

test('no shaky entry leaves the verdict as it was', () => {
  assert.deepEqual(verdict(passing()), { table: verdict(passing()).table, error: null, notes: [] })
})

test('the rerun state names only leaf tests that passed on the second attempt', () => {
  const state = [
    { 'a.test.mjs:3:1': { name: 'steady', children: [], passed_on_attempt: 0 } },
    {
      'a.test.mjs:3:1': { name: 'steady', children: [], passed_on_attempt: 0 },
      'sub/b.test.mjs:4:3': { name: 'inner goes once', children: [], passed_on_attempt: 1 },
      'sub/b.test.mjs:3:1': { name: 'group', children: [{ name: 'inner goes once' }], passed_on_attempt: 1 },
    },
  ]
  assert.deepEqual(passedOnRetry(state), [{ name: 'inner goes once', file: 'sub/b.test.mjs' }])
})

test('shaky files from every lane are read once each, the last line winning', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shaky-read-'))
  for (const [lane, records] of [['shaky-a11y-0', [story]], ['shaky-ui-0', [film, film]]]) {
    mkdirSync(join(dir, lane))
    writeFileSync(join(dir, lane, 'shaky.jsonl'), records.map(r => JSON.stringify(r)).join('\n') + '\n')
  }
  assert.deepEqual(readShaky(dir), [story, film])
  assert.deepEqual(readShaky(join(dir, 'missing')), [])
})

test('an annotation keeps a multi-line message on one line', () => {
  assert.equal(shakyAnnotation('50% done\nnext'), '::warning title=Shaky::50%25 done%0Anext')
})

test('the issue counts each name across runs, skips a run it has seen and drops what is older than 30 days', () => {
  const now = new Date('2026-12-19T12:00:00Z')
  const env = { GITHUB_RUN_ID: '7', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_EVENT_NAME: 'pull_request', PR: '12' }
  const one = runRecord(env, judge([story], { event: 'pull_request', changed: [] }), new Date('2026-12-18T10:00:00Z'))
  const two = { ...one, run: 8, url: 'https://github.com/o/r/actions/runs/8', at: '2026-12-19T09:00:00Z', pr: null }
  const old = { ...one, run: 1, at: '2026-10-01T00:00:00Z', records: [{ ...one.records[0], name: 'gone' }] }
  let data = merge({}, [{ artifact: 1, at: one.at, run: one }, { artifact: 3, at: '2026-10-01T00:00:00Z', run: old }], now)
  data = merge(data, [{ artifact: 1, at: one.at, run: one }, { artifact: 2, at: two.at, run: two }], now)
  const entry = data.entries['a11y pages--toast-inside-agent-panel']
  assert.equal(entry.times.length, 2)
  assert.deepEqual(Object.keys(data.entries), ['a11y pages--toast-inside-agent-panel'])
  assert.deepEqual(Object.keys(data.seen).sort(), ['1', '2'])
  const body = render(data)
  assert.match(body, /\| `pages--toast-inside-agent-panel` \| a11y \| 2 \| 2026-12-19 09:00 UTC \| \[run\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/8\) \| color-contrast \(1\) at \.toast \|/)
  assert.deepEqual(dataOf(body), data)
  assert.deepEqual(dataOf('no data here'), { entries: {}, seen: {} })
})

test('a merge group is judged by the pull request its queue ref names, like that pull request', () => {
  assert.equal(prOf({ GITHUB_EVENT_NAME: 'merge_group', GITHUB_REF: 'refs/heads/gh-readonly-queue/main/pr-634-445bb1cb0f6e2d1a' }), 634)
  assert.equal(prOf({ GITHUB_EVENT_NAME: 'pull_request', PR: '12' }), 12)
  assert.equal(prOf({ GITHUB_EVENT_NAME: 'push', PR: '' }), null)
  assert.deepEqual(judge([story], { event: 'merge_group', changed: ['app/src/pages/assist/Assist.stories.jsx'] }).own, [story])
  assert.deepEqual(judge([story], { event: 'merge_group', changed: ['server/src/app.ts'] }).unrelated, [story])
})

test('the first failure of a test is read from the failing tests list, not the summary', () => {
  const output = ['✔ steady (1ms)', '✖ goes once (0.6ms)', 'ℹ tests 2', '', '✖ failing tests:', '', 'test at a.test.mjs:4:1', '✖ goes once (0.6ms)', '  Error: first', '      at TestContext'].join('\n')
  assert.equal(firstFailureOf(output, 'goes once'), 'Error: first')
  assert.equal(firstFailureOf(output, 'missing'), 'the first run\'s log names it')
  const colored = '\u001b[31m✖ goes once \u001b[90m(0.4ms)\u001b[39m\u001b[39m\r\n  Error: first in a terminal\r\n'
  assert.equal(firstFailureOf(colored, 'goes once'), 'Error: first in a terminal', 'Nx runs a task in a terminal, so its log is colored')
})

test('a test step reruns only when its first try fails and leaves a rerun state, and a second failure keeps the first log with both durations', async () => {
  const step = { name: 'cli:unit', tests: 'cli' }
  const noted = []
  const note = record => noted.push(record)
  const run = async results => {
    const seen = []
    const attempt = async (stepEnv, { retry }) => {
      seen.push({ retry, options: stepEnv.NODE_OPTIONS })
      const result = results.shift()
      if (result.state) writeFileSync(rerunStateFile(step.name), JSON.stringify(result.state))
      return { name: step.name, ok: result.ok, ms: result.ms, output: result.output }
    }
    return { result: await rerunFailures({ lane: 'cli-unit', step, env: { NODE_OPTIONS: '--max-old-space-size=64' }, attempt, note }), seen }
  }
  const options = `--max-old-space-size=64 --test-rerun-failures=${rerunStateFile(step.name)}`
  const passed = await run([{ ok: true, ms: 5, output: 'fine' }])
  assert.deepEqual([passed.result.ok, passed.seen], [true, [{ retry: false, options }]])
  const crashed = await run([{ ok: false, ms: 5, output: 'no tests ran' }])
  assert.deepEqual([crashed.result.output, crashed.seen.length], ['no tests ran', 1], 'a failure that wrote no rerun state is not retried')
  const state = [{ 'test/a.test.js:3:1': { passed_on_attempt: 0, name: 'twice' } }]
  const twice = await run([{ ok: false, ms: 5, output: '✖ twice (1ms)\n  Error: one', state }, { ok: false, ms: 7, output: 'again' }])
  assert.deepEqual([twice.result.ok, twice.result.ms, twice.result.output, twice.seen.map(s => s.retry)], [false, 12, '✖ twice (1ms)\n  Error: one\nRan the failed tests once more, and they failed again.\n', [false, true]])
  assert.deepEqual(noted, [])
  assert.equal(existsSync(rerunStateFile(step.name)), false)
})

const runUrl = id => `https://github.com/Rickvu309/legan/actions/runs/${id}`
const AT_667 = new Date('2026-12-19T15:42:18.219Z')
const LIST_AT_667 = {
  entries: {
    'parity pages--work-home-follow-up-while-working': { lane: 'parity', name: 'pages--work-home-follow-up-while-working', times: [{ at: '2026-12-19T06:11:02Z', url: runUrl(50452857976), pr: null, own: false, error: 'TestingLibraryElementError' }] },
    'stories pages--work-home-add-computer-at-420': { lane: 'stories', name: 'pages--work-home-add-computer-at-420', times: [{ at: '2026-12-19T14:04:25.449Z', url: runUrl(50496217437), pr: 656, own: true, error: 'true' }] },
    'stories pages--agent-panel-issue-suggestions': { lane: 'stories', name: 'pages--agent-panel-issue-suggestions', times: [{ at: '2026-12-19T15:26:08.332Z', url: runUrl(50504416857), pr: null, own: false, error: 'expected <div class="ap-start"> to be null' }] },
    'parity pages--agent-panel-issue-suggestions': { lane: 'parity', name: 'pages--agent-panel-issue-suggestions', times: [{ at: '2026-12-19T15:38:07.112Z', url: runUrl(50505622752), pr: null, own: false, error: '[play] expected <div class="ap-start"> to be null' }] },
    'stories pages--pane-deck-slide-fits-at-420': { lane: 'stories', name: 'pages--pane-deck-slide-fits-at-420', times: [{ at: '2026-12-19T15:42:00.982Z', url: runUrl(50506034846), pr: 660, own: true, error: 'Cannot read properties of null' }] },
  },
  seen: {},
}
const suggestions = { lane: 'a11y', name: 'pages--agent-panel-issue-suggestions', files: ['app/src/pages/assist/AgentPanel.stories.tsx'], error: 'expected <div class="ap-start"> to be null' }
const addComputer = { lane: 'stories', name: 'pages--work-home-add-computer-at-420', files: ['app/src/pages/assist/work/NewSession.stories.tsx'], error: 'true' }
const deckFits = { lane: 'stories', name: 'pages--pane-deck-slide-fits-at-420', files: ['app/src/pages/assist/work/PaneTabs.stories.tsx'], error: 'Cannot read properties of null' }
const inFolder = record => [record.files[0].replace(/[^/]+$/, 'Other.jsx')]

test('the story lanes are the sharded story lanes: stories, a11y and parity', () => {
  assert.deepEqual(STORY_LANES, ['stories', 'a11y', 'parity'])
})

test('#667: a story shaky on main in stories and parity before is known shaky, not this PR, when the PR touches its folder in a11y', () => {
  const judged = judge([suggestions], { event: 'pull_request', changed: inFolder(suggestions), list: LIST_AT_667, now: AT_667 })
  assert.deepEqual(judged.own, [])
  assert.equal(judged.known[0].sighting.url, runUrl(50505622752))
  const report = shakyReport(judged)
  assert.equal(report.error, null)
  assert.deepEqual(report.notes, [`Known shaky, not this PR: a11y pages--agent-panel-issue-suggestions failed, then passed when run once more. This PR changed it or a file in its folder, but it was already shaky in parity on main at 2026-12-19 15:38 UTC, in a run that did not touch it: ${runUrl(50505622752)}. First failure: expected <div class="ap-start"> to be null`])
  assert.deepEqual(runRecord({ GITHUB_RUN_ID: '1', GITHUB_EVENT_NAME: 'pull_request', PR: '667' }, judged).records.map(r => r.own), [false])
})

test('#656 and #660: a story first seen shaky in the PR that touches it is its own, and the line says a rerun cannot clear it', () => {
  for (const [record, pr] of [[addComputer, 656], [deckFits, 660]]) {
    const judged = judge([record], { event: 'pull_request', changed: inFolder(record), list: LIST_AT_667, now: AT_667 })
    assert.deepEqual(judged.own, [record], `#${pr}`)
    const { error } = shakyReport(judged)
    assert.match(error, /A rerun cannot clear this/)
    assert.match(error, /Make it steady in this PR, or, if the cause is elsewhere, land that fix and update this branch\.$/)
  }
})

test('a sighting that was another PR\'s own does not lift the block', () => {
  assert.equal(sightingOf(deckFits, LIST_AT_667, AT_667), null)
  assert.deepEqual(judge([deckFits], { event: 'pull_request', changed: inFolder(deckFits), list: LIST_AT_667, now: AT_667 }).own, [deckFits])
})

test('a test outside the story lanes counts only a sighting in its own lane', () => {
  const list = { entries: { 'server x': { lane: 'server', name: 'x', times: [{ at: '2026-12-19T10:00:00Z', url: runUrl(1), pr: null, own: false, error: 'e' }] } } }
  const ui = { lane: 'ui', name: 'x', files: ['app/src/lib/x.test.js'], error: 'e' }
  assert.deepEqual(judge([ui], { event: 'pull_request', changed: ['app/src/lib/x.js'], list, now: AT_667 }).own, [ui])
  const server = { ...ui, lane: 'server', files: ['server/src/x.test.ts'] }
  assert.deepEqual(judge([server], { event: 'pull_request', changed: ['server/src/x.ts'], list, now: AT_667 }).own, [])
})

test('a sighting counts only inside the 30 day window', () => {
  const at = offset => new Date(AT_667.getTime() - 30 * 24 * 60 * 60 * 1000 + offset).toISOString()
  const listAt = offset => ({ entries: { 'stories pages--agent-panel-issue-suggestions': { lane: 'stories', name: suggestions.name, times: [{ at: at(offset), url: runUrl(2), pr: null, own: false, error: 'e' }] } } })
  assert.notEqual(sightingOf(suggestions, listAt(60000), AT_667), null)
  assert.equal(sightingOf(suggestions, listAt(-60000), AT_667), null)
})

test('when the shaky list cannot be read, the old rule holds and the note and the line say why', () => {
  const judged = judgeRun([suggestions], { event: 'pull_request', changed: inFolder(suggestions), read: () => ({ listError: 'HTTP 403: Resource not accessible by integration' }), now: AT_667 })
  assert.deepEqual(judged.own, [suggestions])
  const report = shakyReport(judged)
  assert.match(report.error, /the shaky list could not be read to find it shaky elsewhere\. A rerun cannot clear this/)
  assert.ok(report.notes.includes('The shaky list could not be read (HTTP 403: Resource not accessible by integration), so a shaky test this PR touched counts as its own, as before.'))
})

test('the list is read only when a shaky test is this PR\'s own by folder', () => {
  const never = () => { throw new Error('read the list') }
  assert.deepEqual(judgeRun([suggestions], { event: 'pull_request', changed: ['server/src/app.ts'], read: never }).own, [])
  assert.deepEqual(judgeRun([suggestions], { event: 'push', changed: null, read: never }).own, [])
  assert.deepEqual(judgeRun([suggestions], { event: 'pull_request', changed: null, read: never }).own, [suggestions])
})

const fakeGitHub = ({ issueBody, artifacts, failIssue = false }) => {
  const calls = []
  const call = args => {
    calls.push(args)
    const route = args[1]
    if (route.includes('/issues?')) {
      if (failIssue) throw new Error('HTTP 403: Resource not accessible by integration\nmore')
      return JSON.stringify({ number: 648, body: issueBody }) + '\n'
    }
    if (route.includes('/actions/artifacts?')) return artifacts.map(a => JSON.stringify(a)).join('\n')
    throw new Error('download failed')
  }
  return { call, calls }
}

test('readList reads the issue data and at most MAX_FRESH artifacts newer than its seen set, and skips what fails', () => {
  const body = render(LIST_AT_667)
  const artifacts = Array.from({ length: MAX_FRESH + 4 }, (_, i) => ({ id: 100 + i, expired: false, created_at: `2026-12-19T15:${String(10 + i).padStart(2, '0')}:00Z` }))
  const { call, calls } = fakeGitHub({ issueBody: body, artifacts })
  const skipped = []
  const { list, listError } = readList({ GITHUB_REPOSITORY: 'o/r' }, { call, now: AT_667, log: line => skipped.push(line) })
  assert.equal(listError, undefined)
  assert.deepEqual(Object.keys(list.entries).sort(), Object.keys(LIST_AT_667.entries).sort())
  const downloads = calls.filter(args => args[1].endsWith('/zip')).map(args => Number(args[1].match(/artifacts\/(\d+)\/zip/)[1]))
  assert.deepEqual(downloads, artifacts.map(a => a.id).reverse().slice(0, MAX_FRESH))
  assert.equal(skipped.length, MAX_FRESH)
  assert.ok(!calls.some(args => args.includes('--paginate') && args[1].includes('/actions/')))
})

test('readList turns a failed read or a spent time budget into a list error, never a throw', () => {
  const failing = fakeGitHub({ issueBody: '', artifacts: [], failIssue: true })
  assert.deepEqual(readList({ GITHUB_REPOSITORY: 'o/r' }, { call: failing.call }), { listError: 'HTTP 403: Resource not accessible by integration' })
  assert.match(readList({ GITHUB_REPOSITORY: 'o/r' }, { budget: 0 }).listError, /ran out/)
  assert.match(readList({}, {}).listError, /GITHUB_REPOSITORY/)
})
