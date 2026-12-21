import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { UNREACHABLE, findRun, historyOf, run, taskFromArgs, usualFor, verdictOf } from './remote.mjs'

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
if (rule.shell) require('node:child_process').execSync(rule.shell, { stdio: 'ignore' })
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
  const remoteCmd = async (argv, extra = {}) => {
    const lines = []
    const io = { out: l => lines.push(l), err: l => lines.push(l), env, cwd: work, ...extra }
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

test('the usual time is the median of the last five green runs with the same label, else of the same task, else unknown', () => {
  const records = [
    { label: 'stories --only button', conclusion: 'success', seconds: 900 },
    { label: 'stories --only button', conclusion: 'success', seconds: 30 },
    { label: 'stories --only button', conclusion: 'success', seconds: 50 },
    { label: 'stories --only button', conclusion: 'success', seconds: 40 },
    { label: 'stories --only button', conclusion: 'failure', seconds: 10 },
    { label: 'stories --only button', conclusion: 'success', seconds: 70 },
    { label: 'stories --only button', conclusion: 'success', seconds: 60 },
    { label: 'stories', conclusion: 'success', seconds: 300 },
    { label: 'stories --only button', conclusion: 'success' },
  ]
  assert.equal(usualFor(records, { label: 'stories --only button' }), 50000)
  assert.equal(usualFor(records, { label: 'stories --only card' }), 60000)
  assert.equal(usualFor(records, { label: 'a11y' }), 0)
})

test('the run history is read from every worktree, once per run, oldest first, and a broken file is skipped', () => {
  const roots = ['a', 'b', 'c'].map(name => join(scratch, `history-${name}`))
  const write = (root, records) => {
    mkdirSync(join(root, '.legan', 'remote'), { recursive: true })
    writeFileSync(join(root, '.legan', 'remote', 'runs.json'), typeof records === 'string' ? records : JSON.stringify(records))
  }
  write(roots[0], [{ id: 2, started: '2026-12-20T10:00:00Z', label: 'site' }, { id: 1, started: '2026-12-20T09:00:00Z', label: 'site' }])
  write(roots[1], [{ id: 2, started: '2026-12-20T10:00:00Z', label: 'site' }, { id: 3, started: '2026-12-20T09:30:00Z', label: 'site' }])
  write(roots[2], '{ not json')
  assert.deepEqual(historyOf([...roots, roots[0], join(scratch, 'history-none')]).map(r => r.id), [1, 3, 2])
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

const LIMITED = (args, seconds) => ({
  args,
  once: true,
  status: 1,
  stdout: `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: ${Math.ceil(Date.now() / 1000) + seconds}\r\nX-Ratelimit-Resource: core\r\n\r\n{"message":"API rate limit exceeded"}`,
  stderr: 'gh: API rate limit exceeded. (HTTP 403)\n',
})

test('a run read that meets GitHub\'s API limit says until when, waits for the reset, and goes on to the verdict', async () => {
  const s = setup([DISPATCH(91), LIMITED('api repos/{owner}/{repo}/actions/runs/91', 2), RUN(91, 'completed', 'success'), NO_FILES])
  const began = Date.now()
  const r = await s.remote(['site'])
  assert.equal(r.code, 0, r.text)
  assert.equal(r.lines.filter(line => /^GitHub's API limit is reached\. Waiting until \d\d:\d\d:\d\dZ\.$/.test(line)).length, 1, r.text)
  assert.ok(Date.now() - began >= 1000)
  assert.equal(s.ghCalls().filter(c => c[1] === 'repos/{owner}/{repo}/actions/runs/91').length, 2)
  assert.match(r.lines.at(-1), /^Green: remote site/)
})

test('a start of the workflow that meets the limit is not sent again when the run it asked for shows up after the wait', async () => {
  const s = setup([
    LIMITED('api -X POST repos/{owner}/{repo}/actions/workflows/remote.yml/dispatches', 2),
    { args: 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs', runsFor: 77 },
    RUN(77, 'completed', 'success'),
    NO_FILES,
  ])
  const r = await s.remote(['site', '--no-wait'])
  assert.equal(r.code, 0, r.text)
  assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
  assert.match(r.text, /Started https:\/\/github\.com\/o\/r\/actions\/runs\/77/)
})

test('a start that meets the limit is never sent twice: with no run to show for it, or no list to look in, remote stops, names the request and keeps the scratch branch', async () => {
  for (const look of [
    { args: 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs', stdout: JSON.stringify({ workflow_runs: [{ id: 5, display_title: 'remote site r-other' }] }) },
    { args: 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs', status: 1, stderr: 'gh: Server Error (HTTP 502)\n' },
  ]) {
    const s = setup([LIMITED('api -X POST repos/{owner}/{repo}/actions/workflows/remote.yml/dispatches', 2), look, DISPATCH(9)])
    const r = await s.remote(['site'])
    assert.equal(r.code, UNREACHABLE, r.text)
    assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
    const request = s.ghCalls().find(c => c.includes('POST')).find(a => a.startsWith('inputs[request]=')).split('=')[1]
    assert.match(r.lines.at(-1), new RegExp(`^GitHub's API limit answered the start of the workflow, so whether run ${request} started is unknown, and it is not started again`))
    assert.notEqual(s.remoteRef('remote/feat/remote/site'), '')
  }
})

test('every unsure end after a start names the request and keeps the scratch branch: a first wait past the budget, or a list that is not JSON', async () => {
  for (const rules of [
    [LIMITED('api -X POST repos/{owner}/{repo}/actions/workflows/remote.yml/dispatches', 70 * 60)],
    [LIMITED('api -X POST repos/{owner}/{repo}/actions/workflows/remote.yml/dispatches', 2), { args: 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs', stdout: '<html>not json' }],
  ]) {
    const s = setup([...rules, DISPATCH(9)])
    const r = await s.remote(['site'])
    assert.equal(r.code, UNREACHABLE, r.text)
    assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
    const request = s.ghCalls().find(c => c.includes('POST')).find(a => a.startsWith('inputs[request]=')).split('=')[1]
    assert.match(r.lines.at(-1), new RegExp(`^GitHub's API limit answered the start of the workflow, so whether run ${request} started is unknown, and it is not started again`))
    assert.notEqual(s.remoteRef('remote/feat/remote/site'), '')
  }
})

test('the runners of one site drive share one wait budget: two 40 minute waits stop the second runner', { timeout: 30000 }, async () => {
  const later = minutes => ({ status: 1, stderr: 'gh: API rate limit exceeded (HTTP 403)\n', stdout: `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: ${Math.ceil(Date.now() / 1000) + minutes * 60}\r\n\r\n{}` })
  const s = setup([
    { ...DISPATCH(61), once: true }, DISPATCH(62),
    { ...RUN(61, 'completed', 'success'), ...later(40), once: true }, { ...RUN(62, 'completed', 'success'), ...later(40), once: true },
    RUN(61, 'completed', 'success'), RUN(62, 'completed', 'success'),
    { args: 'run download 61', mkdir: ['remote-drive'] }, { args: 'run download 62', mkdir: ['remote-drive'] },
  ])
  const r = await s.remote(['drive', '--site', 'https://design.legan.app', '--machines', '2', 'open /iframe.html?id=a--b', 'shot a', 'open /iframe.html?id=c--d', 'shot c'], { limits: { pause: async () => {}, jitter: () => 0 } })
  assert.equal(r.code, UNREACHABLE, r.text)
  assert.equal(r.lines.filter(line => /still reached after 40 min of waiting in this command, and the next wait would pass 65 min/.test(line)).length, 1, r.text)
})

test('after a start that gave no run id, every unsure end names the request and keeps the scratch branch: no run in 30 looks, a list that is not JSON, a list past the limit budget', async () => {
  const LIST = 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs'
  for (const look of [
    { args: LIST, stdout: JSON.stringify({ workflow_runs: [null, { id: 5, display_title: 'remote site r-other' }] }) },
    { args: LIST, stdout: '<html>not json' },
    { args: LIST, status: 1, stderr: 'gh: API rate limit exceeded (HTTP 403)\n', stdout: `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: ${Math.ceil(Date.now() / 1000) + 70 * 60}\r\n\r\n{}` },
  ]) {
    const s = setup([DISPATCH(null), look])
    const r = await s.remote(['site'], { pace: { pause: async () => {} }, limits: { pause: async () => {}, jitter: () => 0 } })
    assert.equal(r.code, UNREACHABLE, r.text)
    assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
    const request = s.ghCalls().find(c => c.includes('POST')).find(a => a.startsWith('inputs[request]=')).split('=')[1]
    assert.match(r.lines.at(-1), new RegExp(`^GitHub took the start of the workflow but gave back no run id, so whether run ${request} started is unknown, and it is not started again`), r.text)
    assert.notEqual(s.remoteRef('remote/feat/remote/site'), '')
  }
})

test('a list of runs holding null entries or runs with no id is read past them to the run asked for', () => {
  assert.equal(findRun([null, { id: 3, display_title: 'remote site r-1' }, { display_title: 'remote site r-2' }], 'r-2'), null)
  assert.equal(findRun([null, 7, { id: 3, display_title: 'remote site r-1' }], 'r-1').id, 3)
})

test('after a start with no run id, a list read that answers 404 is looked at again, and the run it then shows is followed', async () => {
  const LIST = 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs'
  const s = setup([DISPATCH(null), { args: LIST, once: true, status: 1, stderr: 'gh: Not Found (HTTP 404)\n' }, { args: LIST, runsFor: 77 }, RUN(77, 'completed', 'success'), NO_FILES])
  const r = await s.remote(['site', '--no-wait'], { pace: { pause: async () => {} } })
  assert.equal(r.code, 0, r.text)
  assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
  assert.equal(s.ghCalls().filter(c => c[1]?.startsWith('repos/{owner}/{repo}/actions/workflows/remote.yml/runs')).length, 2)
  assert.match(r.text, /Started https:\/\/github\.com\/o\/r\/actions\/runs\/77/)
})

test('an unsure start asks to look for the run first, and deletes the scratch branch only at the commit it pushed', async () => {
  const s = setup([DISPATCH(null), { args: 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs', stdout: JSON.stringify({ workflow_runs: [] }) }])
  const head = s.git('rev-parse', 'HEAD')
  const r = await s.remote(['site'], { pace: { pause: async () => {} } })
  assert.equal(r.code, UNREACHABLE, r.text)
  assert.doesNotMatch(r.text, /git push origin --delete/)
  assert.match(r.lines.at(-1), new RegExp(`Look for a run named r-[0-9a-f]{8} on remote/feat/remote/site in the Actions tab first\\. If there is none, delete the scratch branch only at the commit this command pushed, since a newer run may use the same name: git push origin --force-with-lease=refs/heads/remote/feat/remote/site:${head} :refs/heads/remote/feat/remote/site\\. Then run the command again\\.$`))
})

test('findRun matches only a run with a usable id and a string title, and never throws on odd entries', () => {
  const odd = { toString: null, valueOf: null }
  const runs = [{ id: '', display_title: 'remote site r-9' }, { id: {}, display_title: 'remote site r-9' }, { id: 4, display_title: odd }, { id: 5, display_title: 'remote site r-9' }]
  assert.equal(findRun(runs, 'r-9').id, 5)
  assert.equal(findRun([{ id: 6, display_title: odd, name: 'remote site r-8' }], 'r-8').id, 6)
  assert.equal(findRun([{ id: 0, display_title: 'remote site r-7' }], 'r-7'), null)
})

const NO_PAUSE = { pace: { pause: async () => {} } }

test('a follow that stops before the run ends keeps the scratch branch and says what deletes it', async () => {
  const s = setup([DISPATCH(41), { args: 'api repos/{owner}/{repo}/actions/runs/41', status: 1, stderr: 'gh: Bad credentials (HTTP 401)\n' }])
  const r = await s.remote(['site'], NO_PAUSE)
  assert.notEqual(r.code, 0, r.text)
  assert.notEqual(s.remoteRef('remote/feat/remote/site'), '')
  assert.match(r.lines.at(-1), /The scratch branch remote\/feat\/remote\/site stays while run 41 may still be going: node ci\/dev\.mjs remote --status --wait --run 41 deletes it when the run ends, and remote --prune --delete once the run is over a day old\.$/)
})

test('a scratch branch origin refuses to delete is reported as not deleted, not as moved, and a later --status tries again', async () => {
  const s = setup([DISPATCH(41), RUN(41, 'completed', 'success'), NO_FILES])
  const hook = join(s.work, '..', 'remote.git', 'hooks', 'pre-receive')
  writeFileSync(hook, '#!/bin/sh\nwhile read old new ref; do case $new in 0000000000000000000000000000000000000000) echo "deleting is off here" >&2; exit 1;; esac; done\n')
  chmodSync(hook, 0o755)
  const r = await s.remote(['site'], NO_PAUSE)
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.some(line => /^ref     could not delete the scratch branch remote\/feat\/remote\/site: .*node ci\/dev\.mjs remote --prune --delete deletes it once its run is over a day old/.test(line)), r.text)
  assert.notEqual(s.remoteRef('remote/feat/remote/site'), '')
  rmSync(hook)
  const again = await s.remote(['--status'], NO_PAUSE)
  assert.equal(again.code, 0, again.text)
  assert.ok(again.lines.includes('ref     deleted the scratch branch remote/feat/remote/site'), again.text)
  assert.equal(s.remoteRef('remote/feat/remote/site'), '')
})

const HOUR = 3600000
const runOf = (id, sha, status, endedHoursAgo, conclusion = status === 'completed' ? 'success' : null, path = '.github/workflows/remote.yml') => ({ id, path, head_sha: sha, status, conclusion, created_at: new Date(Date.now() - (endedHoursAgo + 1) * HOUR).toISOString(), updated_at: new Date(Date.now() - endedHoursAgo * HOUR).toISOString() })
const RUNS_ON = (ref, runs, extra = {}) => ({ args: `api repos/{owner}/{repo}/actions/runs?branch=${encodeURIComponent(ref)}&`, stdout: JSON.stringify({ total_count: runs.length, workflow_runs: runs }), ...extra })

function pruneSetup() {
  const s = setup()
  const head = s.git('rev-parse', 'HEAD')
  const refs = ['remote/old/site', 'remote/busy/site', 'remote/fresh/site', 'remote/none/site', 'remote/moved/site', 'remote/waiting/site', 'remote/unread/site']
  for (const ref of refs) s.git('push', '-q', 'origin', `HEAD:refs/heads/${ref}`)
  s.git('push', '-q', 'origin', 'HEAD:refs/heads/scratch-kept')
  s.setRules([
    RUNS_ON('remote/old/site', [runOf(1, head, 'completed', 50, 'failure'), runOf(2, head, 'completed', 30)]),
    RUNS_ON('remote/busy/site', [runOf(3, head, 'completed', 50), runOf(4, head, 'in_progress', 40)]),
    RUNS_ON('remote/fresh/site', [runOf(5, head, 'completed', 2)]),
    RUNS_ON('remote/none/site', []),
    RUNS_ON('remote/moved/site', [runOf(6, 'f'.repeat(40), 'completed', 50)]),
    RUNS_ON('remote/waiting/site', [runOf(7, head, 'queued', 50)]),
    RUNS_ON('remote/unread/site', [], { status: 1, stderr: 'gh: Not Found (HTTP 404)\n' }),
  ])
  return { s, head, refs }
}

test('remote --prune is a dry run: it lists what it would delete, reads the runs of each branch paced and conditional, and deletes nothing', async () => {
  const { s, refs } = pruneSetup()
  let pauses = 0
  const r = await s.remote(['--prune'], { pace: { pause: async () => { pauses++ } } })
  assert.equal(r.code, 0, r.text)
  for (const ref of refs) assert.notEqual(s.remoteRef(ref), '', ref)
  assert.ok(r.lines.includes('would delete remote/old/site: run 2 success, ended 1d ago'), r.text)
  assert.ok(r.lines.includes('keep    remote/busy/site: run 4 is in progress'), r.text)
  assert.ok(r.lines.includes('keep    remote/fresh/site: its newest run 5 ended 2h ago, within a day'), r.text)
  assert.ok(r.lines.includes('keep    remote/none/site: no workflow run was started on it'), r.text)
  assert.match(r.text, /keep    remote\/moved\/site: it points at [0-9a-f]{7}, not at f{7} that its newest run 6 ran, so a run may be about to start/)
  assert.ok(r.lines.includes('keep    remote/waiting/site: run 7 is queued'), r.text)
  assert.ok(r.lines.includes('keep    remote/unread/site: its runs could not be read: gh: Not Found (HTTP 404); nothing was deleted for it. A 404 here most likely means the repo or the gh sign-in is wrong, not the branch: a branch with no runs reads as an empty list.'), r.text)
  assert.ok(!r.text.includes('scratch-kept'))
  assert.equal(r.lines.at(-1), 'Dry run: would delete 1 of 7 scratch branches under remote/ whose runs all ended over a day ago; deleted none. node ci/dev.mjs remote --prune --delete deletes them.')
  const reads = s.ghCalls().filter(c => c[1]?.includes('actions/runs?branch='))
  assert.equal(reads.length, 7)
  assert.ok(reads.every(c => c.includes('-i')))
  assert.equal(pauses, 6)
})

test('remote --prune --delete deletes only the scratch branches whose runs all ended over a day ago, each only at the commit it saw', async () => {
  const { s, refs } = pruneSetup()
  const r = await s.remote(['--prune', '--delete'], NO_PAUSE)
  assert.equal(r.code, 0, r.text)
  assert.equal(s.remoteRef('remote/old/site'), '')
  for (const ref of refs.filter(ref => ref !== 'remote/old/site')) assert.notEqual(s.remoteRef(ref), '', ref)
  assert.ok(r.lines.includes('deleted remote/old/site: run 2 success, ended 1d ago'), r.text)
  assert.equal(r.lines.at(-1), 'Deleted 1 of 7 scratch branches under remote/ whose runs all ended over a day ago; kept 6.')
})

test('remote --prune --delete keeps a branch that moves while its runs are read', async () => {
  const { s, head } = pruneSetup()
  const origin = join(s.work, '..', 'remote.git')
  s.setRules([
    RUNS_ON('remote/old/site', [runOf(2, head, 'completed', 30)], { shell: `cd '${origin}' && git update-ref refs/heads/remote/old/site $(git -c user.email=moved@example.com -c user.name=Moved commit-tree 'HEAD^{tree}' -p HEAD -m moved)` }),
    RUNS_ON('remote/busy/site', [runOf(3, head, 'completed', 26)]),
    { args: 'api repos/{owner}/{repo}/actions/runs?branch=', stdout: JSON.stringify({ total_count: 0, workflow_runs: [] }) },
  ])
  const r = await s.remote(['--prune', '--delete', '--json'], NO_PAUSE)
  assert.equal(r.code, 0, r.text)
  const result = JSON.parse(r.lines.at(-1))
  assert.deepEqual(result.deleted, ['remote/busy/site'])
  assert.match(result.refs.find(row => row.ref === 'remote/old/site').why, /moved on origin before its delete/)
  assert.equal(s.remoteRef('remote/busy/site'), '')
  assert.notEqual(s.remoteRef('remote/old/site'), '')
})

test('remote --prune stops inside the shared limit budget and deletes nothing after the stop', async () => {
  const { s, head } = pruneSetup()
  s.setRules([
    RUNS_ON('remote/busy/site', [runOf(3, head, 'completed', 26)], { status: 1, stderr: 'gh: API rate limit exceeded (HTTP 403)\n', stdout: `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: ${Math.ceil(Date.now() / 1000) + 70 * 60}\r\n\r\n{}` }),
    { args: 'api repos/{owner}/{repo}/actions/runs?branch=', stdout: JSON.stringify({ total_count: 1, workflow_runs: [runOf(1, head, 'completed', 30)] }) },
  ])
  const r = await s.remote(['--prune', '--delete'], { ...NO_PAUSE, limits: { pause: async () => {}, jitter: () => 0 } })
  assert.equal(r.code, UNREACHABLE, r.text)
  assert.match(r.lines.at(-1), /past the 65 min this command waits for it/)
  assert.equal(s.ghCalls().filter(c => c[1]?.includes('actions/runs?branch=')).length, 1)
  assert.notEqual(s.remoteRef('remote/busy/site'), '')
})

test('a branch under remote/ with a run of any other workflow, or a run with no readable path, is kept in the dry run and by --delete', async () => {
  for (const argv of [['--prune'], ['--prune', '--delete']]) {
    const s = setup()
    const head = s.git('rev-parse', 'HEAD')
    const refs = ['remote/human/feature', 'remote/mixed/site', 'remote/nopath/site', 'remote/old/site']
    for (const ref of refs) s.git('push', '-q', 'origin', `HEAD:refs/heads/${ref}`)
    s.setRules([
      RUNS_ON('remote/human/feature', [runOf(1, head, 'completed', 30, 'success', '.github/workflows/ci.yml')]),
      RUNS_ON('remote/mixed/site', [runOf(2, head, 'completed', 30), runOf(3, head, 'completed', 40, 'success', '.github/workflows/ci.yml')]),
      RUNS_ON('remote/nopath/site', [runOf(4, head, 'completed', 30, 'success', null)]),
      RUNS_ON('remote/old/site', [runOf(5, head, 'completed', 30)]),
    ])
    const r = await s.remote(argv, NO_PAUSE)
    assert.equal(r.code, 0, r.text)
    assert.ok(r.lines.includes('keep    remote/human/feature: it has a run of another workflow, so it is not a scratch branch'), r.text)
    assert.ok(r.lines.includes('keep    remote/mixed/site: it has a run of another workflow, so it is not a scratch branch'), r.text)
    assert.ok(r.lines.includes('keep    remote/nopath/site: run 4 names no workflow file, so it may not be a scratch branch'), r.text)
    for (const ref of refs.slice(0, 3)) assert.notEqual(s.remoteRef(ref), '', `${argv.join(' ')} ${ref}`)
    assert.equal(s.remoteRef('remote/old/site') === '', argv.includes('--delete'))
  }
})

test('a list of runs that is not JSON keeps its branch, says so, and deletes nothing for it', async () => {
  const { s } = pruneSetup()
  s.setRules([
    RUNS_ON('remote/busy/site', [], { stdout: '<html>busy</html>' }),
    { args: 'api repos/{owner}/{repo}/actions/runs?branch=', stdout: JSON.stringify({ total_count: 0, workflow_runs: [] }) },
  ])
  const r = await s.remote(['--prune', '--delete'], NO_PAUSE)
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.includes('keep    remote/busy/site: its runs could not be read: the answer was not JSON; nothing was deleted for it'), r.text)
  assert.notEqual(s.remoteRef('remote/busy/site'), '')
})

test('remote --prune --delete stops when GitHub answers 5xx: it names GitHub as unreachable, exits 3, and keeps what it already deleted deleted', async () => {
  const { s, head } = pruneSetup()
  s.setRules([
    RUNS_ON('remote/busy/site', [runOf(3, head, 'completed', 30)]),
    RUNS_ON('remote/fresh/site', [], { status: 1, stderr: 'gh: Server Error (HTTP 502)\n' }),
    RUNS_ON('remote/old/site', [runOf(2, head, 'completed', 30)]),
  ])
  const r = await s.remote(['--prune', '--delete'], NO_PAUSE)
  assert.equal(r.code, UNREACHABLE, r.text)
  assert.ok(r.lines.includes('deleted remote/busy/site: run 3 success, ended 1d ago'), r.text)
  assert.equal(r.lines.at(-1), 'GitHub could not be reached: gh: Server Error (HTTP 502)')
  assert.ok(!r.text.includes('Deleted '), r.text)
  assert.equal(s.remoteRef('remote/busy/site'), '')
  assert.notEqual(s.remoteRef('remote/old/site'), '')
  assert.equal(s.ghCalls().filter(c => c[1]?.includes('actions/runs?branch=')).length, 2)
})

test('--delete goes only with --prune, and --prune takes no task and no --status', async () => {
  const s = setup()
  for (const argv of [['site', '--delete'], ['--status', '--delete'], ['--prune', '--status'], ['--prune', 'site']]) {
    const r = await s.remote(argv)
    assert.equal(r.code, 2, `${argv.join(' ')}: ${r.text}`)
  }
  assert.equal(s.ghCalls().length, 0)
})

test('a run id from the start that is not a usable id is not followed: the run is looked up by its request token instead', async () => {
  for (const id of ['abc', {}, -3, '0']) {
    const s = setup([{ args: 'api -X POST repos/{owner}/{repo}/actions/workflows/remote.yml/dispatches', stdout: JSON.stringify({ workflow_run_id: id, html_url: 'https://github.com/o/r/actions/runs/x' }) }, { args: 'api repos/{owner}/{repo}/actions/workflows/remote.yml/runs', runsFor: 77 }, RUN(77, 'completed', 'success'), NO_FILES])
    const r = await s.remote(['site', '--no-wait'], NO_PAUSE)
    assert.equal(r.code, 0, `${JSON.stringify(id)}: ${r.text}`)
    assert.match(r.text, /Started https:\/\/github\.com\/o\/r\/actions\/runs\/77/, JSON.stringify(id))
  }
})
