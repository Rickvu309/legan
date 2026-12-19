import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { FAST_MS, conditionalReader, delayAfter, pacer, splitResponse } from './poll.mjs'
import { UNREACHABLE, findRun, quietFor, run, taskFromArgs, verdictOf } from './remote.mjs'

const fixtures = join(import.meta.dirname, '../failing-lines')
const scratch = mkdtempSync(join(tmpdir(), 'legan-remote-cmd-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + '\\n')
const rules = JSON.parse(fs.readFileSync(process.env.FAKE_GH_RULES, 'utf8'))
const usedFile = process.env.FAKE_GH_RULES + '.used'
const used = fs.existsSync(usedFile) ? JSON.parse(fs.readFileSync(usedFile, 'utf8')) : []
const joined = args.join(' ')
const at = rules.findIndex((r, i) => joined.startsWith(r.args) && !(r.once && used.includes(i)))
if (at === -1) { process.stderr.write('fake gh has no rule for: ' + joined + '\\n'); process.exit(9) }
const rule = rules[at]
if (rule.once) fs.writeFileSync(usedFile, JSON.stringify([...used, at]))
if (rule.mkdir) { const dir = args[args.indexOf('--dir') + 1]; for (const f of rule.mkdir) { fs.mkdirSync(require('node:path').join(dir, f), { recursive: true }); fs.writeFileSync(require('node:path').join(dir, f, 'shot.png'), 'png') } }
if (rule.runsFor) {
  const sent = fs.readFileSync(process.env.FAKE_GH_LOG, 'utf8').trim().split('\\n').map(l => JSON.parse(l)).find(c => c.includes('POST'))
  const request = sent.find(a => a.startsWith('inputs[request]=')).split('=')[1]
  process.stdout.write(JSON.stringify({ workflow_runs: [{ id: 99, display_title: 'remote site r-other' }, { id: rule.runsFor, display_title: 'remote site ' + request }] }))
}
if (rule.stdoutFile) process.stdout.write(fs.readFileSync(rule.stdoutFile, 'utf8'))
process.stdout.write(rule.stdout ?? '')
process.stderr.write(rule.stderr ?? '')
process.exit(rule.status ?? 0)
`

let count = 0
function setup(rules = []) {
  const dir = join(scratch, String(++count))
  const remote = join(dir, 'remote.git')
  const work = join(dir, 'work')
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  git('config', 'user.email', 'remote@example.com')
  git('config', 'user.name', 'Remote Test')
  git('remote', 'add', 'origin', remote)
  writeFileSync(join(work, '.gitignore'), '.legan/\n')
  writeFileSync(join(work, 'thing.txt'), 'one\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'start')
  git('push', '-q', '-u', 'origin', 'main')
  git('switch', '-q', '-c', 'feat/remote')
  writeFileSync(join(bin, 'gh'), FAKE_GH)
  chmodSync(join(bin, 'gh'), 0o755)
  const rulesFile = join(dir, 'rules.json')
  writeFileSync(rulesFile, JSON.stringify(rules))
  const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, FAKE_GH_LOG: join(dir, 'gh.log'), FAKE_GH_RULES: rulesFile, LEGAN_REMOTE_POLL_MS: '1' }
  const remoteCmd = async argv => {
    const lines = []
    const io = { out: l => lines.push(l), err: l => lines.push(l), env, cwd: work }
    const code = await run(argv, io)
    return { code, lines, text: lines.join('\n') }
  }
  const ghCalls = () => existsSync(env.FAKE_GH_LOG) ? readFileSync(env.FAKE_GH_LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
  const remoteRef = ref => spawnSync('git', ['rev-parse', '--verify', '-q', `refs/heads/${ref}`], { cwd: remote, encoding: 'utf8' }).stdout.trim()
  const setRules = next => writeFileSync(rulesFile, JSON.stringify(next))
  return { work, git, remote: remoteCmd, ghCalls, remoteRef, setRules }
}

const DISPATCH = id => ({ args: 'api -X POST repos/{owner}/{repo}/actions/workflows/remote.yml/dispatches', stdout: id ? JSON.stringify({ workflow_run_id: id, run_url: 'x', html_url: `https://github.com/o/r/actions/runs/${id}` }) : '' })
const RUN = (id, status, conclusion = null, extra = {}) => ({
  args: `api repos/{owner}/{repo}/actions/runs/${id}`,
  stdout: JSON.stringify({ id, status, conclusion, html_url: `https://github.com/o/r/actions/runs/${id}`, created_at: '2026-12-18T10:00:00Z', updated_at: '2026-12-18T10:04:12Z', ...extra }),
})
const NO_FILES = { args: 'run download', status: 1, stderr: 'no valid artifacts found to download' }

test('a green lane pushes the scratch ref, starts the workflow with the run id GitHub returns, and deletes the ref after', async () => {
  const s = setup([DISPATCH(41), { ...RUN(41, 'queued'), once: true }, { ...RUN(41, 'in_progress'), once: true }, RUN(41, 'completed', 'success'), NO_FILES])
  const head = s.git('rev-parse', 'HEAD')
  const r = await s.remote(['site'])
  assert.equal(r.code, 0, r.text)
  const dispatched = s.ghCalls().find(c => c.includes('POST'))
  assert.ok(dispatched.includes('ref=remote/feat/remote/site'))
  assert.ok(dispatched.includes('inputs[task]=site'))
  assert.ok(dispatched.includes('inputs[options]={}'))
  assert.ok(dispatched.includes(`inputs[sha]=${head}`))
  assert.equal(s.remoteRef('remote/feat/remote/site'), '')
  assert.equal(s.remoteRef('feat/remote'), '')
  assert.match(r.lines.at(-1), /^Green: remote site on [0-9a-f]{7} in 4m12s passed\.$/)
  assert.ok(r.lines.includes('wait    queued'))
  assert.ok(r.lines.includes('wait    in progress'))
  assert.ok(r.lines.includes('ref     deleted the scratch branch remote/feat/remote/site'))
})

test('without a run id in the answer it finds the run by the request id in its name, not the newest run', async () => {
  const s = setup([DISPATCH(null), { args: 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs', runsFor: 77 }, RUN(77, 'completed', 'success'), NO_FILES])
  const r = await s.remote(['site', '--no-wait'])
  assert.equal(r.code, 0, r.text)
  assert.match(r.text, /Started https:\/\/github\.com\/o\/r\/actions\/runs\/77/)
  const listed = s.ghCalls().find(c => c[1]?.includes('/runs?'))
  assert.match(listed[1], /event=workflow_dispatch&branch=remote%2Ffeat%2Fremote%2Fsite/)
})

test('findRun matches the request id as a whole word', () => {
  const runs = [{ id: 1, display_title: 'remote site r-abc12345x' }, { id: 2, display_title: 'remote site r-abc12345' }]
  assert.equal(findRun(runs, 'r-abc12345').id, 2)
  assert.equal(findRun(runs, 'r-zzz'), null)
})

test('a red run prints only the failing lines of the red job, downloads its files and exits 1', async () => {
  const s = setup([
    DISPATCH(52),
    { args: 'api repos/{owner}/{repo}/actions/runs/52/jobs', stdout: JSON.stringify({ jobs: [{ name: 'remote server', conclusion: 'failure', html_url: 'https://github.com/o/r/actions/runs/52/job/153846212224' }] }) },
    RUN(52, 'completed', 'failure'),
    { args: 'api repos/{owner}/{repo}/actions/jobs/153846212224/logs', stdoutFile: join(fixtures, 'server-test.txt') },
    { args: 'run download 52', mkdir: ['remote-server'] },
  ])
  const r = await s.remote(['server', 'server/src/modules/channels/export.test.ts'])
  assert.equal(r.code, 1, r.text)
  const dispatched = s.ghCalls().find(c => c.includes('POST'))
  assert.ok(dispatched.includes('inputs[options]={"files":["src/modules/channels/export.test.ts"]}'))
  assert.ok(r.lines.includes('--- remote server'))
  assert.ok(r.lines.includes('      test at src/modules/channels/export.test.ts:94:1'))
  assert.ok(r.lines.includes('files   .legan/remote/52/ (remote-server)'))
  assert.ok(existsSync(join(s.work, '.legan/remote/52/remote-server/shot.png')))
  assert.match(r.lines.at(-1), /^Red: remote server src\/modules\/channels\/export\.test\.ts on [0-9a-f]{7} in 4m12s failed\./)
})

test('a dirty tree is refused and says how to include it', async () => {
  const s = setup([])
  writeFileSync(join(s.work, 'loose.txt'), 'x')
  const r = await s.remote(['site'])
  assert.equal(r.code, 1)
  assert.match(r.text, /1 uncommitted path \(loose\.txt\) would not reach CI\. Commit them, or pass --include-dirty/)
  assert.deepEqual(s.ghCalls(), [])
})

test('--include-dirty runs on a scratch commit of HEAD plus the loose files and leaves the tree and index alone', async () => {
  const s = setup([DISPATCH(60), RUN(60, 'completed', 'success'), NO_FILES])
  writeFileSync(join(s.work, 'loose.txt'), 'x')
  writeFileSync(join(s.work, 'thing.txt'), 'two\n')
  const head = s.git('rev-parse', 'HEAD')
  const before = s.git('status', '--porcelain')
  const r = await s.remote(['ui', '--include-dirty', '--no-wait'])
  assert.equal(r.code, 0, r.text)
  assert.match(r.lines[0], /\(HEAD plus 2 uncommitted paths\)/)
  const sent = s.ghCalls().find(c => c.includes('POST')).find(a => a.startsWith('inputs[sha]=')).split('=')[1]
  assert.notEqual(sent, head)
  assert.equal(s.git('rev-parse', `${sent}^`), head)
  assert.equal(s.git('show', `${sent}:loose.txt`), 'x')
  assert.equal(s.git('rev-parse', 'HEAD'), head)
  assert.equal(s.git('status', '--porcelain'), before)
  assert.equal(s.remoteRef('remote/feat/remote/ui'), sent)
})

test('--no-wait returns the URL, and --status --wait follows it to the end and deletes the ref', async () => {
  const s = setup([DISPATCH(70), RUN(70, 'queued')])
  const started = await s.remote(['stories', '--only', '^components-button--', '--no-wait'])
  assert.equal(started.code, 0, started.text)
  assert.match(started.text, /Started https:\/\/github\.com\/o\/r\/actions\/runs\/70\nRead it later: node ci\/dev\.mjs remote --status --wait/)
  assert.notEqual(s.remoteRef('remote/feat/remote/stories'), '')
  const running = await s.remote(['--status'])
  assert.equal(running.code, 0)
  assert.match(running.lines.at(-1), /^Running: remote stories --only \^components-button-- on [0-9a-f]{7} is queued/)
  s.setRules([{ ...RUN(70, 'in_progress'), once: true }, RUN(70, 'completed', 'success'), NO_FILES])
  const done = await s.remote(['--status', '--wait', '--json'])
  assert.equal(done.code, 0)
  const result = JSON.parse(done.lines.at(-1))
  assert.equal(result.conclusion, 'success')
  assert.equal(result.seconds, 252)
  assert.equal(s.remoteRef('remote/feat/remote/stories'), '')
})

test('GitHub out of reach exits with its own code', async () => {
  const s = setup([{ args: 'api -X POST', status: 1, stderr: 'error connecting to api.github.com: dial tcp: lookup api.github.com: no such host' }])
  const r = await s.remote(['site'])
  assert.equal(r.code, UNREACHABLE, r.text)
  assert.match(r.text, /GitHub could not be reached/)
  assert.equal(s.remoteRef('remote/feat/remote/site'), '')
})

test('a workflow GitHub does not have yet is a setup problem, and the scratch ref is removed', async () => {
  const s = setup([{ args: 'api -X POST', status: 1, stderr: 'gh: Not Found (HTTP 404)' }])
  const r = await s.remote(['site'])
  assert.equal(r.code, 2)
  assert.match(r.text, /A new workflow file starts only once it is on main/)
  assert.equal(s.remoteRef('remote/feat/remote/site'), '')
})

test('bad options are refused before anything is pushed', () => {
  assert.throws(() => taskFromArgs(['stories'], { only: '(' }), /Refused before pushing anything: only must be a regular expression/)
  assert.throws(() => taskFromArgs(['site', 'extra'], {}), /site takes no argument extra/)
  assert.throws(() => taskFromArgs(['journey'], {}), /Name one journey/)
  assert.throws(() => taskFromArgs(['rm'], {}), /No task rm/)
  assert.deepEqual(taskFromArgs(['drive', 'sign-in', 'go /workbench'], {}), { task: 'drive', options: { steps: ['sign-in', 'go /workbench'] } })
  const steps = Array.from({ length: 45 }, (_, at) => [`open /p${at}`, `shot p${at}`]).flat()
  const site = taskFromArgs(['drive', ...steps], { site: 'design.legan.app' })
  assert.equal(site.options.site, 'https://design.legan.app')
  assert.equal(site.parts.length, 3)
  assert.deepEqual(site.parts.flatMap(part => part.steps), steps)
  assert.equal(taskFromArgs(['drive', ...steps.slice(0, 40)], { site: 'https://legan.app', machines: '1' }).parts.length, 1)
  assert.throws(() => taskFromArgs(['drive', ...steps], { site: 'https://legan.app', machines: '1' }), /steps must be a list of 1 to 80/)
  assert.throws(() => taskFromArgs(['drive', 'open /'], { site: 'https://example.com' }), /not a public Legan site/)
  assert.throws(() => taskFromArgs(['drive', 'sign-in'], { site: 'https://legan.app' }), /needs a signed-in account/)
  assert.throws(() => taskFromArgs(['drive', 'open /'], { machines: '2' }), /--machines spreads a drive --site/)
  assert.throws(() => taskFromArgs(['stories'], { site: 'https://legan.app' }), /--site goes with drive/)
  assert.throws(() => taskFromArgs(['drive', 'open /'], { site: 'https://legan.app', machines: '13' }), /--machines is a whole number from 1 to 12/)
})

test('a cancelled run is red and says why it most often happens', () => {
  const v = verdictOf({ status: 'completed', conclusion: 'cancelled' }, { label: 'ui', sha: 'abcdef123' }, 30)
  assert.equal(v.code, 1)
  assert.match(v.line, /^Cancelled: remote ui on abcdef1 in 30s was stopped, most often by a newer remote run/)
})

test('a site drive over two runners pushes one scratch branch per part, so neither cancels the other, and counts the pictures', async () => {
  const s = setup([
    { ...DISPATCH(61), once: true }, DISPATCH(62),
    RUN(61, 'completed', 'success'), RUN(62, 'completed', 'success'),
    { args: 'run download 61', mkdir: ['remote-drive'] }, { args: 'run download 62', mkdir: ['remote-drive'] },
  ])
  const r = await s.remote(['drive', '--site', 'https://design.legan.app', '--machines', '2', 'open /iframe.html?id=a--b', 'shot a', 'open /iframe.html?id=c--d', 'shot c'])
  assert.equal(r.code, 0, r.text)
  const sent = s.ghCalls().filter(c => c.includes('POST'))
  assert.ok(sent[0].includes('ref=remote/feat/remote/drive-1of2'))
  assert.ok(sent[1].includes('ref=remote/feat/remote/drive-2of2'))
  assert.ok(sent[0].includes('inputs[options]={"steps":["open /iframe.html?id=a--b","shot a"],"site":"https://design.legan.app"}'))
  assert.ok(r.lines.includes('remote  drive on design.legan.app: 4 steps on 2 runners'))
  assert.ok(r.lines.includes('[2/2] files   .legan/remote/62/ (remote-drive)'))
  assert.ok(r.lines.includes('fetch   gh run download 61 --dir .legan/remote/61   (kept 7 days)'))
  assert.match(r.lines.at(-1), /^Green: 2 pictures from 2 runners in \d+s, in the evidence folders above\.$/)
})

const JOB = (run, copy, conclusion, job = 800 + copy) => ({ name: `remote ui copy ${copy}`, conclusion, html_url: `https://github.com/o/r/actions/runs/${run}/job/${job}`, started_at: '2026-12-18T10:00:00Z', completed_at: `2026-12-18T10:0${copy}:00Z` })
const FILM = 'a film draws a persistent entrance'

test('--repeat n starts one run of n copies on its own scratch ref, tallies them, and keeps only the failed copies\' lines and files', async () => {
  const s = setup([
    DISPATCH(80),
    { args: 'api repos/{owner}/{repo}/actions/runs/80/jobs', stdout: JSON.stringify({ jobs: [JOB(80, 1, 'success'), JOB(80, 2, 'failure'), JOB(80, 3, 'success')] }) },
    RUN(80, 'completed', 'failure'),
    { args: 'api repos/{owner}/{repo}/actions/jobs/802/logs', stdoutFile: join(fixtures, 'server-test.txt') },
    { args: 'run download 80', mkdir: ['remote-ui-2'] },
  ])
  const r = await s.remote(['ui', '--only', FILM, '--repeat', '3'])
  assert.equal(r.code, 1, r.text)
  const dispatched = s.ghCalls().find(c => c.includes('POST'))
  assert.ok(dispatched.includes('inputs[copies]=[1,2,3]'))
  assert.ok(dispatched.includes(`inputs[options]={"only":"${FILM}"}`))
  const ref = dispatched.find(a => a.startsWith('ref=')).slice(4)
  assert.match(ref, /^remote\/feat\/remote\/repeat-ui-[0-9a-f]{6}$/)
  assert.equal(s.ghCalls().filter(c => c[1] === 'repos/{owner}/{repo}/actions/runs/80').length, 1)
  const download = s.ghCalls().find(c => c[0] === 'run')
  assert.deepEqual(download.slice(-2), ['-n', 'remote-ui-2'])
  assert.ok(r.lines.includes('--- remote ui copy 2'))
  assert.ok(r.lines.includes('      test at src/modules/channels/export.test.ts:94:1'))
  assert.ok(r.lines.includes('files   .legan/remote/80/ (remote-ui-2)'))
  assert.equal(s.remoteRef(ref), '')
  assert.match(r.lines.at(-1), new RegExp(`^Red: remote ui --only ${FILM} on [0-9a-f]{7}, 3 copies side by side in 4m12s: 2 of 3 passed; copy 2 failed\\. One copy took 1m00s to 3m00s\\.$`))
})

test('--repeat with every copy green exits 0 and downloads nothing', async () => {
  const s = setup([
    DISPATCH(81),
    { args: 'api repos/{owner}/{repo}/actions/runs/81/jobs', stdout: JSON.stringify({ jobs: [JOB(81, 1, 'success'), JOB(81, 2, 'success')] }) },
    RUN(81, 'completed', 'success'),
  ])
  const r = await s.remote(['stories', '--only', '^pages--toast-inside-agent-panel$', '--repeat', '2', '--json'])
  assert.equal(r.code, 0, r.text)
  const result = JSON.parse(r.lines.at(-1))
  assert.deepEqual(result.tally.passed, [1, 2])
  assert.match(result.verdict, /2 of 2 passed\./)
  assert.ok(!s.ghCalls().some(c => c[0] === 'run'))
})

test('--repeat above the cap, or not a whole number, is refused before anything is pushed', async () => {
  const s = setup([])
  for (const n of ['51', '0', 'many']) {
    const r = await s.remote(['ui', '--repeat', n])
    assert.equal(r.code, 2)
    assert.match(r.text, /--repeat takes a whole number from 1 to 50: 50 copies side by side is the cap/)
  }
  assert.deepEqual(s.ghCalls(), [])
})

test('ui --only names a ui test, and a pattern that names none is refused with the names', () => {
  assert.deepEqual(taskFromArgs(['ui'], { only: FILM }), { task: 'ui', options: { only: FILM } })
  assert.throws(() => taskFromArgs(['ui'], { only: 'no such film' }), /No ui test is named like "no such film"[^]*a film draws a persistent entrance/)
})

test('the wait sleeps through the quiet time in one go, then reads fast and slows to the cap as the run overstays', () => {
  const plan = { every: 15000, quiet: 40000 }
  assert.equal(delayAfter(0, plan), 40000)
  assert.equal(delayAfter(25000, plan), 15000)
  assert.equal(delayAfter(40000, plan), FAST_MS)
  assert.equal(delayAfter(70000, plan), 3000)
  assert.equal(delayAfter(400000, plan), 15000)
  assert.equal(delayAfter(0, { every: 20000, fast: 20000 }), 20000)
  assert.equal(delayAfter(0, { every: 500 }), 500)
})

test('a poll knob in the environment is a fixed interval, and without one the pacer follows the plan from when the run started', async () => {
  const slept = []
  const pause = async ms => { slept.push(ms) }
  await pacer({ every: 15000, knob: '7', quiet: 40000, pause })()
  await pacer({ every: 15000, quiet: 40000, since: 1000, clock: () => 11000, pause })()
  await pacer({ every: 15000, since: 1000, clock: () => 61000, pause })()
  assert.deepEqual(slept, [7, 30000, 6000])
})

test('the quiet time is seven tenths of the fastest of the last five green runs with the same label, or 20 seconds with none', () => {
  const records = [
    { label: 'stories --only button', conclusion: 'success', seconds: 30 },
    { label: 'stories --only button', conclusion: 'success', seconds: 50 },
    { label: 'stories --only button', conclusion: 'failure', seconds: 10 },
    { label: 'stories', conclusion: 'success', seconds: 5 },
    { label: 'stories --only button', conclusion: 'success' },
  ]
  assert.equal(quietFor(records, { label: 'stories --only button' }), 21000)
  assert.equal(quietFor(records, { label: 'a11y' }), 20000)
})

test('a conditional read sends the last ETag and answers a 304 with the body it already has', () => {
  const sent = []
  const answers = [
    { ok: true, stdout: 'HTTP/2.0 200 OK\r\nEtag: W/"one"\r\n\r\n{"status":"queued"}', stderr: '' },
    { ok: false, stdout: 'HTTP/2.0 304 Not Modified\r\nEtag: W/"one"\r\n\r\n', stderr: 'gh: HTTP 304' },
    { ok: true, stdout: 'HTTP/2.0 200 OK\r\nEtag: W/"two"\r\n\r\n{"status":"completed"}', stderr: '' },
    { ok: false, stdout: 'HTTP/2.0 404 Not Found\r\n\r\n{"message":"Not Found"}', stderr: 'gh: Not Found (HTTP 404)' },
  ]
  const read = conditionalReader((...args) => { sent.push(args); return answers.shift() })
  assert.deepEqual(read('runs/1'), { ok: true, stdout: '{"status":"queued"}', stderr: '', counted: true })
  assert.deepEqual(read('runs/1'), { ok: true, stdout: '{"status":"queued"}', stderr: '', counted: false })
  assert.equal(read('runs/1').stdout, '{"status":"completed"}')
  assert.equal(read('runs/1').ok, false)
  assert.deepEqual(sent.map(a => a.join(' ')), ['runs/1 -i', 'runs/1 -i -H If-None-Match: W/"one"', 'runs/1 -i -H If-None-Match: W/"one"', 'runs/1 -i -H If-None-Match: W/"two"'])
  assert.deepEqual(splitResponse('{"plain":true}'), { status: 0, etag: null, body: '{"plain":true}' })
})

test('the command asks GitHub for the run id when it starts the workflow, and follows the run through 304 answers to its verdict', async () => {
  const head = status => `HTTP/2.0 ${status}\r\nEtag: W/"q"\r\n\r\n`
  const s = setup([
    DISPATCH(81),
    { args: 'api repos/{owner}/{repo}/actions/runs/81 -i -H', once: true, stdout: head('304 Not Modified'), stderr: 'gh: HTTP 304', status: 1 },
    { ...RUN(81, 'completed', 'success'), args: 'api repos/{owner}/{repo}/actions/runs/81 -i -H' },
    { ...RUN(81, 'queued'), stdout: head('200 OK') + RUN(81, 'queued').stdout },
    NO_FILES,
  ])
  const r = await s.remote(['site'])
  assert.equal(r.code, 0, r.text)
  assert.ok(s.ghCalls().find(c => c.includes('POST')).includes('return_run_details=true'))
  const reads = s.ghCalls().filter(c => c[1] === 'repos/{owner}/{repo}/actions/runs/81').map(c => c.slice(2).join(' '))
  assert.deepEqual(reads, ['-i', '-i -H If-None-Match: W/"q"', '-i -H If-None-Match: W/"q"'])
  assert.match(r.lines.at(-1), /^Green: remote site on [0-9a-f]{7} in \d/)
})
