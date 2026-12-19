import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dataOf, firstFailureOf, judge, prOf, merge, passedOnRetry, readShaky, render, runRecord, shakyAnnotation, shakyReport } from './shaky.mjs'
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
  assert.match(report.error, /^Shaky in this PR: a11y pages--toast-inside-agent-panel failed, then passed when run once more\. This PR changed it or a file in its folder\. Make it steady before it lands: a pass on a retry is not proof\.$/)
  assert.match(verdict(passing(), report).error, /^Shaky in this PR: /)
})

test('a change to another file in the folder of a shaky test makes it the pull request\'s own', () => {
  const judged = judge([film], { event: 'pull_request', changed: ['ci/verify/core/driver.mjs'] })
  assert.deepEqual(judged.own, [film])
})

test('a shaky story the pull request did not touch passes with a loud mark', () => {
  const judged = judge([story], { event: 'pull_request', changed: ['server/src/app.ts', 'app/src/pages/assist/work/Work.jsx'] })
  assert.deepEqual(judged, { own: [], unrelated: [story], unread: false })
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
})
