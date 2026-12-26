import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { run } from './live.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'legan-live-cmd-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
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
for (const [name, text] of Object.entries(rule.files ?? {})) {
  const file = path.join(args[args.indexOf('--dir') + 1], name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
if (rule.runsFor) {
  const sent = fs.readFileSync(process.env.FAKE_GH_LOG, 'utf8').trim().split('\\n').map(l => JSON.parse(l)).find(c => c.includes('POST'))
  const request = sent.find(a => a.startsWith('inputs[request]=')).split('=')[1]
  process.stdout.write(JSON.stringify({ workflow_runs: [{ id: 99, display_title: 'live site l-other' }, { id: rule.runsFor, display_title: 'live site ' + request, html_url: 'https://github.com/o/r/actions/runs/' + rule.runsFor }] }))
}
const shown = args.includes('-i') ? rule.stdout ?? '' : (rule.stdout ?? '').replace(/^HTTP[^]*?\\r\\n\\r\\n/, '')
process.stdout.write(shown.replace(/RESET_IN_(\\d+)/, (_, seconds) => Math.ceil(Date.now() / 1000) + Number(seconds)))
process.stderr.write(rule.stderr ?? '')
process.exit(rule.status ?? 0)
`

function setup(rules) {
  const dir = mkdtempSync(join(scratch, 'case-'))
  const work = join(dir, 'work')
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  writeFileSync(join(bin, 'gh'), FAKE_GH)
  chmodSync(join(bin, 'gh'), 0o755)
  const rulesFile = join(dir, 'rules.json')
  writeFileSync(rulesFile, JSON.stringify(rules))
  const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, FAKE_GH_LOG: join(dir, 'gh.log'), FAKE_GH_RULES: rulesFile, LEGAN_LIVE_POLL_MS: '1' }
  const live = async (argv, extra = {}) => {
    const lines = []
    const code = await run(argv, { out: l => lines.push(l), err: l => lines.push(l), env, cwd: work, ...extra })
    return { code, lines, text: lines.join('\n') }
  }
  const ghCalls = () => existsSync(env.FAKE_GH_LOG) ? readFileSync(env.FAKE_GH_LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
  return { live, ghCalls }
}

const LIMITED = (args, seconds) => ({
  args,
  once: true,
  status: 1,
  stdout: `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: RESET_IN_${seconds}\r\nX-Ratelimit-Resource: core\r\n\r\n{"message":"API rate limit exceeded"}`,
  stderr: 'gh: API rate limit exceeded. (HTTP 403)\n',
})
const RUN = { args: 'api repos/{owner}/{repo}/actions/runs/5', stdout: JSON.stringify({ id: 5, status: 'completed', conclusion: 'success', html_url: 'https://github.com/o/r/actions/runs/5' }) }
const DOWNLOAD = { args: 'run download 5', files: { 'live-site/summary.json': JSON.stringify({ verdict: 'passed', line: 'Every step passed.', failing: [] }) } }

test('a live run whose read meets GitHub\'s API limit says until when, waits for the reset, and prints the verdict', async () => {
  const s = setup([
    { args: 'api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', stdout: JSON.stringify({ workflow_run_id: 5, html_url: 'https://github.com/o/r/actions/runs/5' }) },
    LIMITED('api repos/{owner}/{repo}/actions/runs/5', 2),
    RUN,
    DOWNLOAD,
  ])
  const began = Date.now()
  const r = await s.live([])
  assert.equal(r.code, 0, r.text)
  assert.equal(r.lines.filter(line => /^GitHub's API limit is reached\. Waiting until \d\d:\d\d:\d\dZ\.$/.test(line)).length, 1, r.text)
  assert.ok(Date.now() - began >= 1000)
  assert.equal(r.lines.at(-1), 'Passed: live site. Every step passed.')
})

test('a live start that meets the limit is never sent twice: with no run to show for it, or no list to look in, live stops and names the request', async () => {
  for (const look of [
    { args: 'api repos/{owner}/{repo}/actions/workflows/live.yml/runs', stdout: JSON.stringify({ workflow_runs: [{ id: 4, display_title: 'live site l-other' }] }) },
    { args: 'api repos/{owner}/{repo}/actions/workflows/live.yml/runs', status: 1, stderr: 'gh: Server Error (HTTP 502)\n' },
  ]) {
    const s = setup([
      LIMITED('api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', 2),
      look,
      { args: 'api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', stdout: JSON.stringify({ workflow_run_id: 5, html_url: 'https://github.com/o/r/actions/runs/5' }) },
      RUN,
      DOWNLOAD,
    ])
    const r = await s.live([], { limits: { pause: async () => {}, jitter: () => 0 }, pace: { pause: async () => {} } })
    assert.equal(r.code, 3, r.text)
    assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
    const request = s.ghCalls().find(c => c.includes('POST')).find(a => a.startsWith('inputs[request]=')).split('=')[1]
    assert.match(r.lines.at(-1), new RegExp(`^GitHub's API limit answered the start of live\\.yml, so whether run ${request} started is unknown, and it is not started again`))
  }
})

test('every unsure end after a live start names the request: a first wait past the budget, or a list that is not JSON', async () => {
  for (const rules of [
    [LIMITED('api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', 70 * 60)],
    [LIMITED('api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', 2), { args: 'api repos/{owner}/{repo}/actions/workflows/live.yml/runs', stdout: '<html>not json' }],
  ]) {
    const s = setup([...rules, RUN, DOWNLOAD])
    const r = await s.live([], { limits: { pause: async () => {}, jitter: () => 0 }, pace: { pause: async () => {} } })
    assert.equal(r.code, 3, r.text)
    assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
    const request = s.ghCalls().find(c => c.includes('POST')).find(a => a.startsWith('inputs[request]=')).split('=')[1]
    assert.match(r.lines.at(-1), new RegExp(`^GitHub's API limit answered the start of live\\.yml, so whether run ${request} started is unknown, and it is not started again`))
  }
})

test('after a live start that gave no run id, a list that is not JSON or past the limit budget ends unsure and names the request', async () => {
  const LIST = 'api repos/{owner}/{repo}/actions/workflows/live.yml/runs'
  for (const look of [
    { args: LIST, stdout: '<html>not json' },
    { ...LIMITED(LIST, 70 * 60), once: false },
  ]) {
    const s = setup([{ args: 'api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', stdout: '' }, look, RUN, DOWNLOAD])
    const r = await s.live([])
    assert.equal(r.code, 3, r.text)
    assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
    const request = s.ghCalls().find(c => c.includes('POST')).find(a => a.startsWith('inputs[request]=')).split('=')[1]
    assert.match(r.lines.at(-1), new RegExp(`^GitHub took the start of live\\.yml but gave back no run id, so whether run ${request} started is unknown, and it is not started again`), r.text)
  }
})

test('a live start whose run list or job list meets the limit says until when, because both reads ask for the headers that name the reset', async () => {
  const LIST = 'api repos/{owner}/{repo}/actions/workflows/live.yml/runs?event=workflow_dispatch&branch=main&per_page=30'
  const JOBS = 'api repos/{owner}/{repo}/actions/runs/5/jobs?per_page=20'
  const s = setup([
    { args: 'api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', stdout: '' },
    LIMITED(LIST, 60),
    { args: LIST, runsFor: 5 },
    LIMITED(JOBS, 120),
    { args: JOBS, stdout: JSON.stringify({ jobs: [] }) },
    { ...RUN, stdout: RUN.stdout.replace('"success"', '"failure"') },
    { args: 'run download 5', status: 1, stderr: 'no artifacts\n' },
  ])
  const at = { now: Date.now() }
  const r = await s.live([], { limits: { clock: () => at.now, pause: async ms => { at.now += ms }, jitter: () => 0 } })
  assert.equal(r.code, 1, r.text)
  assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
  assert.equal(r.lines.filter(line => /^GitHub's API limit is reached\. Waiting until \d\d:\d\d:\d\dZ\.$/.test(line)).length, 2, r.text)
  assert.doesNotMatch(r.text, /gave no reset time/)
})

test('after a live start with no run id, a list read that answers 404 is looked at again, and the run it then shows is followed', async () => {
  const LIST = 'api repos/{owner}/{repo}/actions/workflows/live.yml/runs'
  const s = setup([{ args: 'api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', stdout: '' }, { args: LIST, once: true, status: 1, stderr: 'gh: Not Found (HTTP 404)\n' }, { args: LIST, runsFor: 5 }, RUN, DOWNLOAD])
  const r = await s.live([], { pace: { pause: async () => {} } })
  assert.equal(r.code, 0, r.text)
  assert.equal(s.ghCalls().filter(c => c.includes('POST')).length, 1)
  assert.equal(s.ghCalls().filter(c => c[1]?.startsWith('repos/{owner}/{repo}/actions/workflows/live.yml/runs')).length, 2)
  assert.match(r.text, /actions\/runs\/5/)
})

test('a run id from a live start that is not a usable id is not followed: the run is looked up by its request token instead', async () => {
  for (const id of ['abc', {}, -3]) {
    const s = setup([{ args: 'api -X POST repos/{owner}/{repo}/actions/workflows/live.yml/dispatches', stdout: JSON.stringify({ workflow_run_id: id, html_url: 'https://github.com/o/r/actions/runs/x' }) }, { args: 'api repos/{owner}/{repo}/actions/workflows/live.yml/runs', runsFor: 5 }, RUN, DOWNLOAD])
    const r = await s.live([], { pace: { pause: async () => {} } })
    assert.equal(r.code, 0, `${JSON.stringify(id)}: ${r.text}`)
    assert.match(r.text, /actions\/runs\/5/, JSON.stringify(id))
  }
})
