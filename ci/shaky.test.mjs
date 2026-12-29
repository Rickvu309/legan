import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import { BODY_LIMIT, dataOf, firstFailureOf, forgetOldRuns, judge, rerunFailures, rerunStateFile, judgeRun, MAX_FRESH, RUN_FILE, prOf, merge, passedOnRetry, readList, readShaky, render, renderWithinLimit, runRecord, shakyAnnotation, shakyReport, sightingOf, updateIssue } from './shaky.mjs'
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
  assert.deepEqual(result.notes, ['Shaky, not this PR: a11y pages--toast-inside-agent-panel failed, then passed when run once more. First failure: `color-contrast (1) at .toast`'])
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
  const { error, notes } = verdict(passing())
  assert.deepEqual({ error, notes }, { error: null, notes: [] })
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

test('a test that passed in the first run is not shaky, whatever attempt its pass was saved with', () => {
  const refusal = ['src/runnerRefusal.test.ts:143:5', { name: 'the runner reads the refusal of poll just over its limit, whether or not it says the length', children: [], passed_on_attempt: 1 }]
  const news = ['src/modules/bot/live.test.ts:64:1', { name: 'a change to many entries at once tells the page one time to read again', children: [], passed_on_attempt: 1 }]
  assert.deepEqual(passedOnRetry([Object.fromEntries([refusal]), Object.fromEntries([refusal, news])]).map(test => test.name), [news[1].name])
})

test('a test that starts a test run of its own makes no later file shaky, and the one that failed is still named', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shaky-nested-'))
  const write = (name, body) => writeFileSync(join(dir, name), `import test from 'node:test'\n${body}`)
  write('a.test.mjs', `import { existsSync, writeFileSync } from 'node:fs'
    test('goes once', () => { if (!existsSync('ran')) { writeFileSync('ran', ''); throw new Error('first') } })`)
  write('b.test.mjs', `import { spawnSync } from 'node:child_process'
    test('starts a run', () => { const { NODE_TEST_CONTEXT, ...env } = process.env; spawnSync(process.execPath, ['--test', 'inner.mjs'], { env }) })`)
  write('inner.mjs', `test('inner', () => {})`)
  write('c.test.mjs', `for (const n of [1, 2]) test('steady ' + n, () => {})`)
  const noted = []
  const attempt = async env => {
    const { NODE_TEST_CONTEXT, ...clean } = env
    const { status, stdout } = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', 'a.test.mjs', 'b.test.mjs', 'c.test.mjs'], { cwd: dir, env: clean, encoding: 'utf8' })
    return { ok: status === 0, ms: 1, output: stdout }
  }
  try {
    const result = await rerunFailures({ lane: 'server', step: { name: 'nested', tests: 'server' }, env: { ...process.env, NODE_OPTIONS: '' }, attempt, note: record => noted.push(record) })
    assert.equal(result.ok, true)
    assert.deepEqual(noted, [{ lane: 'server', name: 'goes once', files: ['server/a.test.mjs'], error: 'Error: first (a.test.mjs:3)' }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
  assert.match(body, /\| `pages--toast-inside-agent-panel` \| a11y \| 2 \| 2026-12-19 09:00 UTC \| \[run\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/8\) \| `color-contrast \(1\) at \.toast` \|/)
  assert.equal(render(dataOf(body)), body)
  assert.deepEqual(dataOf('no data here'), { entries: {}, seen: {} })
})

test('an entry that names a test which never failed leaves the list, and a run that still sends one adds none', () => {
  const now = new Date('2026-12-29T09:00:00Z')
  const at = '2026-12-28T20:42:00.000Z'
  const url = 'https://github.com/o/r/actions/runs/7'
  const real = { lane: 'server', name: 'main records stop_failed once when closing raises an error', error: 'AssertionError: not equal' }
  const never = { lane: 'server', name: 'the runner reads the refusal of poll just over its limit, whether or not it says the length', error: 'the first run\'s log names it' }
  const listed = Object.fromEntries([real, never].map(({ lane, name, error }) => [`${lane} ${name}`, { lane, name, times: [{ at, url, pr: 5, own: false, error }] }]))
  const list = dataOf(render({ entries: listed, seen: {} }))
  assert.deepEqual(Object.values(list.entries).map(entry => entry.name), [real.name])
  const again = merge(list, [{ artifact: 9, at, run: { url, pr: 6, at, records: [never, real].map(record => ({ ...record, own: false })) } }], now)
  assert.deepEqual(Object.values(again.entries).map(({ name, times }) => [name, times.length]), [[real.name, 2]])
})

test('what a test compared stands as code in the public list and in the notes, so it names nobody and links nothing', () => {
  const error = "Error: (a.test.mjs:3) '@someone' !== '#12 <b>hi</b> `code` a|b'"
  const at = '2026-12-28T20:42:00.000Z'
  const entries = { 'server mail': { lane: 'server', name: 'mail', times: [{ at, url: 'https://github.com/o/r/actions/runs/7', pr: null, own: false, error }] } }
  const shown = "`Error: (a.test.mjs:3) '@someone' !== '#12 <b>hi</b> 'code' a|b'`"
  assert.equal(render({ entries, seen: {} }).split('\n').find(line => line.startsWith('| `mail`')).split(' UTC | ')[1], `[run](https://github.com/o/r/actions/runs/7) | \`Error: (a.test.mjs:3) '@someone' !== '#12 <b>hi</b> 'code' a\\|b'\` |`)
  for (const changed of [['server/a.test.mjs'], ['docs/a.md']]) {
    const { notes } = shakyReport(judge([{ lane: 'server', name: 'mail', files: ['server/a.test.mjs'], error }], { event: 'pull_request', changed }))
    assert.ok(notes[0].endsWith(`First failure: ${shown}`), notes[0])
  }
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
  assert.match(firstFailureOf(output, 'missing'), /^it did not run the first time/)
  const colored = '\u001b[31m✖ goes once \u001b[90m(0.4ms)\u001b[39m\u001b[39m\r\n  Error: first in a terminal\r\n'
  assert.equal(firstFailureOf(colored, 'goes once'), 'Error: first in a terminal', 'Nx runs a task in a terminal, so its log is colored')
})

test('the first failure says where it was and what differed, in one line', () => {
  const failed = (...said) => ['✖ goes once (0.6ms)', ...said.map(line => `  ${line}`)].join('\n')
  const at = (where, line) => `    at ${where} (file:///home/runner/work/legan/legan/server/src/${line}:7)`
  const inner = '    at Test.run (node:internal/test_runner/test:1432:25)'
  assert.equal(firstFailureOf(failed('AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:', '+ actual - expected', '', '  [', '    1,', '+   null', '-   {', "-     until: 'x'", '-   }', '  ]', '', at('TestContext.<anonymous>', 'hub.test.ts:222'), inner, '  actual: [ 1, null ],'), 'goes once'),
    "AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal: (hub.test.ts:222) + null - { - until: 'x' - }")
  assert.equal(firstFailureOf(failed('AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '', "'left' !== 'right'", '', at('TestContext.<anonymous>', 'hub.test.ts:9'), inner), 'goes once'),
    "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: (hub.test.ts:9) 'left' !== 'right'")
  assert.equal(firstFailureOf(failed('Error: waited for it', at('until', 'helper.ts:3'), '    at async file:///D:/a/legan/legan/server/src/hub.test.ts:12:5', inner), 'goes once'), 'Error: waited for it (hub.test.ts:12)', 'the line of the test, not of the helper it called')
  assert.equal(firstFailureOf(failed('Error: waited for it', inner, at('until', 'helper.ts:3')), 'goes once'), 'Error: waited for it (helper.ts:3)', 'a helper, when the trace names no test')
  assert.equal(firstFailureOf(`${failed('Error: said nothing more')}\n\ntest at b.test.mjs:9:1\n✖ another (1ms)\n  Error: not mine\n      at a (file:///b.test.mjs:9:1)`, 'goes once'), 'Error: said nothing more', 'never the lines of the next test')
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

test('#667: a story shaky on main in stories and parity before is known shaky, not this PR, when the PR touches its folder in a11y', () => {
  const judged = judge([suggestions], { event: 'pull_request', changed: inFolder(suggestions), list: LIST_AT_667, now: AT_667 })
  assert.deepEqual(judged.own, [])
  assert.equal(judged.known[0].sighting.url, runUrl(50505622752))
  const report = shakyReport(judged)
  assert.equal(report.error, null)
  assert.deepEqual(report.notes, [`Known shaky, not this PR: a11y pages--agent-panel-issue-suggestions failed, then passed when run once more. This PR changed it or a file in its folder, but it was already shaky in parity on main at 2026-12-19 15:38 UTC, in a run that did not touch it: ${runUrl(50505622752)}. First failure: \`expected <div class="ap-start"> to be null\``])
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

const zipOf = run => {
  const [name, text] = [Buffer.from(RUN_FILE), Buffer.from(JSON.stringify(run))]
  const sizes = Buffer.alloc(16)
  sizes.writeUInt32LE(crc32(text), 0)
  sizes.writeUInt32LE(text.length, 4)
  sizes.writeUInt32LE(text.length, 8)
  sizes.writeUInt16LE(name.length, 12)
  const versions = Buffer.from([20, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  const file = Buffer.concat([Buffer.from('PK\x03\x04'), versions, sizes, name, text])
  const listed = Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), versions, sizes, Buffer.alloc(14), name])
  const end = Buffer.alloc(18)
  end.writeUInt16LE(1, 4)
  end.writeUInt16LE(1, 6)
  end.writeUInt32LE(listed.length, 8)
  end.writeUInt32LE(file.length, 12)
  return Buffer.concat([file, listed, Buffer.from('PK\x05\x06'), end])
}

const fakeGitHub = ({ issueBody, artifacts, failIssue = false, state = 'open', runs = {} }) => {
  const calls = []
  const call = args => {
    calls.push(args)
    const route = args[1]
    if (route.includes('/issues?')) {
      if (failIssue) throw new Error('HTTP 403: Resource not accessible by integration\nmore')
      const query = new URLSearchParams(route.split('?')[1])
      const found = query.get('state') === 'all' ? query.get('creator') === 'github-actions[bot]' : state === 'open'
      return found && issueBody !== null ? JSON.stringify({ number: 648, state, body: issueBody }) + '\n' : ''
    }
    if (route === '-X') return ''
    if (args[0] === 'issue') return 'https://github.com/o/r/issues/1\n'
    if (route.includes('/actions/artifacts?')) return artifacts.map(a => JSON.stringify(a)).join('\n')
    const id = route.match(/artifacts\/(\d+)\/zip$/)?.[1]
    if (runs[id]) return zipOf(runs[id])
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

const oldBody = data => ['The list', '', '```json', JSON.stringify(data), '```', ''].join('\n')
const sighted = (at, id, own = false, error = 'e') => ({ at, url: runUrl(id), pr: own ? 12 : null, own, error })
const patchOf = calls => {
  const args = calls.find(call => call.includes('PATCH'))
  return args && { args, body: readFileSync(args.find(arg => arg.startsWith('body=@')).slice(6), 'utf8') }
}

test('a list issue that was closed is found, by the ci job too, and the update opens it again with what it held', () => {
  const { call, calls } = fakeGitHub({ issueBody: oldBody(LIST_AT_667), artifacts: [], state: 'closed' })
  assert.deepEqual(Object.keys(readList({ GITHUB_REPOSITORY: 'o/r' }, { call, now: AT_667 }).list.entries), Object.keys(LIST_AT_667.entries))
  updateIssue('o/r', { call, now: AT_667, log() {} })
  const { args, body } = patchOf(calls)
  assert.ok(args.includes('repos/o/r/issues/648') && args.includes('state=open'), args.join(' '))
  assert.deepEqual(Object.keys(dataOf(body).entries), Object.keys(LIST_AT_667.entries))
  assert.ok(!calls.some(([first]) => first === 'issue'), 'no second issue is made')
})

test('an open list that has not changed is left alone, and a missing one is made', () => {
  const body = renderWithinLimit(forgetOldRuns(LIST_AT_667, AT_667))
  const same = fakeGitHub({ issueBody: body, artifacts: [] })
  updateIssue('o/r', { call: same.call, now: new Date(AT_667.getTime() + 60_000), log() {} })
  assert.equal(patchOf(same.calls), undefined)
  const none = fakeGitHub({ issueBody: null, artifacts: [] })
  updateIssue('o/r', { call: none.call, now: AT_667, log() {} })
  assert.deepEqual([patchOf(none.calls), none.calls.at(-1).slice(0, 2)], [undefined, ['issue', 'create']])
})

const manyTests = (count, times) => ({
  entries: Object.fromEntries(Array.from({ length: count }, (_, i) => [`stories pages--story-${i}`, {
    lane: 'stories', name: `pages--story-${i}`,
    times: Array.from({ length: times(i) }, (_, n) => sighted(new Date(AT_667.getTime() - (i + 1) * 3_600_000 - (times(i) - n) * 60_000).toISOString(), 1000 * i + n, false, `Unable to find role="tooltip" ${'x'.repeat(200)}`)),
  }])),
  seen: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [17_800_000_000 + i, new Date(AT_667.getTime() - i * 3_600_000).toISOString()])),
})
const timesOf = data => Object.fromEntries(Object.entries(data.entries).map(([key, entry]) => [key, entry.times.length]))

test('a list over GitHub’s limit is cut to fit, keeps every test and its count, and counts on from there', () => {
  const data = manyTests(120, i => 1 + i % 9)
  assert.ok(oldBody(data).length > 65_536)
  const run = { ...sighted(AT_667.toISOString(), 9), event: 'push', records: [{ lane: 'stories', name: 'pages--story-7', error: 'new', own: false }] }
  const artifacts = [{ id: 5, expired: false, created_at: AT_667.toISOString() }]
  const first = fakeGitHub({ issueBody: oldBody(data), artifacts, runs: { 5: run } })
  updateIssue('o/r', { call: first.call, now: AT_667, log() {} })
  const { body } = patchOf(first.calls)
  assert.ok(Buffer.byteLength(body) <= BODY_LIMIT && BODY_LIMIT < 65_536, String(body.length))
  assert.deepEqual(timesOf(dataOf(body)), { ...timesOf(data), 'stories pages--story-7': 9 })
  assert.match(body, /\| `pages--story-8` \| stories \| 9 \|/)
  const again = fakeGitHub({ issueBody: body, artifacts, runs: { 5: run } })
  updateIssue('o/r', { call: again.call, now: AT_667, log() {} })
  assert.equal(patchOf(again.calls), undefined, 'a run that was read once is not counted twice')
})

test('a count in a cut list still loses what is older than 30 days', () => {
  const day = n => new Date(AT_667.getTime() - n * 86_400_000).toISOString()
  const data = { entries: { 'stories a': { lane: 'stories', name: 'a', times: [29, 28, 2, 1].map(n => sighted(day(n), n)) } }, seen: {} }
  const later = merge(dataOf(render(data)), [], new Date(AT_667.getTime() + 1.5 * 86_400_000))
  assert.equal(later.entries['stories a'].times.length, 3)
})

test('a list too long even without its times drops the tests not seen for the longest, and says how many rows it hides', () => {
  const data = manyTests(900, () => 3)
  const body = renderWithinLimit(data)
  assert.ok(Buffer.byteLength(body) <= BODY_LIMIT)
  const kept = Object.keys(dataOf(body).entries)
  assert.ok(kept.length > 100 && kept.length < 900, String(kept.length))
  assert.deepEqual(kept, Object.keys(data.entries).slice(0, kept.length))
  assert.match(body, new RegExp(`^${kept.length - 20} more, with fewer times, are only in the data below`, 'm'))
  const dropsOf = issue => {
    const said = []
    const { call, calls } = fakeGitHub({ issueBody: oldBody(issue), artifacts: [] })
    updateIssue('o/r', { call, now: AT_667, log: line => said.push(line) })
    return [said.filter(line => line.includes('left the list')), Object.keys(dataOf(patchOf(calls).body).entries).length]
  }
  const [said, left] = dropsOf(manyTests(600, () => 3))
  assert.deepEqual(said, [`${600 - left} tests not seen for the longest left the list, to keep it under GitHub's limit.`])
  assert.deepEqual(dropsOf(manyTests(120, () => 3)), [[], 120], 'hidden rows are not dropped tests')
})

test('a test known from the old list is still known from the new one, also when its last sighting was a pull request’s own', () => {
  const list = structuredClone(LIST_AT_667)
  const key = 'parity pages--agent-panel-issue-suggestions'
  list.entries[key].times.unshift(sighted('2026-12-19T09:00:00Z', 3))
  list.entries[key].times.push(sighted('2026-12-19T15:41:00Z', 4, true))
  for (const body of [oldBody(list), render(list), render(dataOf(render(list)))]) {
    const { call } = fakeGitHub({ issueBody: body, artifacts: [] })
    const judged = judgeRun([suggestions, deckFits], { event: 'pull_request', changed: [...inFolder(suggestions), ...inFolder(deckFits)], read: () => readList({ GITHUB_REPOSITORY: 'o/r' }, { call, now: AT_667 }), now: AT_667 })
    assert.deepEqual([judged.known.map(({ record, sighting }) => [record.name, sighting.lane, sighting.url]), judged.own], [[[suggestions.name, 'parity', runUrl(50505622752)]], [deckFits]])
  }
})

test('runs that a long outage left unread are read afterwards, and runs older than the mark are not read again', () => {
  const at = day => new Date(AT_667.getTime() + day * 86_400_000)
  const kept = renderWithinLimit(forgetOldRuns({ entries: {}, seen: { 1: at(-5).toISOString(), 2: at(-1).toISOString() } }, AT_667))
  assert.deepEqual(Object.keys(dataOf(kept).seen), ['2'])
  const days = [-5, -4, -3, -2.5, -2, -1.5, -1, 0]
  const marked = dataOf(renderWithinLimit(forgetOldRuns({ entries: {}, seen: Object.fromEntries(days.map((day, i) => [10 + i, at(day).toISOString()])) }, AT_667)))
  assert.equal(marked.before, '2026-12-16T00:00:00.000Z')
  assert.deepEqual(Object.keys(marked.seen), days.flatMap((day, i) => at(day) >= new Date(marked.before) ? [String(10 + i)] : []), 'every run after the date is still remembered, or it would be counted twice')
  const artifacts = [[1, -5], [2, -1], [3, 1], [4, 9]].map(([id, day]) => ({ id, expired: false, created_at: at(day).toISOString() }))
  const { call, calls } = fakeGitHub({ issueBody: kept, artifacts })
  updateIssue('o/r', { call, now: at(10), log() {} })
  assert.deepEqual(calls.map(args => args[1].match(/artifacts\/(\d+)\/zip/)?.[1]).filter(Boolean), ['4', '3'])
})
