import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { skipFixtureMaintenance } from '../git-fixture.mjs'
import { recordPass } from '../checked.mjs'
import { checksOf, failuresOf, MAX_REFRESHES, run } from './land.mjs'
import { newerOverlapping, overlap, specifiers, targets } from './land/overlap.mjs'
import { runCheck } from './land/pull.mjs'

const fixtures = join(import.meta.dirname, '../failing-lines')
const scratch = mkdtempSync(join(tmpdir(), 'legan-land-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + '\\n')
const rules = JSON.parse(fs.readFileSync(process.env.FAKE_GH_RULES, 'utf8'))
const usedFile = process.env.FAKE_GH_RULES + '.used'
const used = fs.existsSync(usedFile) ? JSON.parse(fs.readFileSync(usedFile, 'utf8')) : []
const joined = args.join(' ')
const route = args[0] === 'api' && !args.includes('-X') ? args[1].replace('repos/{owner}/{repo}/', '') : ''
const read = /^pulls\\?state=\\w+&head=\\{owner\\}%3A/.test(route) ? 'list' : /^pulls\\/\\d+$/.test(route) ? 'view' : ''
const checksOf = route.match(/^(?:commits\\/(\\w+)\\/(check-runs|status)\\?|actions\\/(runs)\\?head_sha=(\\w+)&)/)
const at = rules.findIndex((r, i) => (r.read ? r.read === read : joined.startsWith(r.args)) && !(r.once && used.includes(i)))
const seenFile = process.env.FAKE_GH_RULES + '.seen'
const HEAD = 'a'.repeat(40)
const rest = v => ({
  node_id: v.id, number: v.number, html_url: v.url, title: v.title,
  state: v.state === 'OPEN' || !v.state ? 'open' : 'closed', merged_at: v.state === 'MERGED' ? '2026-12-18T11:00:00Z' : null,
  base: { ref: v.baseRefName ?? 'main' }, head: { ref: v.headRefName ?? 'feat/land', sha: v.headRefOid === undefined ? HEAD : v.headRefOid },
  auto_merge: v.autoMergeRequest ?? null,
})
if (checksOf && at === -1) {
  const seen = JSON.parse(fs.readFileSync(seenFile, 'utf8'))
  if ((checksOf[1] ?? checksOf[4]) !== seen.head) { process.stderr.write('gh: No commit found for SHA (HTTP 422)\\n'); process.exit(1) }
  const page = Number(route.match(/[?&]page=(\\d+)/)[1])
  const part = list => list.slice((page - 1) * 100, page * 100)
  const lower = value => value ? value.toLowerCase() : null
  const only = route.match(/[?&]check_name=([^&]+)/)?.[1]
  const runs = seen.rollup.filter(c => c.__typename === 'CheckRun' && (!only || c.name === decodeURIComponent(only)))
  const names = [...new Set(runs.map(c => c.workflowName).filter(Boolean))]
  const body = JSON.stringify(checksOf[2] === 'check-runs'
    ? { check_runs: part(runs.map(c => ({ name: c.name, status: lower(c.status), conclusion: lower(c.conclusion), started_at: c.startedAt, details_url: c.detailsUrl, check_suite: { id: names.indexOf(c.workflowName) + 1 } }))) }
    : checksOf[2] === 'status'
      ? { statuses: part(seen.rollup.filter(c => c.__typename === 'StatusContext').map(c => ({ context: c.context, state: lower(c.state), target_url: c.targetUrl }))) }
      : { workflow_runs: part(names.map((name, i) => ({ name, check_suite_id: i + 1, event: name === 'remote' ? 'workflow_dispatch' : 'pull_request' }))) })
  const etag = '"' + require('node:crypto').createHash('sha1').update(route + body).digest('hex') + '"'
  const same = args.includes('If-None-Match: ' + etag)
  if (same) fs.appendFileSync(process.env.FAKE_GH_LOG + '.free', route + '\\n')
  process.stdout.write('HTTP/2.0 ' + (same ? '304 Not Modified' : '200 OK') + '\\r\\nEtag: ' + etag + '\\r\\n\\r\\n' + (same ? '' : body))
  process.exit(same ? 1 : 0)
}
if (at === -1) { process.stderr.write('fake gh has no rule for: ' + joined + '\\n'); process.exit(9) }
const rule = rules[at]
if (rule.once) fs.writeFileSync(usedFile, JSON.stringify([...used, at]))
if (rule.read && !rule.status) {
  const said = JSON.parse(rule.run ? require('node:child_process').execSync(rule.run, { encoding: 'utf8', shell: '/bin/sh' }) : rule.stdout)
  if (read === 'view') fs.writeFileSync(seenFile, JSON.stringify({ head: rest(said).head.sha, rollup: said.statusCheckRollup ?? [] }))
  process.stdout.write(JSON.stringify(read === 'list' ? said.map(rest) : { ...rest(said), mergeable_state: (said.mergeStateStatus ?? 'unknown').toLowerCase() }))
  process.exit(0)
}
if (rule.stdoutFile) process.stdout.write(fs.readFileSync(rule.stdoutFile, 'utf8'))
if (rule.run) process.stdout.write(require('node:child_process').execSync(rule.run, { encoding: 'utf8', shell: '/bin/sh' }))
process.stdout.write((rule.stdout ?? '').replace(/RESET_IN_(\\d+)/, (_, seconds) => Math.ceil(Date.now() / 1000) + Number(seconds)))
process.stderr.write(rule.stderr ?? '')
process.exit(rule.status ?? 0)
`

const STUB_BODY = `import { appendFileSync } from 'node:fs'
appendFileSync(process.env.STUB_RUN_LOG, 'pr-body ' + process.argv.slice(2).join(' ') + '\\n')
if (process.env.STUB_BODY_EXIT === '1') {
  console.log('- The body has no ## Before / after section.')
  console.log('1 fault in the pull request body.')
  process.exit(1)
}
console.log('The pull request body is complete.')
`

const STUB_RUN = `import { appendFileSync } from 'node:fs'
appendFileSync(process.env.STUB_RUN_LOG, process.argv.slice(2).join(' ') + '\\n')
console.log('pass  static     0.1s')
process.exit(Number(process.env.STUB_RUN_EXIT ?? 0))
`

let count = 0
function setup({ rules = [], subject = 'feat(ci): land a pull request with one command', file = 'thing.txt', content = 'one\n' } = {}) {
  const dir = join(scratch, String(++count))
  const remote = join(dir, 'remote.git')
  const work = join(dir, 'work')
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  skipFixtureMaintenance(work, remote)
  git('config', 'user.email', 'land@example.com')
  git('config', 'user.name', 'Land Test')
  git('remote', 'add', 'origin', remote)
  mkdirSync(join(work, 'ci'))
  writeFileSync(join(work, 'ci/run.mjs'), STUB_RUN)
  writeFileSync(join(work, 'ci/pr-body.mjs'), STUB_BODY)
  git('add', '-A')
  git('commit', '-q', '-m', 'start')
  git('push', '-q', '-u', 'origin', 'main')
  git('switch', '-q', '-c', 'feat/land')
  mkdirSync(join(work, file, '..'), { recursive: true })
  writeFileSync(join(work, file), content)
  git('add', '-A')
  git('commit', '-q', '-m', subject)
  writeFileSync(join(bin, 'gh'), FAKE_GH)
  chmodSync(join(bin, 'gh'), 0o755)
  const rulesFile = join(dir, 'rules.json')
  writeFileSync(rulesFile, JSON.stringify(rules))
  writeFileSync(join(dir, 'body.md'), '## Why\n\nBecause.\n')
  const env = {
    ...process.env,
    PATH: bin + delimiter + process.env.PATH,
    FAKE_GH_LOG: join(dir, 'gh.log'),
    FAKE_GH_RULES: rulesFile,
    STUB_RUN_LOG: join(dir, 'run.log'),
    LEGAN_LAND_POLL_MS: '1',
  }
  const land = async (argv, extra = {}, { follow = false, limits, pace = { pause: async () => {} } } = {}) => {
    if (!follow && !argv.includes('--status')) argv = [...argv, '--no-wait']
    const lines = []
    const io = { out: l => lines.push(l), err: l => lines.push(l), env: { ...env, ...extra }, cwd: work, limits, pace }
    const code = await run(argv, io)
    return { code, lines, text: lines.join('\n') }
  }
  const ghCalls = () => existsSync(env.FAKE_GH_LOG) ? readFileSync(env.FAKE_GH_LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
  const ran = () => existsSync(env.STUB_RUN_LOG) ? readFileSync(env.STUB_RUN_LOG, 'utf8').trim().split('\n').filter(Boolean) : []
  const changedRuns = () => ran().filter(line => !line.startsWith('pr-body '))
  const bodyChecks = () => ran().filter(line => line.startsWith('pr-body '))
  const remoteHead = branch => spawnSync('git', ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { cwd: remote, encoding: 'utf8' }).stdout.trim()
  return { dir, remote, work, git, land, ghCalls, changedRuns, bodyChecks, remoteHead, body: join(dir, 'body.md'), rulesFile, env }
}

const NO_PR = { read: 'list', stdout: '[]' }
const OPEN_PR = { read: 'list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }]) }
const CREATE = 'api repos/{owner}/{repo}/pulls -f'
const OPENED = { args: CREATE, stdout: '{"number":7,"url":"https://github.com/o/r/pull/7"}\n' }
const ODD = { args: CREATE, status: 1, stderr: 'gh: Server Error (HTTP 502)\n' }

test('land refuses on main and touches nothing', async () => {
  const s = setup()
  s.git('switch', '-q', 'main')
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 1)
  assert.match(r.text, /You are on main/)
  assert.deepEqual(s.ghCalls(), [])
  assert.deepEqual(s.changedRuns(), [])
})

test('land refuses with uncommitted changes and names them', async () => {
  const s = setup()
  writeFileSync(join(s.work, 'loose.txt'), 'x')
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 1)
  assert.match(r.text, /uncommitted path first: loose\.txt/)
  assert.deepEqual(s.changedRuns(), [])
})

test('land refuses a commit subject that is not type(scope): subject before it checks anything', async () => {
  const s = setup({ rules: [NO_PR], subject: 'Add the land command' })
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 1)
  assert.match(r.text, /Title: "Add the land command" is not type\(scope\): subject/)
  assert.deepEqual(s.changedRuns(), [])
  assert.equal(s.remoteHead('feat/land'), '')
})

test('land runs ci/pr-body.mjs on the body file and pushes nothing when it fails', async () => {
  const s = setup({ rules: [NO_PR] })
  const r = await s.land(['--body-file', s.body], { STUB_BODY_EXIT: '1' })
  assert.equal(r.code, 1)
  assert.ok(r.lines.includes('    - The body has no ## Before / after section.'))
  assert.match(r.lines.at(-1), /Fix the body in .*body\.md, then run land again\. Nothing was pushed\./)
  assert.deepEqual(s.bodyChecks(), [`pr-body ${s.body}`])
  assert.deepEqual(s.changedRuns(), [])
  assert.equal(s.remoteHead('feat/land'), '')
})

test('land runs changed, pushes with upstream and opens the PR from the body file, with no admin merge', async () => {
  const s = setup({ rules: [NO_PR, OPENED] })
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 0, r.text)
  assert.deepEqual(s.changedRuns(), ['changed'])
  assert.equal(s.remoteHead('feat/land'), s.git('rev-parse', 'HEAD'))
  assert.equal(s.git('rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feat/land')
  const calls = s.ghCalls()
  assert.deepEqual(calls[1].slice(0, 10), ['api', 'repos/{owner}/{repo}/pulls', '-f', 'title=feat(ci): land a pull request with one command', '-f', 'head=feat/land', '-f', 'base=main', '-F', `body=@${s.body}`])
  assert.ok(calls.flat().every(a => a !== '--admin' && a !== '--auto'))
  assert.equal(r.lines.at(-1), 'Opened https://github.com/o/r/pull/7. Follow it to the merge in the background: node ci/dev.mjs land --follow')
})

test('a second land on the same branch pushes and reports without opening a second PR', async () => {
  const s = setup({ rules: [OPEN_PR] })
  writeFileSync(join(s.work, 'thing.txt'), 'two\n')
  s.git('commit', '-q', '-am', 'second')
  const r = await s.land([])
  assert.equal(r.code, 0, r.text)
  assert.equal(s.remoteHead('feat/land'), s.git('rev-parse', 'HEAD'))
  assert.equal(creates(s).length, 0)
  assert.match(r.text, /#7 is already open/)
  assert.match(r.lines.at(-1), /^Updated https:\/\/github\.com\/o\/r\/pull\/7\./)
  assert.ok(!s.ghCalls().some(c => c.includes('PATCH')))
})

test('a failing changed run stops land before anything is pushed', async () => {
  const s = setup({ rules: [NO_PR] })
  const r = await s.land(['--body-file', s.body], { STUB_RUN_EXIT: '1' })
  assert.equal(r.code, 1)
  assert.match(r.text, /pass {2}static/)
  assert.match(r.lines.at(-1), /changed failed, so nothing was pushed/)
  assert.equal(s.remoteHead('feat/land'), '')
})

test('--checked skips changed only when it names the passing run of the files HEAD holds', async () => {
  const s = setup({ rules: [NO_PR, OPENED] })
  writeFileSync(join(s.work, 'thing.txt'), 'checked\n')
  const id = recordPass(s.work)
  s.git('commit', '-q', '-am', 'feat(ci): checked change')
  const wrong = await s.land(['--body-file', s.body, '--checked', 'abcdef123456'])
  assert.equal(wrong.code, 1)
  assert.match(wrong.text, /Not checked: the last passing run here is/)
  const right = await s.land(['--body-file', s.body, '--checked', id])
  assert.equal(right.code, 0, right.text)
  assert.deepEqual(s.changedRuns(), [])
  writeFileSync(join(s.work, 'thing.txt'), 'moved on\n')
  s.git('commit', '-q', '-am', 'later')
  const stale = await s.land(['--body-file', s.body, '--checked', id])
  assert.equal(stale.code, 1)
  assert.match(stale.text, /checked other files than the ones HEAD holds now/)
})

test('land never force-pushes: a remote branch with other commits stops it', async () => {
  const s = setup({ rules: [NO_PR, OPENED] })
  s.git('push', '-q', 'origin', 'HEAD:refs/heads/feat/land')
  const before = s.remoteHead('feat/land')
  s.git('commit', '-q', '--amend', '-m', 'feat(ci): rewritten')
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 1)
  assert.match(r.text, /land never force-pushes/)
  assert.equal(s.remoteHead('feat/land'), before)
})

const view = (state, rollup, extra = {}) => ({
  read: 'view',
  stdout: JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7', title: 'feat(ci): land', state, mergeStateStatus: 'CLEAN', autoMergeRequest: { mergeMethod: 'SQUASH' }, statusCheckRollup: rollup, ...extra }),
})
const entries = checks => checks.map(c => runCheck({ name: c.name, status: c.status.toLowerCase(), conclusion: c.conclusion?.toLowerCase() ?? null, started_at: c.startedAt, details_url: c.detailsUrl }, c.workflowName))
const check = (name, conclusion, job, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion, startedAt: '2026-12-18T10:00:00Z', detailsUrl: `https://github.com/o/r/actions/runs/1/job/${job}` })

test('--status keeps the newest run of a check that ran twice', async () => {
  const old = { ...check('server', 'FAILURE', 1), startedAt: '2026-12-18T09:00:00Z' }
  const s = setup({ rules: [OPEN_PR, view('OPEN', [old, check('server', 'SUCCESS', 2), check('ci', 'SUCCESS', 3)])] })
  const r = await s.land(['--status'])
  assert.equal(r.code, 1)
  assert.match(r.text, /pass {2}server/)
  assert.doesNotMatch(r.text, /fail/)
})

test('a queued run of a check, which has no start time yet, counts as its newest run', () => {
  const done = check('ci', 'SUCCESS', 1)
  const queued = { ...check('ci', null, 2, 'QUEUED'), startedAt: null }
  assert.deepEqual(checksOf(entries([done, queued])).map(c => c.state), ['wait'])
  assert.deepEqual(checksOf(entries([queued, done])).map(c => c.state), ['wait'])
})

test('--status waits while the ci check has not started, even when every fast check passed', async () => {
  const s = setup({ rules: [OPEN_PR, view('OPEN', [check('CodeQL', 'SUCCESS', 1), check('title', 'SUCCESS', 2)])] })
  const r = await s.land(['--status'])
  assert.equal(r.code, 0)
  assert.match(r.lines.at(-1), /^Waiting on the checks/)
})

test('--status --wait follows until merged and exits 0', async () => {
  const s = setup({
    rules: [
      OPEN_PR,
      { ...view('OPEN', [check('server', null, 1, 'IN_PROGRESS')]), once: true },
      view('MERGED', [check('server', 'SUCCESS', 1)]),
    ],
  })
  const r = await s.land(['--status', '--wait'])
  assert.equal(r.code, 0, r.text)
  assert.equal(r.lines.at(-1), 'Merged #7.')
  assert.ok(r.lines.some(l => l.startsWith('0 passed, 1 running')))
})

test('--status --wait stops at the first red check and exits 1', async () => {
  const s = setup({
    rules: [
      OPEN_PR,
      { ...view('OPEN', [check('site', null, 1, 'QUEUED')]), once: true },
      view('OPEN', [check('site', 'FAILURE', 154326802310)]),
      { args: 'api repos/{owner}/{repo}/actions/jobs/154326802310/logs', stdoutFile: join(fixtures, 'site-check.txt') },
    ],
  })
  const r = await s.land(['--status', '--wait'])
  assert.equal(r.code, 1)
  assert.ok(r.lines.includes('      - / at 320px: layout shift 0.0015 on load'))
})

const GITHUB_VIEW = `import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFileSync } from 'node:fs'
const [remote, state, base, noci] = process.argv.slice(2)
const shaped = noci?.endsWith('.json') ? JSON.parse(readFileSync(noci, 'utf8')) : null
const head = execFileSync('git', ['--git-dir', remote, 'rev-parse', 'refs/heads/feat/land'], { encoding: 'utf8' }).trim()
console.log(JSON.stringify({ id: 'PR_7', number: 7, url: 'https://github.com/o/r/pull/7', title: 't', state: existsSync(state) ? 'MERGED' : 'OPEN', ...(base ? { baseRefName: base } : {}), headRefName: 'feat/land', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: shaped ?? [{ __typename: 'CheckRun', name: noci ? 'CodeQL' : 'ci', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-12-18T10:00:00Z', detailsUrl: 'https://github.com/o/r/actions/runs/1/job/1' }] }))
`

const GITHUB_UPDATE = `#!/bin/sh
set -e
remote=$1
rival=$2
tmp=$(mktemp -d)
git clone -q "$remote" "$tmp/c"
cd "$tmp/c"
git -c user.email=g@example.com -c user.name=GitHub checkout -q feat/land
git -c user.email=g@example.com -c user.name=GitHub merge -q --no-edit origin/main
git push -q origin feat/land
if [ -n "$rival" ]; then
  git checkout -q main
  mkdir -p app/src/pages/work
  date +%s%N > app/src/pages/work/Rival.jsx
  git add -A
  git -c user.email=r@example.com -c user.name=Rival commit -q -m "feat(app): a rival change ($rival)"
  git push -q origin main
fi
rm -rf "$tmp"
`

function onGitHub(s, { rival = '' } = {}) {
  const view = join(s.dir, 'view.mjs')
  const update = join(s.dir, 'update.sh')
  const merged = join(s.dir, 'merged')
  writeFileSync(view, GITHUB_VIEW)
  writeFileSync(update, GITHUB_UPDATE)
  writeFileSync(s.rulesFile, JSON.stringify([
    OPEN_PR,
    { read: 'view', run: `node ${view} ${s.remote} ${merged}` },
    { args: 'api repos/{owner}/{repo}/rules/branches/main', stdout: '[]' },
    { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/update-branch', run: `sh ${update} ${s.remote} '${rival}'` },
    { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/merge', run: `touch ${merged}` },
  ]))
  s.git('push', '-q', 'origin', 'HEAD:refs/heads/feat/land')
}

function mainGains(s, file, subject) {
  const other = join(s.dir, `main-${Math.random().toString(36).slice(2)}`)
  execFileSync('git', ['clone', '-q', s.remote, other])
  mkdirSync(join(other, file, '..'), { recursive: true })
  writeFileSync(join(other, file), `${subject}\n`)
  const git = (...args) => execFileSync('git', ['-c', 'user.email=m@example.com', '-c', 'user.name=Main', ...args], { cwd: other, stdio: 'pipe' })
  git('add', '-A')
  git('commit', '-q', '-m', subject)
  git('push', '-q', 'origin', 'main')
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: other, encoding: 'utf8' }).trim()
}

const creates = s => s.ghCalls().filter(c => c[1] === 'repos/{owner}/{repo}/pulls')
const updates = s => s.ghCalls().filter(c => c[3]?.endsWith('/update-branch'))
const merges = s => s.ghCalls().filter(c => c[3]?.endsWith('/merge'))
const mergeCall = s => merges(s)[0]
const squashOf = head => ['api', '-X', 'PUT', 'repos/{owner}/{repo}/pulls/7/merge', '-f', `sha=${head}`, '-f', 'merge_method=squash', '--silent']

const HOME = { file: 'app/src/pages/home/Home.jsx', subject: 'fix(app): draw Work home from the workspace', content: "import { Work } from '../work/Work.jsx'\nimport { Rival } from '../work/Rival.jsx'\n" }

test('land reads imports in batches and keeps the first-parent paths of a merge', () => {
  const { git, work, env } = setup({ file: 'ours.ts' })
  const head = git('rev-parse', 'HEAD')
  const base = git('rev-parse', 'main')
  git('switch', '-q', 'main')
  for (let i = 0; i < 70; i++) writeFileSync(join(work, `page ${i}.ts`), `export const title = 'Café 🪶 ${i}'`)
  writeFileSync(join(work, 'z.ts'), "import './ours.ts'")
  git('add', '-A')
  git('commit', '-qm', 'add pages (#123)')
  const pages = git('rev-parse', 'HEAD')
  git('rm', '-q', 'z.ts')
  git('commit', '-qm', 'remove the importer')
  git('switch', '-qc', 'topic')
  writeFileSync(join(work, 'other.ts'), "import './ours'")
  git('add', 'other.ts')
  git('commit', '-qm', 'other importer')
  const other = git('rev-parse', 'HEAD')
  git('switch', '-q', 'main')
  git('merge', '-q', '--no-ff', '-m', 'merge topic (#124)', 'topic')
  const main = git('rev-parse', 'HEAD')
  const calls = []
  const read = (...args) => {
    calls.push(args[0])
    return git(...args)
  }
  const trace = join(work, 'trace')
  assert.deepEqual(newerOverlapping(read, { base, head, main, cwd: work, env: { ...env, GIT_TRACE: trace } }), [
    { sha: pages, subject: 'add pages (#123)', reason: 'z.ts imports ours.ts', pull: '123' },
    { sha: other, subject: 'other importer', reason: 'other.ts imports ours.ts', pull: null },
    { sha: main, subject: 'merge topic (#124)', reason: 'other.ts imports ours.ts', pull: '124' },
  ])
  assert.equal(calls.filter(c => c === 'show').length, 1)
  assert.equal(readFileSync(trace, 'utf8').match(/cat-file --batch/g)?.length, 2)
})

test('when main gains a commit that a changed file imports, land updates the branch once CI is green, says why, and merges only the updated head', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const first = s.git('rev-parse', 'HEAD')
  const rival = mainGains(s, 'app/src/pages/work/Work.jsx', 'perf(app): drop the workspace constant (#125)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  const updates = r.lines.filter(l => l.startsWith('update  '))
  assert.equal(updates.length, 1)
  assert.match(updates[0], new RegExp(`^update {2}CI is green on ${first.slice(0, 7)}, and main gained ${rival.slice(0, 7)} perf\\(app\\): drop the workspace constant \\(#125\\), which overlaps because app/src/pages/home/Home\\.jsx imports app/src/pages/work/Work\\.jsx; .*\\(1/${MAX_REFRESHES}\\)$`))
  const head = s.remoteHead('feat/land')
  assert.notEqual(head, first)
  assert.equal(execFileSync('git', ['--git-dir', s.remote, 'merge-base', '--is-ancestor', rival, head]).length, 0)
  assert.deepEqual(mergeCall(s), squashOf(head))
  assert.equal(r.lines.at(-1), 'Merged #7.')
})

test('a commit on main that shares only a hub with the PR, a lane, a story loader or a check of every file, never holds the PR back', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const first = s.git('rev-parse', 'HEAD')
  mainGains(s, '.railway/railway.ts', 'fix(deploy): name the volume (#300)')
  mainGains(s, 'docs/NOTES.md', 'docs(repo): a note (#301)')
  mainGains(s, 'app/src/pages/search/Search.jsx', 'fix(app): search spacing (#302)')
  mainGains(s, 'ci/dev/other.mjs', 'fix(ci): a tool the app never runs (#303)')
  mainGains(s, 'ci/comments.mjs', 'fix(ci): a check that reads every file (#304)')
  mainGains(s, 'app/src/design-system/tokens.css', 'fix(app): a token every story loads (#305)')
  mainGains(s, 'app/src/pages/work/Other.jsx', 'fix(app): a page beside an import (#306)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(!r.lines.some(l => l.startsWith('update  ')))
  assert.equal(updates(s).length, 0)
  assert.deepEqual(mergeCall(s), squashOf(first))
})

test('after its one update, land merges the green head even when main gains another overlapping commit', async () => {
  const s = setup(HOME)
  onGitHub(s, { rival: '#200' })
  const rival = mainGains(s, 'app/src/pages/work/Work.jsx', 'feat(app): a first rival change (#199)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.equal(r.lines.filter(l => l.startsWith('update  ')).length, 1, r.text)
  assert.equal(updates(s).length, 1)
  const head = s.remoteHead('feat/land')
  assert.equal(execFileSync('git', ['--git-dir', s.remote, 'merge-base', '--is-ancestor', rival, head]).length, 0)
  assert.ok(r.lines.some(l => /^merge {3}squashed [0-9a-f]{7}: green, after its one update onto main/.test(l)), r.text)
  assert.deepEqual(mergeCall(s), squashOf(head))
  assert.equal(r.lines.at(-1), 'Merged #7.')
})

test('when GitHub applies the accepted update a few reads later, land waits for it and never merges the head it updated from', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const pending = join(s.dir, 'pending')
  const count = join(s.dir, 'count')
  const view = join(s.dir, 'view.mjs')
  const update = join(s.dir, 'update.sh')
  const late = join(s.dir, 'late.sh')
  writeFileSync(late, `if [ -f ${pending} ]; then
  n=$(($(cat ${count} 2>/dev/null || echo 0) + 1))
  echo $n > ${count}
  if [ $n -ge 3 ]; then rm ${pending}; sh ${update} ${s.remote} '' >/dev/null; fi
fi
node ${view} ${s.remote} ${join(s.dir, 'merged')}
`)
  const rules = JSON.parse(readFileSync(s.rulesFile, 'utf8')).map(rule =>
    rule.read === 'view' ? { ...rule, run: `sh ${late}` }
      : rule.args?.endsWith('/update-branch') ? { ...rule, run: `touch ${pending}` }
        : rule)
  writeFileSync(s.rulesFile, JSON.stringify(rules))
  const first = s.git('rev-parse', 'HEAD')
  mainGains(s, 'app/src/pages/work/Work.jsx', 'perf(app): drop the workspace constant (#125)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.includes(`wait    GitHub is still updating the branch from ${first.slice(0, 7)}`), r.text)
  const head = s.remoteHead('feat/land')
  assert.notEqual(head, first)
  assert.equal(updates(s).length, 1)
  assert.deepEqual(mergeCall(s), squashOf(head))
})

test('land never updates the branch while checks are pending, and updates once the run is green', async () => {
  const s = setup(HOME)
  rollupsThenGreen(s, [running, running, ciQueued])
  const first = s.git('rev-parse', 'HEAD')
  mainGains(s, 'app/src/pages/work/Work.jsx', 'perf(app): drop the workspace constant (#125)')
  const r = await s.land([], { LEGAN_LAND_CHECK_START_MS: '0' }, { follow: true })
  assert.equal(r.code, 0, r.text)
  const waited = r.lines.map((l, i) => /^wait {4}CI is running on /.test(l) ? i : -1).filter(i => i >= 0)
  const updated = r.lines.findIndex(l => l.startsWith('update  '))
  assert.ok(waited.length && updated > waited.at(-1), r.text)
  assert.match(r.lines[updated], new RegExp(`^update {2}CI is green on ${first.slice(0, 7)}, and main gained `))
  assert.equal(updates(s).length, 1)
  assert.deepEqual(mergeCall(s), squashOf(s.remoteHead('feat/land')))
})

function fetchBlocked(s, { freedAfterFirstView }) {
  onGitHub(s)
  const lock = join(s.work, '.git/refs/remotes/origin/main.lock')
  const [list, view, ...rest] = JSON.parse(readFileSync(s.rulesFile, 'utf8'))
  writeFileSync(s.rulesFile, JSON.stringify([list, { ...view, once: true }, { ...view, run: `${freedAfterFirstView ? `rm -f ${lock}; ` : ''}${view.run}` }, ...rest]))
  mainGains(s, 'docs/NOTES.md', 'docs(repo): a note (#301)')
  writeFileSync(lock, '')
}

test('a fetch that fails because another checkout is fetching is tried again, and the PR still merges', async () => {
  const s = setup()
  fetchBlocked(s, { freedAfterFirstView: true })
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  const waits = r.lines.filter(l => l.startsWith('wait    git fetch failed'))
  assert.equal(waits.length, 1)
  assert.match(waits[0], /another checkout fetching at the same moment \(.*main.*\); trying again \(1\/5\)$/)
  assert.deepEqual(mergeCall(s), squashOf(s.git('rev-parse', 'HEAD')))
  assert.equal(r.lines.at(-1), 'Merged #7.')
})

test('a fetch that fails five times in a row stops land without merging and says how to follow again', async () => {
  const s = setup()
  fetchBlocked(s, { freedAfterFirstView: false })
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 2, r.text)
  assert.equal(r.lines.filter(l => l.startsWith('wait    git fetch failed')).length, 4)
  assert.match(r.lines.at(-1), /^git fetch failed 5 times in a row: .*\. Run node ci\/dev\.mjs land --follow --pr 7 again\.$/)
  assert.equal(mergeCall(s), undefined)
})

test('land turns GitHub auto-merge off, so GitHub never merges a head that missed a same-area commit', async () => {
  const s = setup({ rules: [{ read: 'list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't', autoMergeRequest: { mergeMethod: 'SQUASH' } }]) }, { args: 'pr merge 7 --disable-auto', stdout: '' }] })
  const r = await s.land([])
  assert.equal(r.code, 0, r.text)
  assert.deepEqual(s.ghCalls().at(-1), ['pr', 'merge', '7', '--disable-auto'])
  assert.match(r.text, /turned GitHub auto-merge off: land merges only/)
})

const RULES = queue => ({ args: 'api repos/{owner}/{repo}/rules/branches/main', stdout: JSON.stringify(queue ? [{ type: 'pull_request' }, { type: 'merge_queue' }] : [{ type: 'pull_request' }]) })
const queueView = (state, entry, removed = null) => ({
  args: 'api graphql -F number=7',
  once: true,
  stdout: JSON.stringify({ data: { repository: { pullRequest: { state, mergeQueueEntry: entry, timelineItems: { nodes: removed ? [removed] : [] } } } } }),
})
const ENTRY = state => ({ state, position: 1, enqueuedAt: '2026-12-19T10:00:00Z' })

function onQueue(s, rules, { base = '' } = {}) {
  const view = join(s.dir, 'view.mjs')
  writeFileSync(view, GITHUB_VIEW)
  writeFileSync(s.rulesFile, JSON.stringify([
    OPEN_PR,
    { read: 'view', run: `node ${view} ${s.remote} ${join(s.dir, 'never')} ${base}` },
    ...rules,
  ]))
  s.git('push', '-q', 'origin', 'HEAD:refs/heads/feat/land')
}

const enqueued = (s, head) => ({ args: `api graphql -f id=PR_7 -f head=${head}`, stdout: JSON.stringify({ data: { enqueuePullRequest: { mergeQueueEntry: { state: 'QUEUED', position: 2, enqueuedAt: new Date().toISOString() } } } }) })

test('with a merge queue on main, land hands the green PR to the queue, never updates the branch, and follows it to the merge', async () => {
  const s = setup({ file: 'app/src/pages/home/Home.jsx', subject: 'fix(app): draw Work home from the workspace' })
  const head = s.git('rev-parse', 'HEAD')
  onQueue(s, [
    RULES(true),
    queueView('OPEN', null),
    enqueued(s, head),
    queueView('OPEN', ENTRY('QUEUED')),
    queueView('OPEN', ENTRY('AWAITING_CHECKS')),
    queueView('OPEN', ENTRY('AWAITING_CHECKS')),
    queueView('MERGED', null),
  ])
  mainGains(s, 'app/src/pages/work/Work.jsx', 'perf(app): drop the workspace constant (#125)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(!s.ghCalls().some(c => c.includes('PUT')))
  assert.ok(!r.lines.some(l => l.startsWith('update  ')))
  const enqueue = s.ghCalls().find(c => c.includes('id=PR_7'))
  assert.deepEqual(enqueue.slice(0, 6), ['api', 'graphql', '-f', 'id=PR_7', '-f', `head=${head}`])
  assert.match(enqueue[7], /^query=mutation.*enqueuePullRequest\(input: \{ pullRequestId: \$id, expectedHeadOid: \$head \}\)/)
  assert.match(r.text, new RegExp(`queue {3}handed ${head.slice(0, 7)} to the merge queue of main at position 2`))
  assert.equal(r.lines.filter(l => l === 'queue   ci is running on its merge group').length, 1)
  assert.match(r.lines.at(-1), /^Merged #7 through the merge queue, \d+s after it was queued\.$/)
})

test('when the queue takes the PR out, land prints the failing lines of its merge group run and exits 1', async () => {
  const s = setup()
  const head = s.git('rev-parse', 'HEAD')
  onQueue(s, [
    RULES(true),
    queueView('OPEN', null),
    enqueued(s, head),
    queueView('OPEN', ENTRY('AWAITING_CHECKS')),
    queueView('OPEN', null, { createdAt: new Date(Date.now() + 60000).toISOString(), reason: 'FAILED_CHECKS' }),
    { args: 'api repos/{owner}/{repo}/actions/runs?event=merge_group', once: true, stdout: 'null\n' },
    { args: 'api repos/{owner}/{repo}/actions/runs?event=merge_group', stdout: '{"id":42,"url":"https://github.com/o/r/actions/runs/42"}\n' },
    { args: 'api repos/{owner}/{repo}/actions/runs/42/jobs', stdout: JSON.stringify([{ name: 'server', url: 'https://github.com/o/r/actions/runs/42/job/153846212224' }]) },
    { args: 'api repos/{owner}/{repo}/actions/jobs/153846212224/logs', stdoutFile: join(fixtures, 'server-test.txt') },
  ])
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 1, r.text)
  const runs = s.ghCalls().find(c => c[1]?.startsWith('repos/{owner}/{repo}/actions/runs?event=merge_group'))
  assert.match(runs[3], /startswith\("gh-readonly-queue\/main\/pr-7-"\)/)
  assert.ok(r.lines.includes('group   https://github.com/o/r/actions/runs/42'))
  assert.ok(r.lines.includes('--- server'))
  assert.ok(r.lines.includes('      test at src/modules/channels/export.test.ts:94:1'))
  assert.equal(r.lines.at(-1), 'Removed #7 from the merge queue: failed checks. It fails on top of main and the PRs queued ahead of it. Fix it on a fresh origin/main, commit, and run node ci/dev.mjs land again.')
})

test('land --follow only follows: it runs no check, pushes nothing, and resumes a PR already in the queue', async () => {
  const s = setup()
  onQueue(s, [RULES(true), queueView('OPEN', ENTRY('QUEUED')), queueView('OPEN', ENTRY('QUEUED')), queueView('MERGED', null)])
  writeFileSync(join(s.work, 'thing.txt'), 'later\n')
  s.git('commit', '-q', '-am', 'not pushed')
  const r = await s.land(['--follow'], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.deepEqual(s.changedRuns(), [])
  assert.notEqual(s.remoteHead('feat/land'), s.git('rev-parse', 'HEAD'))
  assert.ok(!s.ghCalls().some(c => c.includes('id=PR_7')))
  assert.match(r.text, /#7 is already in the merge queue of main/)
  assert.match(r.lines.at(-1), /^Merged #7 through the merge queue/)
})

test('a PR stacked on another branch is never merged: land names its base and how to point it at main', async () => {
  const s = setup()
  onQueue(s, [
    { args: 'api repos/{owner}/{repo}/rules/branches/feat%2Fbase', stdout: '[]' },
    { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/merge', stdout: '' },
  ], { base: 'feat/base' })
  const r = await s.land(['--follow'], {}, { follow: true })
  assert.equal(r.code, 1, r.text)
  assert.ok(!s.ghCalls().some(c => c.includes('PUT') || c[1] === 'graphql'))
  assert.equal(r.lines.at(-1), '#7 is stacked on feat/base, not main, so land does not merge it: that would squash it into feat/base. Land feat/base first, then point #7 at main with gh api -X PATCH "repos/{owner}/{repo}/pulls/7" -f base=main and land again.')
})

test('a queue switched on while land follows is used for the merge instead of a direct merge', async () => {
  const s = setup()
  const head = s.git('rev-parse', 'HEAD')
  onQueue(s, [
    { ...RULES(false), once: true },
    RULES(true),
    queueView('OPEN', null),
    enqueued(s, head),
    queueView('MERGED', null),
  ])
  const r = await s.land(['--follow'], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.equal(merges(s).length, 0)
  assert.match(r.lines.at(-1), /^Merged #7 through the merge queue/)
})

const later = reason => ({ createdAt: '2026-12-19T10:05:00Z', reason })

test('a PR the queue removes with the reason merged is merged, even while GitHub still reads it open', async () => {
  const s = setup()
  const head = s.git('rev-parse', 'HEAD')
  onQueue(s, [
    RULES(true),
    queueView('OPEN', null),
    enqueued(s, head),
    queueView('OPEN', ENTRY('MERGEABLE')),
    queueView('OPEN', null, later('merged')),
    queueView('OPEN', null, later('merged')),
    queueView('MERGED', null, later('merged')),
  ])
  const r = await s.land(['--follow'], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.match(r.lines.at(-1), /^Merged #7 through the merge queue, \d+s after it was queued\.$/)
  assert.ok(!s.ghCalls().some(c => c[1]?.includes('event=merge_group')))
  assert.doesNotMatch(r.text, /Removed/)
})

test('a merged removal that GitHub never shows as merged ends with a line to check it, not as a failure of the change', async () => {
  const s = setup()
  onQueue(s, [RULES(true), queueView('OPEN', ENTRY('MERGEABLE')), { ...queueView('OPEN', null, later('MERGED')), once: false }])
  const r = await s.land(['--follow'], {}, { follow: true })
  assert.equal(r.code, 1)
  assert.equal(r.lines.at(-1), 'GitHub says #7 left the merge queue by merging, but the PR still reads open. Check it: gh pr view 7')
})

const RED_VIEW = `import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
const [remote, merged, red] = process.argv.slice(2)
const head = execFileSync('git', ['--git-dir', remote, 'rev-parse', 'refs/heads/feat/land'], { encoding: 'utf8' }).trim()
const ci = existsSync(red) ? 'FAILURE' : 'SUCCESS'
console.log(JSON.stringify({ id: 'PR_7', number: 7, url: 'https://github.com/o/r/pull/7', title: 't', state: existsSync(merged) ? 'MERGED' : 'OPEN', baseRefName: 'main', headRefName: 'feat/land', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: [{ __typename: 'CheckRun', name: 'ci', status: 'COMPLETED', conclusion: ci, startedAt: '2026-12-18T10:00:00Z', detailsUrl: 'https://github.com/o/r/actions/runs/1/job/5' }] }))
`
const NOT_YOURS_LOG = [
  '2026-12-19T05:00:00.0000000Z Failing tests, checked against the newest finished ci run on main (a8bbe4f, failure): https://github.com/o/r/actions/runs/2',
  '2026-12-19T05:00:00.0000000Z   also on main  stories: pages--initiative-description-fits',
  "2026-12-19T05:00:00.0000000Z ##[error]Not this change's failure: every failing test also fails on main at a8bbe4f. If main turns green again on a8bbe4f, this run's failed jobs rerun by themselves.",
].join('\n')
const mainRun = (conclusion, sha) => JSON.stringify({ workflow_runs: [{ id: 9, conclusion, head_sha: sha.padEnd(40, '0') }] })

function redOnMain(s, mainRuns) {
  const view = join(s.dir, 'view.mjs')
  const update = join(s.dir, 'update.sh')
  const merged = join(s.dir, 'merged')
  const red = join(s.dir, 'red')
  writeFileSync(view, RED_VIEW)
  writeFileSync(update, GITHUB_UPDATE)
  writeFileSync(red, '')
  writeFileSync(s.rulesFile, JSON.stringify([
    OPEN_PR,
    { read: 'view', run: `node ${view} ${s.remote} ${merged} ${red}` },
    { args: 'api repos/{owner}/{repo}/rules/branches/main', stdout: '[]' },
    { args: 'api repos/{owner}/{repo}/actions/jobs/5/logs', stdout: NOT_YOURS_LOG },
    ...mainRuns.map(stdout => ({ args: 'api repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=main', once: true, stdout })),
    { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/update-branch', run: `rm ${red} && sh ${update} ${s.remote} ''` },
    { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/merge', run: `touch ${merged}` },
  ]))
  s.git('push', '-q', 'origin', 'HEAD:refs/heads/feat/land')
}

test('a PR red only on failures main also has waits for main, refreshes the branch once main is green, and merges', async () => {
  const s = setup({ file: 'app/src/pages/home/Home.jsx', subject: 'fix(app): draw Work home from the workspace' })
  redOnMain(s, [mainRun('failure', 'a8bbe4f'), mainRun('failure', 'a8bbe4f'), mainRun('success', 'b1c2d3e')])
  mainGains(s, 'docs/FIX.md', 'fix(app): the fix on main (#700)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.includes("main    not this change's failure: every failing test also fails on main at a8bbe4f. Waiting for main to turn green (1/2, up to 60 min)"), r.text)
  assert.ok(r.lines.includes("update  main is green at b1c2d3e; updating the branch so a fresh ci run tests it with main's fix"), r.text)
  assert.equal(updates(s).length, 1)
  assert.deepEqual(mergeCall(s), squashOf(s.remoteHead('feat/land')))
})

test('land stops red and says so when main stays red past the wait', async () => {
  const s = setup({ file: 'app/src/pages/home/Home.jsx', subject: 'fix(app): draw Work home from the workspace' })
  redOnMain(s, [mainRun('failure', 'a8bbe4f'), mainRun('failure', 'a8bbe4f'), mainRun('failure', 'a8bbe4f')])
  const r = await s.land([], { LEGAN_LAND_MAIN_WAIT_MS: '1' }, { follow: true })
  assert.equal(r.code, 1)
  assert.equal(r.lines.at(-1), 'main stayed red for 0 min. The failure is not this change\'s: run node ci/dev.mjs land again once main is green.')
  assert.equal(updates(s).length, 0)
  assert.ok(r.lines.includes('--- compared with main'))
})

const files = texts => path => texts[path] ?? ''
const none = { readOurs: files({}), readTheirs: files({}) }

test('two changes to one file overlap, and changes to different files with no import between them do not', () => {
  assert.equal(overlap(['app/src/pages/docs/Doc.jsx', 'docs/NOTES.md'], ['docs/NOTES.md'], none), 'both change docs/NOTES.md')
  assert.equal(overlap(['docs/NOTES.md'], ['app/src/pages/docs/Doc.jsx', 'server/src/main.ts', 'ci/dev/land.mjs'], none), null)
})

test('a file one side changes that directly imports a file the other changes overlaps, in either direction', () => {
  const ours = files({ 'app/src/pages/docs/Doc.tsx': "import { address } from '../../lib/address.ts'\n" })
  assert.equal(overlap(['app/src/pages/docs/Doc.tsx'], ['app/src/lib/address.ts'], { readOurs: ours, readTheirs: files({}) }), 'app/src/pages/docs/Doc.tsx imports app/src/lib/address.ts')
  const theirs = files({ 'server/src/modules/a/route.ts': "export { x } from '../b/x'\nconst y = await import('./y.js')\n" })
  assert.equal(overlap(['server/src/modules/b/x.ts'], ['server/src/modules/a/route.ts'], { readOurs: files({}), readTheirs: theirs }), 'server/src/modules/a/route.ts imports server/src/modules/b/x.ts')
  const css = files({ 'app/src/index.css': "@import './design-system/tokens.css';\n" })
  assert.equal(overlap(['app/src/design-system/tokens.css'], ['app/src/index.css'], { readOurs: files({}), readTheirs: css }), 'app/src/index.css imports app/src/design-system/tokens.css')
})

test('only one hop counts: a shared hub, a chain of imports, or a non-code file never overlaps', () => {
  const texts = files({
    'app/src/pages/docs/Doc.jsx': "import { Menu } from '../../design-system/Menu.jsx'\n",
    'app/src/pages/search/Search.jsx': "import { Menu } from '../../design-system/Menu.jsx'\n",
    'app/src/pages/assist/Pane.jsx': "import { Doc } from '../docs/Doc.jsx'\n",
    'ci/comments.mjs': "import { walk } from './walk.mjs'\n",
    'docs/NOTES.md': "see import x from '../app/src/pages/docs/Doc.jsx'\n",
  })
  const both = { readOurs: texts, readTheirs: texts }
  assert.equal(overlap(['app/src/pages/docs/Doc.jsx'], ['app/src/pages/search/Search.jsx'], both), null)
  assert.equal(overlap(['app/src/pages/assist/Pane.jsx'], ['app/src/design-system/Menu.jsx'], both), null)
  assert.equal(overlap(['app/src/pages/search/Search.jsx'], ['ci/comments.mjs'], both), null)
  assert.equal(overlap(['app/src/pages/search/Search.jsx'], ['app/src/design-system/tokens.css', 'app/.storybook/preview.jsx', 'server/src/main.ts'], both), null)
  assert.equal(overlap(['app/src/pages/docs/Doc.jsx'], ['docs/NOTES.md'], both), null)
})

test('specifiers reads relative imports only, and targets tries the extensions and index files a bare path may mean', () => {
  assert.deepEqual(specifiers("import a from 'react'\nimport b from './b.ts?raw'\nimport './c.css'\nconst d = require('../d')\n"), ['./b.ts', './c.css', '../d'])
  assert.ok(targets('app/src/x.ts', '../lib/y').includes('app/lib/y.ts'))
  assert.ok(targets('app/src/x.ts', './lib').includes('app/src/lib/index.ts'))
  assert.ok(targets('ci/a.mjs', './b.js').includes('ci/b.ts'))
})

function ciStartsLate(s, { views }) {
  onGitHub(s)
  const [list, view, ...rest] = JSON.parse(readFileSync(s.rulesFile, 'utf8'))
  const late = { ...view, run: `${view.run} '' noci` }
  const first = views === Infinity ? [] : Array.from({ length: views }, () => ({ ...late, once: true }))
  writeFileSync(s.rulesFile, JSON.stringify([list, ...first, views === Infinity ? late : view, ...rest]))
}

test('land waits while the ci run has not started on the head, and merges only once ci passed', async () => {
  const s = setup(HOME)
  ciStartsLate(s, { views: 2 })
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.some(l => /^wait {4}the ci run on [0-9a-f]{7} has not started yet$/.test(l)), r.text)
  assert.equal(merges(s).length, 1)
  assert.equal(r.lines.at(-1), 'Merged #7.')
})

test('land stops without merging when no ci run starts on the head in time', async () => {
  const s = setup(HOME)
  ciStartsLate(s, { views: Infinity })
  const r = await s.land([], { LEGAN_LAND_CHECK_START_MS: '0' }, { follow: true })
  assert.equal(r.code, 1)
  assert.match(r.lines.at(-1), /^No ci run started on [0-9a-f]{7} within 0 min, and ci is the check that decides the merge\./)
  assert.equal(mergeCall(s), undefined)
})

const RUN_START = '2026-12-19T15:42:42Z'
const job = (name, status, conclusion, workflowName = 'ci', startedAt = RUN_START) => ({ __typename: 'CheckRun', name, workflowName, status, conclusion, startedAt, completedAt: status === 'COMPLETED' ? startedAt : null, detailsUrl: 'https://github.com/o/r/actions/runs/2/job/2' })
const FAST = [
  job('Analyze (actions)', 'COMPLETED', 'SUCCESS', 'CodeQL'),
  job('Analyze (javascript-typescript)', 'COMPLETED', 'SUCCESS', 'CodeQL'),
  job('CodeQL', 'COMPLETED', 'SUCCESS', ''),
]
const RUN_JOBS = ['changes', 'comments', 'title', 'pr-body', 'static', 'storybook', 'cli-unit', 'server', 'runner', 'image', 'journeys (documents)', 'journeys (inbox)']
const RUN_BUSY = ['ui', 'site', 'journeys (acceptance)', 'stories (1/6)', 'a11y (1/5)', 'parity (1/3)']
const running = [...FAST, ...RUN_JOBS.map(n => job(n, 'COMPLETED', 'SUCCESS')), ...RUN_BUSY.map(n => job(n, 'IN_PROGRESS', null)), job('install (${{ matrix.os }})', 'COMPLETED', 'SKIPPED')]
const allPassed = [...FAST, ...[...RUN_JOBS, ...RUN_BUSY].map(n => job(n, 'COMPLETED', 'SUCCESS')), job('install (${{ matrix.os }})', 'COMPLETED', 'SKIPPED')]
const ciQueued = [...allPassed, { ...job('ci', 'QUEUED', null), startedAt: null }]
const finished = [...allPassed, job('ci', 'COMPLETED', 'SUCCESS', 'ci', '2026-12-19T15:47:10Z')]
const rerunning = [
  ...FAST,
  ...RUN_JOBS.map(n => job(n, 'COMPLETED', 'SUCCESS')),
  ...RUN_BUSY.filter(n => n !== 'stories (1/6)').map(n => job(n, 'COMPLETED', 'SUCCESS')),
  job('stories (1/6)', 'COMPLETED', 'FAILURE'),
  job('ci', 'COMPLETED', 'FAILURE', 'ci', '2026-12-19T15:47:10Z'),
  job('stories (1/6)', 'IN_PROGRESS', null, 'ci', '2026-12-19T15:49:00Z'),
]

function rollupsThenGreen(s, shapes) {
  onGitHub(s)
  const [list, view, ...rest] = JSON.parse(readFileSync(s.rulesFile, 'utf8'))
  const files = shapes.map((shape, i) => {
    const file = join(s.dir, `rollup-${i}.json`)
    writeFileSync(file, JSON.stringify(shape))
    return { ...view, once: true, run: `${view.run} '' ${file}` }
  })
  const done = join(s.dir, 'rollup-done.json')
  writeFileSync(done, JSON.stringify(finished))
  writeFileSync(s.rulesFile, JSON.stringify([list, ...files, { ...view, run: `${view.run} '' ${done}` }, ...rest]))
}

test('while ci workflow jobs run and the ci job has no check yet, land says CI is running, keeps no start limit, and does not merge', async () => {
  const s = setup(HOME)
  rollupsThenGreen(s, [running, running, running])
  const r = await s.land([], { LEGAN_LAND_CHECK_START_MS: '0' }, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.some(l => /^wait {4}CI is running on [0-9a-f]{7}$/.test(l)), r.text)
  assert.ok(!r.lines.some(l => /has not started/.test(l)), r.text)
  assert.equal(merges(s).length, 1)
  assert.equal(r.lines.at(-1), 'Merged #7.')
})

test('when every other job passed and the ci job is queued with no start time, land still waits', async () => {
  const s = setup(HOME)
  rollupsThenGreen(s, [ciQueued, ciQueued])
  const r = await s.land([], { LEGAN_LAND_CHECK_START_MS: '0' }, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.some(l => /^wait {4}CI is running on [0-9a-f]{7}$/.test(l)), r.text)
  assert.equal(merges(s).length, 1)
})

test('after a rerun of failed jobs, the earlier attempt\'s failed ci check reads as waiting, not red', async () => {
  const picked = checksOf(entries(rerunning))
  assert.equal(picked.find(c => c.name === 'ci').state, 'wait')
  assert.equal(picked.find(c => c.name === 'stories (1/6)').state, 'wait')
  assert.deepEqual(picked.filter(c => c.state === 'fail'), [])
  const s = setup(HOME)
  rollupsThenGreen(s, [rerunning, rerunning])
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(!r.lines.some(l => l.startsWith('Red')), r.text)
  assert.equal(r.lines.at(-1), 'Merged #7.')
})

const ciAfter = (seconds, { from, to }) => [
  ...FAST,
  ...Array.from({ length: 44 }, (_, i) => seconds * 1000 >= (i + 1) * 13000 ? job(`lane ${i}`, 'COMPLETED', 'SUCCESS') : job(`lane ${i}`, 'IN_PROGRESS', null)),
  ...(seconds < from ? [] : [job('ci', ...(seconds < to ? ['IN_PROGRESS', null] : ['COMPLETED', 'SUCCESS']), 'ci', '2026-12-19T15:52:22Z')]),
]

function tenMinutesOfCi(s, verdict = { from: 580, to: 600 }) {
  const rollup = join(s.dir, 'rollup-now.json')
  const [list, view, ...rest] = JSON.parse(readFileSync(s.rulesFile, 'utf8'))
  writeFileSync(s.rulesFile, JSON.stringify([list, { ...view, run: `${view.run} '' ${rollup}` }, ...rest]))
  const at = { now: Date.now(), began: Date.now(), head: s.remoteHead('feat/land') }
  const show = () => {
    const head = s.remoteHead('feat/land')
    if (head !== at.head) Object.assign(at, { head, began: at.now })
    const shape = ciAfter((at.now - at.began) / 1000, verdict)
    writeFileSync(rollup, JSON.stringify(shape))
    if (existsSync(`${s.rulesFile}.seen`)) writeFileSync(`${s.rulesFile}.seen`, JSON.stringify({ head, rollup: shape }))
  }
  show()
  return { at, pace: { clock: () => at.now, pause: async ms => { at.now += ms; show() } } }
}

const spent = s => {
  const free = `${s.env.FAKE_GH_LOG}.free`
  const sent = s.ghCalls().length
  return { sent, counted: sent - (existsSync(free) ? readFileSync(free, 'utf8').trim().split('\n').length : 0) }
}

test('a landing whose ci takes ten minutes stays within 40 requests to GitHub, merges within a minute of the verdict, and one more ten-minute run after an update stays within 70', async () => {
  for (const { newer, most } of [{ newer: false, most: 40 }, { newer: true, most: 70 }]) {
    const s = setup(HOME)
    onGitHub(s)
    if (newer) mainGains(s, 'app/src/pages/work/Work.jsx', 'perf(app): drop the workspace constant (#125)')
    const { at, pace } = tenMinutesOfCi(s)
    const r = await s.land(['--follow'], { LEGAN_LAND_POLL_MS: '' }, { follow: true, pace })
    assert.equal(r.code, 0, r.text)
    assert.equal(updates(s).length, newer ? 1 : 0)
    const { sent, counted } = spent(s)
    assert.ok(sent <= most, `${sent} requests, ${counted} counted`)
    assert.ok(at.now - at.began <= 660000, `${at.now - at.began} ms`)
  }
})

test('when land looks while the ci job itself runs, it still merges within a minute of that job\'s end', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const { at, pace } = tenMinutesOfCi(s, { from: 600, to: 630 })
  const r = await s.land(['--follow'], { LEGAN_LAND_POLL_MS: '' }, { follow: true, pace })
  assert.equal(r.code, 0, r.text)
  assert.ok(at.now - at.began >= 630000, `${at.now - at.began} ms`)
  assert.ok(at.now - at.began <= 690000, `${at.now - at.began} ms`)
})

const LIMITED = (args, seconds, extra = {}) => ({
  args,
  once: true,
  status: 1,
  stdout: `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: RESET_IN_${seconds}\r\nX-Ratelimit-Resource: core\r\n\r\n{"message":"API rate limit exceeded"}`,
  stderr: 'gh: API rate limit exceeded. (HTTP 403)\n',
  ...extra,
})
const limitFirst = (s, rule) => writeFileSync(s.rulesFile, JSON.stringify([rule, ...JSON.parse(readFileSync(s.rulesFile, 'utf8'))]))

test('when reading the rules of main meets GitHub\'s API limit, land says until when, waits for the reset, and merges', async () => {
  const s = setup(HOME)
  onGitHub(s)
  limitFirst(s, LIMITED('api repos/{owner}/{repo}/rules/branches/main', 2))
  const began = Date.now()
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.equal(r.lines.filter(line => /^GitHub's API limit is reached\. Waiting until \d\d:\d\d:\d\dZ\.$/.test(line)).length, 1, r.text)
  assert.ok(Date.now() - began >= 1000)
  assert.ok(!r.text.includes('Could not read the rules'))
  assert.ok(mergeCall(s))
})

test('a limit that resets past the 65 minute cap stops land with a clear line and a non-zero code, without merging', async () => {
  const s = setup(HOME)
  onGitHub(s)
  limitFirst(s, LIMITED('api repos/{owner}/{repo}/rules/branches/main', 70 * 60))
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 2, r.text)
  assert.match(r.text, /GitHub's API limit is reached until \d\d:\d\d:\d\dZ, past the 65 min this command waits for it\. Stopped\. Run the command again once the limit resets\./)
  assert.equal(mergeCall(s), undefined)
})

const LIMITED_HEAD = seconds => `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: RESET_IN_${seconds}\r\n\r\n{"message":"API rate limit exceeded"}`

const STRANGER = `#!/bin/sh
set -e
tmp=$(mktemp -d)
git clone -q "$1" "$tmp/c" >/dev/null 2>&1
cd "$tmp/c"
git checkout -q feat/land
date +%s%N > stranger.txt
git add -A
git -c user.email=s@example.com -c user.name=Stranger commit -q -m "a commit land never saw"
git push -q origin feat/land >/dev/null 2>&1
rm -rf "$tmp"
`

test('when the last rules read before the squash meets the limit, land reads the PR and main again, and updates for what main gained during the wait', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const first = s.git('rev-parse', 'HEAD')
  const gain = join(s.dir, 'gain.sh')
  writeFileSync(gain, `#!/bin/sh
set -e
tmp=$(mktemp -d)
git clone -q "${s.remote}" "$tmp/c" >/dev/null 2>&1
cd "$tmp/c"
mkdir -p app/src/pages/work
echo changed > app/src/pages/work/Work.jsx
git add -A
git -c user.email=m@example.com -c user.name=Main commit -q -m "perf(app): main moved during the wait (#126)"
git push -q origin main >/dev/null 2>&1
rm -rf "$tmp"
`)
  limitFirst(s, LIMITED('api repos/{owner}/{repo}/rules/branches/main', 2, { run: `sh ${gain}` }))
  limitFirst(s, { args: 'api repos/{owner}/{repo}/rules/branches/main', once: true, stdout: '[]' })
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.some(l => /^update {2}CI is green on [0-9a-f]{7}, and main gained [0-9a-f]{7} perf\(app\): main moved during the wait/.test(l)), r.text)
  const head = s.remoteHead('feat/land')
  assert.notEqual(head, first)
  assert.deepEqual(mergeCall(s), squashOf(head))
})

test('the rules read fails closed on an empty or unexpected answer, and reads a list that comes after a header block', async () => {
  for (const stdout of ['', 'HTTP/2.0 200 OK\r\n\r\n', '{"message":"odd"}', '[1,2]']) {
    const s = setup(HOME)
    onGitHub(s)
    limitFirst(s, { args: 'api repos/{owner}/{repo}/rules/branches/main', stdout })
    const r = await s.land([], {}, { follow: true })
    assert.equal(r.code, 2, `${JSON.stringify(stdout)}: ${r.text}`)
    assert.match(r.lines.at(-1), /^Could not read the rules of main: GitHub's answer was not a list of rules/)
    assert.equal(mergeCall(s), undefined)
  }
  const s = setup()
  const head = s.git('rev-parse', 'HEAD')
  onQueue(s, [
    { args: 'api repos/{owner}/{repo}/rules/branches/main', stdout: `HTTP/2.0 200 OK\r\nEtag: W/"r"\r\n\r\n${JSON.stringify([{ type: 'pull_request' }, { type: 'merge_queue' }])}` },
    queueView('OPEN', null),
    enqueued(s, head),
    queueView('MERGED', null),
  ])
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.match(r.lines.at(-1), /^Merged #7 through the merge queue/)
})

test('when GitHub answers the creation with an error, land takes the pull request that opened all the same, and says so when none did', async () => {
  const s = setup({ rules: [{ ...NO_PR, once: true }, ODD, OPEN_PR] })
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 0, r.text)
  assert.equal(creates(s).length, 1)
  assert.match(r.text, /opened #7 through the REST API, found open after an error/)
  const none = setup({ rules: [NO_PR, ODD] })
  const n = await none.land(['--body-file', none.body])
  assert.equal(n.code, 1, n.text)
  assert.equal(n.lines.at(-1), 'GitHub did not open the pull request: gh: Server Error (HTTP 502)')
})

test('--status on a green PR stops on the limit cap instead of reading the queue as empty', async () => {
  const s = setup({ rules: [OPEN_PR, view('OPEN', [check('ci', 'SUCCESS', 1)]), RULES(true), { args: 'api graphql -F number=7', status: 1, stdout: LIMITED_HEAD(70 * 60), stderr: 'gh: API rate limit exceeded (HTTP 403)\n' }] })
  const r = await s.land(['--status'])
  assert.equal(r.code, 2, r.text)
  assert.match(r.text, /GitHub's API limit is reached until \d\d:\d\d:\d\dZ, past the 65 min this command waits for it/)
  assert.doesNotMatch(r.text, /Every check passed/)
})

const AGAIN = /Run the same command again after \d\d:\d\d UTC\.$/
const limitedRule = (args, extra = {}) => ({ args, once: true, status: 1, stdout: LIMITED_HEAD(2), stderr: 'gh: API rate limit exceeded (HTTP 403)\n', ...extra })

test('a write other than squash or update that meets the limit is not sent again: land stops at once and says what was and was not done', async () => {
  const create = setup({ rules: [NO_PR, limitedRule(CREATE), OPENED] })
  const c = await create.land(['--body-file', create.body])
  assert.equal(c.code, 2, c.text)
  assert.match(c.lines.at(-1), /^Pushed [0-9a-f]{7} to feat\/land\. Opening its pull request met GitHub's API limit, so whether it opened is unknown; nothing else was done\. Run the same command again after \d\d:\d\d UTC\. A second run finds an open pull request for feat\/land and does not open another\.$/)
  assert.equal(creates(create).length, 1)
  assert.equal(create.remoteHead('feat/land'), create.git('rev-parse', 'HEAD'))
  const open = OPEN_PR
  const edit = setup({ rules: [open, limitedRule('api -X PATCH repos/{owner}/{repo}/pulls/7'), { args: 'api -X PATCH', stdout: '' }] })
  const e = await edit.land(['--body-file', edit.body])
  assert.equal(e.code, 2, e.text)
  assert.match(e.lines.at(-1), /^Pushed [0-9a-f]{7} to #7\. The edit of its body met GitHub's API limit, so whether it applied is unknown\. land stopped there\. /)
  assert.match(e.lines.at(-1), AGAIN)
  assert.equal(edit.ghCalls().filter(c => c.includes('PATCH')).length, 1)
})

const ALREADY = 'GraphQL: API rate limit already exceeded for user ID 1.\n'
const AUTO_ON = { read: 'list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't', autoMergeRequest: { mergeMethod: 'SQUASH' } }]) }

test('land pushes before it turns auto-merge off, as main does: a refused push leaves the PR alone, and a limit past the cap on turning it off says auto-merge may still be on', async () => {
  const refused = setup({ rules: [AUTO_ON, { args: 'pr merge 7 --disable-auto', stdout: '' }] })
  refused.git('push', '-q', 'origin', 'HEAD:refs/heads/feat/land')
  refused.git('commit', '-q', '--amend', '-m', 'feat(ci): rewritten')
  const no = await refused.land([])
  assert.equal(no.code, 1, no.text)
  assert.match(no.text, /land never force-pushes/)
  assert.ok(!refused.ghCalls().some(c => c.includes('--disable-auto')))
  const s = setup({ rules: [AUTO_ON, { args: 'pr merge 7 --disable-auto', status: 1, stderr: ALREADY }, { args: 'api rate_limit', stdout: `RESET_IN_${70 * 60}` }] })
  const head = s.git('rev-parse', 'HEAD')
  const r = await s.land([])
  assert.equal(r.code, 2, r.text)
  assert.equal(s.remoteHead('feat/land'), head)
  assert.match(r.lines.at(-1), new RegExp(`^Pushed ${head.slice(0, 7)} to #7\\. Turning auto-merge off met GitHub's API limit\\. ${MAY_BE_ON} GitHub's API limit is reached until \\d\\d:\\d\\d:\\d\\dZ, past the 65 min`))
  const edit = setup({ rules: [AUTO_ON, limitedRule('api -X PATCH repos/{owner}/{repo}/pulls/7'), { args: 'pr merge 7 --disable-auto', stdout: '' }] })
  const e = await edit.land(['--body-file', edit.body])
  assert.equal(e.code, 2, e.text)
  assert.match(e.lines.at(-1), new RegExp(`^Pushed [0-9a-f]{7} to #7\\. ${MAY_BE_ON} The edit of its body met GitHub's API limit`))
  assert.ok(!edit.ghCalls().some(c => c.includes('--disable-auto')))
})

const MAY_BE_ON = 'Auto-merge may still be on for #7: check it with gh pr view 7 --json state,headRefOid,autoMergeRequest before acting, and if it is on, turn it off with gh pr merge 7 --disable-auto\\.'

const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()

test('land pushes the commit it checked, never HEAD: a commit made between the check and the push does not reach origin', async () => {
  const s = setup({ rules: [NO_PR, OPENED] })
  const checked = s.git('rev-parse', 'HEAD')
  const shim = join(s.dir, 'shim')
  mkdirSync(shim)
  writeFileSync(join(shim, 'git'), `#!/bin/sh
if [ "$1" = push ] && [ ! -e "${join(s.dir, 'moved')}" ]; then touch "${join(s.dir, 'moved')}"; "${realGit}" commit -q --allow-empty -m moved; fi
exec "${realGit}" "$@"
`)
  chmodSync(join(shim, 'git'), 0o755)
  const r = await s.land(['--body-file', s.body], { PATH: shim + delimiter + s.env.PATH })
  assert.notEqual(s.git('rev-parse', 'HEAD'), checked)
  assert.equal(r.code, 0, r.text)
  assert.equal(s.remoteHead('feat/land'), checked, r.text)
  assert.equal(s.git('rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feat/land')
})

test('a push that lands while local tracking cannot be set says so and does not fail the land', async () => {
  const s = setup({ rules: [NO_PR, OPENED] })
  const checked = s.git('rev-parse', 'HEAD')
  const shim = join(s.dir, 'shim')
  mkdirSync(shim)
  writeFileSync(join(shim, 'git'), `#!/bin/sh\nif [ "$1" = config ]; then case "$2" in branch.*) echo "error: could not lock config file .git/config: File exists" >&2; exit 255;; esac; fi\nexec "${realGit}" "$@"\n`)
  chmodSync(join(shim, 'git'), 0o755)
  const r = await s.land(['--body-file', s.body], { PATH: shim + delimiter + s.env.PATH })
  assert.equal(r.code, 0, r.text)
  assert.equal(s.remoteHead('feat/land'), checked)
  assert.ok(r.lines.includes(`track   ${checked.slice(0, 7)} is published on origin/feat/land, but local tracking of it may be incomplete: error: could not lock config file .git/config: File exists`), r.text)
})

test('land stops before the push when HEAD moved during the checks, and names both commits', async () => {
  const s = setup({ rules: [NO_PR, OPENED] })
  writeFileSync(join(s.work, 'ci/run.mjs'), `import { execFileSync } from 'node:child_process'\nexecFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'during'])\n`)
  s.git('commit', '-q', '-am', 'feat(ci): a check that commits')
  const before = s.git('rev-parse', 'HEAD')
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 1, r.text)
  const now = s.git('rev-parse', 'HEAD')
  assert.notEqual(now, before)
  assert.match(r.lines.at(-1), new RegExp(`${before.slice(0, 7)}.*${now.slice(0, 7)}.*nothing was pushed`))
  assert.equal(s.remoteHead('feat/land'), '')
})

test('land stops when it cannot read the commit HEAD points at, and --follow stops when the PR gives no head commit to trust', async () => {
  const s = setup({ rules: [NO_PR, OPENED] })
  s.git('switch', '-q', '--orphan', 'feat/empty')
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 1, r.text)
  assert.match(r.lines.at(-1), /^Could not read the commit HEAD points at/)
  assert.equal(s.ghCalls().length, 0)
  const f = setup({ rules: [OPEN_PR, { read: 'view', stdout: JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7', headRefOid: null }) }] })
  const followed = await f.land(['--follow'], {}, { follow: true })
  assert.equal(followed.code, 1, followed.text)
  assert.match(followed.lines.at(-1), /^GitHub gave no head commit for #7, so land has none to trust and does not merge it/)
  assert.equal(mergeCall(f), undefined)
})

const UPDATE_SHAPES = {
  altered: `git -c user.email=g@example.com -c user.name=GitHub merge -q --no-edit origin/main
date +%s%N > extra.txt
git add -A
git -c user.email=g@example.com -c user.name=GitHub commit -q --amend --no-edit
git push -q origin feat/land >/dev/null 2>&1`,
  octopus: `tree=$(git merge-tree --write-tree feat/land origin/main)
made=$(git -c user.email=g@example.com -c user.name=GitHub commit-tree "$tree" -p feat/land -p origin/main -p origin/main~1 -m "Merge main")
git push -q origin "$made:refs/heads/feat/land" >/dev/null 2>&1`,
}

test('land trusts no head but the one it checked and its own clean update: an altered or three-parent update stops it', async () => {
  for (const [shape, script] of Object.entries(UPDATE_SHAPES)) {
    const s = setup(HOME)
    onGitHub(s)
    mainGains(s, 'app/src/pages/work/Work.jsx', 'perf(app): drop the workspace constant (#125)')
    const update = join(s.dir, 'odd-update.sh')
    writeFileSync(update, `#!/bin/sh\nset -e\ntmp=$(mktemp -d)\ngit clone -q "$1" "$tmp/c" >/dev/null 2>&1\ncd "$tmp/c"\ngit checkout -q feat/land\n${script}\nrm -rf "$tmp"\n`)
    limitFirst(s, { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/update-branch', run: `sh ${update} ${s.remote}` })
    const first = s.git('rev-parse', 'HEAD')
    const r = await s.land([], {}, { follow: true })
    assert.equal(r.code, 1, `${shape}: ${r.text}`)
    assert.match(r.lines.at(-1), new RegExp(`^#7's head is [0-9a-f]{7}, not ${first.slice(0, 7)}, the commit land checked or made by updating the branch, so land does not merge it\\.`), shape)
    assert.equal(mergeCall(s), undefined, shape)
  }
})

test('a push to the PR while land follows stops it, with or without any limit, and names both commits', async () => {
  const plain = setup(HOME)
  onGitHub(plain)
  const stranger = join(plain.dir, 'stranger.sh')
  writeFileSync(stranger, STRANGER)
  limitFirst(plain, { read: 'view', once: true, run: `sh ${stranger} ${plain.remote} && node ${join(plain.dir, 'view.mjs')} ${plain.remote} ${join(plain.dir, 'merged')}` })
  const first = plain.git('rev-parse', 'HEAD')
  const r = await plain.land([], {}, { follow: true })
  assert.equal(r.code, 1, r.text)
  assert.match(r.lines.at(-1), new RegExp(`^#7's head is ${plain.remoteHead('feat/land').slice(0, 7)}, not ${first.slice(0, 7)}, the commit land checked`))
  assert.equal(mergeCall(plain), undefined)
  const waited = setup({ ...HOME })
  onGitHub(waited)
  const script = join(waited.dir, 'stranger.sh')
  writeFileSync(script, STRANGER)
  const rules = JSON.parse(readFileSync(waited.rulesFile, 'utf8'))
  writeFileSync(waited.rulesFile, JSON.stringify([
    { ...NO_PR, once: true },
    ODD,
    limitedRule('', { read: 'list', run: `sh ${script} ${waited.remote}` }),
    ...rules,
  ]))
  waited.git('push', '-q', 'origin', '--delete', 'feat/land')
  const w = await waited.land(['--body-file', waited.body], {}, { follow: true })
  assert.equal(w.code, 1, w.text)
  assert.match(w.text, /GitHub's API limit is reached\. Waiting until/)
  assert.match(w.lines.at(-1), /^#7's head is [0-9a-f]{7}, not [0-9a-f]{7}, the commit land checked/)
  assert.equal(mergeCall(waited), undefined)
})

test('a squash that meets the limit goes back to the top, and a head land did not check found there stops it', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const stranger = join(s.dir, 'stranger.sh')
  writeFileSync(stranger, STRANGER)
  limitFirst(s, LIMITED('api -X PUT repos/{owner}/{repo}/pulls/7/merge', 2, { run: `sh ${stranger} ${s.remote}` }))
  const r = await s.land([], {}, { follow: true, limits: { pause: async () => {}, jitter: () => 0 } })
  assert.equal(r.code, 1, r.text)
  assert.match(r.lines.at(-1), /^#7's head is [0-9a-f]{7}, not [0-9a-f]{7}, the commit land checked/)
  assert.equal(merges(s).length, 1)
})

const RESET_AT = Date.parse('2026-12-24T21:36:04Z')
const fakeClock = () => {
  const at = { now: RESET_AT - 19 * 60000, pauses: [] }
  return { at, limits: { clock: () => at.now, pause: async ms => { at.pauses.push(ms); at.now += ms }, jitter: () => 0 } }
}
const RESET_ANSWER = { args: 'api rate_limit --jq .resources.graphql', stdout: `${RESET_AT / 1000}\n` }
const WAITED = "GitHub's API limit is reached. Waiting until 21:36:04Z."
const SPENT = { args: 'api graphql', status: 1, stdout: '{"errors":[{"type":"RATE_LIMIT","message":"API rate limit already exceeded for user ID 1."}]}', stderr: 'gh: API rate limit already exceeded for user ID 1.\n' }

test('with every GraphQL call answering "rate limit", land opens the pull request, follows it, merges it and reads its status', async () => {
  const s = setup(HOME)
  onGitHub(s)
  s.git('push', '-q', 'origin', '--delete', 'feat/land')
  limitFirst(s, OPENED)
  limitFirst(s, { ...NO_PR, once: true })
  limitFirst(s, SPENT)
  limitFirst(s, { args: 'pr ', status: 1, stderr: ALREADY })
  const { at, limits } = fakeClock()
  const r = await s.land(['--body-file', s.body], {}, { follow: true, limits })
  assert.equal(r.code, 0, r.text)
  assert.match(r.text, /opened #7 through the REST API/)
  assert.deepEqual(mergeCall(s), squashOf(s.git('rev-parse', 'HEAD')))
  assert.equal(r.lines.at(-1), 'Merged #7.')
  rmSync(join(s.dir, 'merged'))
  const shown = await s.land(['--status'], {}, { limits })
  assert.match(shown.lines.at(-1), /^Every check passed\. Run node ci\/dev\.mjs land --follow/)
  assert.deepEqual(at.pauses, [])
  assert.deepEqual(s.ghCalls().filter(c => c[0] === 'pr' || c[1] === 'graphql'), [])
})

test('a head that moves right before the merge is refused by its sha, read again, and never merged', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const first = s.git('rev-parse', 'HEAD')
  const stranger = join(s.dir, 'stranger.sh')
  writeFileSync(stranger, STRANGER)
  limitFirst(s, { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/merge', once: true, run: `sh ${stranger} ${s.remote}`, status: 1, stderr: 'gh: Head branch was modified. Review and try the merge again. (HTTP 409)\n' })
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 1, r.text)
  assert.ok(r.lines.includes('merge   refused (gh: Head branch was modified. Review and try the merge again. (HTTP 409)); checking main again'), r.text)
  assert.match(r.lines.at(-1), new RegExp(`^#7's head is ${s.remoteHead('feat/land').slice(0, 7)}, not ${first.slice(0, 7)}, the commit land checked`))
  assert.deepEqual(merges(s), [squashOf(first)])
})

test('a pull request that the rules of main block is refused before any merge call, as gh pr merge refuses it', async () => {
  for (const [state, why] of [['BLOCKED', 'the base branch policy prohibits the merge'], ['BEHIND', 'the head branch is not up to date with the base branch']]) {
    const s = setup(HOME)
    onGitHub(s)
    const view = join(s.dir, 'view.mjs')
    writeFileSync(view, readFileSync(view, 'utf8').replace("mergeStateStatus: 'CLEAN'", `mergeStateStatus: '${state}'`))
    const r = await s.land([], {}, { follow: true })
    assert.equal(r.code, 1, r.text)
    assert.equal(r.lines.at(-1), `GitHub refused the merge 3 times: Pull request #7 is not mergeable: ${why}.`)
    assert.equal(merges(s).length, 0)
  }
})

test('turning auto-merge off waits for the reset of the GraphQL limit and tries again, unless the pull request no longer has it on', async () => {
  const still = JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7', title: 't', autoMergeRequest: { mergeMethod: 'SQUASH' } })
  for (const [stdout, tries] of [[still, 2], [JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }), 1]]) {
    const s = setup({ rules: [AUTO_ON, { args: 'pr merge 7 --disable-auto', once: true, status: 1, stderr: ALREADY }, { args: 'pr merge 7 --disable-auto', stdout: '' }, RESET_ANSWER, { read: 'view', stdout }] })
    const { at, limits } = fakeClock()
    const r = await s.land([], {}, { limits })
    assert.equal(r.code, 0, r.text)
    assert.deepEqual(at.pauses, [19 * 60000])
    assert.equal(r.lines.filter(l => l === WAITED).length, 1, r.text)
    assert.equal(s.ghCalls().filter(c => c.includes('--disable-auto')).length, tries)
    assert.match(r.text, /turned GitHub auto-merge off/)
  }
})

test('the merge queue calls wait for the reset of the GraphQL limit; after a wait on the hand-over land reads the queue again before it hands over', async () => {
  const s = setup()
  const head = s.git('rev-parse', 'HEAD')
  const handOver = enqueued(s, head)
  onQueue(s, [RULES(true), queueView('OPEN', null), { ...SPENT, args: handOver.args, once: true }, { ...SPENT, args: 'api graphql -F number=7', once: true }, queueView('OPEN', null), queueView('OPEN', null), handOver, queueView('MERGED', null), RESET_ANSWER])
  const { at, limits } = fakeClock()
  const r = await s.land([], {}, { follow: true, limits })
  assert.equal(r.code, 0, r.text)
  assert.equal(at.pauses[0], 19 * 60000)
  assert.ok(r.lines.includes(WAITED), r.text)
  assert.equal(s.ghCalls().filter(c => c.includes('id=PR_7')).length, 2)
  assert.match(r.lines.at(-1), /^Merged #7 through the merge queue/)
})

test('checks past the first hundred count, a commit status counts, a run started by hand does not, and a pull request is found by number, address or branch', async () => {
  const many = Array.from({ length: 130 }, (_, i) => check(`job ${i}`, i === 120 ? 'FAILURE' : 'SUCCESS', ''))
  const red = setup({ rules: [OPEN_PR, view('OPEN', [...many, check('ci', 'SUCCESS', 1)])] })
  assert.match((await red.land(['--status'])).lines.at(-1), /^Red: job 120\./)
  const status = { __typename: 'StatusContext', context: 'deploy', state: 'ERROR', targetUrl: 'https://example.com' }
  for (const target of ['7', '#7', 'https://github.com/o/r/pull/7', 'feat/land']) {
    const s = setup({ rules: [OPEN_PR, view('OPEN', [status, check('ci', 'SUCCESS', 1)])] })
    assert.match((await s.land(['--status', '--pr', target])).lines.at(-1), /^Red: deploy\./, target)
  }
  const side = setup({ rules: [OPEN_PR, view('OPEN', [{ ...check('remote proof', 'FAILURE', 2), workflowName: 'remote' }, check('ci', 'SUCCESS', 1)])] })
  const beside = await side.land(['--status'])
  assert.match(beside.lines.at(-1), /^Every check passed\./)
  assert.doesNotMatch(beside.text, /remote proof/)
  const none = setup({ rules: [NO_PR, { read: 'view', status: 1, stderr: 'gh: Not Found (HTTP 404)\n' }] })
  for (const target of ['8', 'feat/none']) assert.equal((await none.land(['--status', '--pr', target])).lines.at(-1), `No pull request for ${target}. Open one: node ci/dev.mjs land`)
})

test('a failed job log download keeps the retry command and omits temporary URLs', async () => {
  const gh = async () => ({ ok: false, stderr: 'Get "https://blob.example/log?sig=temporary": HTTP 403 from https://other.example/log?key=hidden' })
  const [failure] = await failuresOf(gh, [{ name: 'checks', state: 'fail', url: 'https://github.com/o/r/actions/runs/2/job/7' }])
  assert.deepEqual(failure.lines, ['Could not read the log (Get "[download URL]": HTTP 403 from [download URL]). Try: gh api repos/{owner}/{repo}/actions/jobs/7/logs'])
})
