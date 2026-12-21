import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { recordPass } from '../checked.mjs'
import { checksOf, MAX_UPDATES, run } from './land.mjs'
import { closeCover, link, readGraph, related, sweepTrees, TREE_PREFIX } from './land/areas.mjs'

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
const at = rules.findIndex((r, i) => joined.startsWith(r.args) && !(r.once && used.includes(i)))
if (at === -1) { process.stderr.write('fake gh has no rule for: ' + joined + '\\n'); process.exit(9) }
const rule = rules[at]
if (rule.once) fs.writeFileSync(usedFile, JSON.stringify([...used, at]))
if (rule.stdoutFile) process.stdout.write(fs.readFileSync(rule.stdoutFile, 'utf8'))
if (rule.run) process.stdout.write(require('node:child_process').execSync(rule.run, { encoding: 'utf8', shell: '/bin/sh' }))
process.stdout.write(rule.stdout ?? '')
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
  const land = async (argv, extra = {}, { follow = false } = {}) => {
    if (!follow && !argv.includes('--status')) argv = [...argv, '--no-wait']
    const lines = []
    const io = { out: l => lines.push(l), err: l => lines.push(l), env: { ...env, ...extra }, cwd: work }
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

const NO_PR = { args: 'pr list', stdout: '[]' }
const OPENED = { args: 'pr create', stdout: 'https://github.com/o/r/pull/7\n' }
const MERGE = { args: 'pr merge 7 --auto --squash', stdout: '' }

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

test('land checks the title against the types and scopes of ci/title.mjs', async () => {
  const s = setup({ rules: [NO_PR] })
  const r = await s.land(['--title', 'feat(nowhere): land it', '--body-file', s.body])
  assert.equal(r.code, 1)
  assert.match(r.text, /Scope "nowhere" is not one of/)
  assert.deepEqual(s.changedRuns(), [])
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

test('land needs a body file for a new pull request', async () => {
  const s = setup({ rules: [NO_PR] })
  const r = await s.land([])
  assert.equal(r.code, 1)
  assert.match(r.text, /node ci\/dev\.mjs body new/)
  assert.match(r.text, /--body-file/)
})

test('with no --body-file, a new pull request takes the body that body new wrote to .legan/pr-body.md', async () => {
  const s = setup({ rules: [NO_PR] })
  writeFileSync(join(s.work, '.git/info/exclude'), '.legan/\n')
  mkdirSync(join(s.work, '.legan'))
  writeFileSync(join(s.work, '.legan/pr-body.md'), '## Why\n\nBecause.\n')
  const r = await s.land([], { STUB_BODY_EXIT: '1' })
  assert.equal(r.code, 1)
  assert.deepEqual(s.bodyChecks(), [`pr-body ${join(s.work, '.legan/pr-body.md')}`])
})

test('land runs changed, pushes with upstream and opens the PR from the body file, with no admin merge', async () => {
  const s = setup({ rules: [NO_PR, OPENED, MERGE] })
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 0, r.text)
  assert.deepEqual(s.changedRuns(), ['changed'])
  assert.equal(s.remoteHead('feat/land'), s.git('rev-parse', 'HEAD'))
  assert.equal(s.git('rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feat/land')
  const calls = s.ghCalls()
  assert.deepEqual(calls[1], ['pr', 'create', '--base', 'main', '--head', 'feat/land', '--title', 'feat(ci): land a pull request with one command', '--body-file', s.body])
  assert.ok(calls.flat().every(a => a !== '--admin' && a !== '--auto'))
  assert.equal(r.lines.at(-1), 'Opened https://github.com/o/r/pull/7. Follow it to the merge in the background: node ci/dev.mjs land --follow')
})

test('a second land on the same branch pushes and reports without opening a second PR', async () => {
  const s = setup({ rules: [{ args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }]) }, MERGE] })
  writeFileSync(join(s.work, 'thing.txt'), 'two\n')
  s.git('commit', '-q', '-am', 'second')
  const r = await s.land([])
  assert.equal(r.code, 0, r.text)
  assert.equal(s.remoteHead('feat/land'), s.git('rev-parse', 'HEAD'))
  assert.ok(!s.ghCalls().some(c => c[1] === 'create'))
  assert.match(r.text, /#7 is already open/)
  assert.match(r.lines.at(-1), /^Updated https:\/\/github\.com\/o\/r\/pull\/7\./)
  assert.ok(!s.ghCalls().some(c => c.includes('PATCH')))
})

test('a second land with --body-file checks the body and updates it on the open PR through the REST API', async () => {
  const s = setup({
    rules: [
      { args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }]) },
      { args: 'api repos/{owner}/{repo}/pulls/7', stdout: JSON.stringify({ title: 't', body: 'old' }) },
      { args: 'api -X PATCH repos/{owner}/{repo}/pulls/7', stdout: '' },
      MERGE,
    ],
  })
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 0, r.text)
  assert.deepEqual(s.bodyChecks(), [`pr-body ${s.body}`])
  assert.deepEqual(s.ghCalls().find(c => c.includes('PATCH')), ['api', '-X', 'PATCH', 'repos/{owner}/{repo}/pulls/7', '-F', `body=@${s.body}`, '--silent'])
  assert.match(r.text, /updated the body of #7/)
})

test('when gh pr create fails with a GraphQL error, land opens the PR through the REST API', async () => {
  const s = setup({
    rules: [
      NO_PR,
      { args: 'pr create', status: 1, stderr: 'GraphQL: Something went wrong while executing your query. (createPullRequest)\n' },
      { args: 'api repos/{owner}/{repo}/pulls', stdout: '{"number":7,"url":"https://github.com/o/r/pull/7"}\n' },
      MERGE,
    ],
  })
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 0, r.text)
  const rest = s.ghCalls().find(c => c[0] === 'api')
  assert.deepEqual(rest.slice(0, 10), ['api', 'repos/{owner}/{repo}/pulls', '-f', 'title=feat(ci): land a pull request with one command', '-f', 'head=feat/land', '-f', 'base=main', '-F', `body=@${s.body}`])
  assert.match(r.text, /through the REST API/)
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
  const s = setup({ rules: [NO_PR, OPENED, MERGE] })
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
  const s = setup({ rules: [NO_PR, OPENED, MERGE] })
  s.git('push', '-q', 'origin', 'HEAD:refs/heads/feat/land')
  const before = s.remoteHead('feat/land')
  s.git('commit', '-q', '--amend', '-m', 'feat(ci): rewritten')
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 1)
  assert.match(r.text, /land never force-pushes/)
  assert.equal(s.remoteHead('feat/land'), before)
})

test('land without gh on PATH is a setup problem', async () => {
  const s = setup()
  const bare = join(s.dir, 'bare-bin')
  mkdirSync(bare)
  symlinkSync(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), join(bare, 'git'))
  const r = await s.land(['--body-file', s.body], { PATH: bare })
  assert.equal(r.code, 2)
  assert.match(r.text, /gh is not installed/)
})

const view = (state, rollup, extra = {}) => ({
  args: 'pr view',
  stdout: JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7', title: 'feat(ci): land', state, mergeStateStatus: 'CLEAN', autoMergeRequest: { mergeMethod: 'SQUASH' }, statusCheckRollup: rollup, ...extra }),
})
const check = (name, conclusion, job, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion, startedAt: '2026-12-18T10:00:00Z', detailsUrl: `https://github.com/o/r/actions/runs/1/job/${job}` })

test('--status on a red PR prints only the failing lines of the failing lane, not the ci summary', async () => {
  const s = setup({
    rules: [
      view('OPEN', [check('changes', 'SUCCESS', 1), check('static', 'SUCCESS', 2), check('image', 'SKIPPED', 3), check('server', 'FAILURE', 153846212224), check('ci', 'FAILURE', 5)]),
      { args: 'api repos/{owner}/{repo}/actions/jobs/153846212224/logs', stdoutFile: join(fixtures, 'server-test.txt') },
    ],
  })
  const r = await s.land(['--status'])
  assert.equal(r.code, 1)
  assert.deepEqual(r.lines, [
    '#7 feat(ci): land',
    'https://github.com/o/r/pull/7',
    'pass  changes',
    'pass  static',
    'fail  server',
    'fail  ci',
    'skip  image',
    '--- server',
    '    server: npm --prefix server run -s check',
    '      test at src/modules/channels/export.test.ts:94:1',
    '      ✖ when the linked document was edited while the agent worked, the reply keeps the working file and says why (1133.43228ms)',
    '      AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:',
    '    Whole log: gh api repos/{owner}/{repo}/actions/jobs/153846212224/logs',
    'Red: server, ci. Fix it, commit, and run node ci/dev.mjs land again.',
  ])
  assert.deepEqual(s.ghCalls().filter(c => c[1]?.includes('/jobs/5/')).length, 1)
})

test('--status says when every failing test also fails on main, per test, and to land again once main is green', async () => {
  const ciLog = [
    '2026-12-19T05:00:00.0000000Z Failing tests, checked against the newest finished ci run on main (a8bbe4f, failure): https://github.com/o/r/actions/runs/2',
    '2026-12-19T05:00:00.0000000Z   also on main  stories: pages--initiative-description-fits',
    "2026-12-19T05:00:00.0000000Z ##[error]Not this change's failure: every failing test also fails on main at a8bbe4f. If main turns green again on a8bbe4f, this run's failed jobs rerun by themselves.",
  ].join('\n')
  const s = setup({
    rules: [
      view('OPEN', [check('stories (4/6)', 'FAILURE', 41), check('ci', 'FAILURE', 5)]),
      { args: 'api repos/{owner}/{repo}/actions/jobs/41/logs', stdout: '2026-12-19T05:00:00.0000000Z fail  stories    9.0s  npm run -s check:stories\n2026-12-19T05:00:00.0000000Z     pages--initiative-description-fits: expected 14 to be less than or equal to 12\n' },
      { args: 'api repos/{owner}/{repo}/actions/jobs/5/logs', stdout: ciLog },
    ],
  })
  const r = await s.land(['--status'])
  assert.equal(r.code, 1)
  assert.deepEqual(r.lines.slice(-5), [
    '--- compared with main',
    "    Not this change's failure: every failing test also fails on main at a8bbe4f. If main turns green again on a8bbe4f, this run's failed jobs rerun by themselves.",
    '    Failing tests, checked against the newest finished ci run on main (a8bbe4f, failure): https://github.com/o/r/actions/runs/2',
    '      also on main  stories: pages--initiative-description-fits',
    "Red, and not this change's failure: every failing test also fails on main at a8bbe4f. node ci/dev.mjs land --follow waits for main to turn green and updates the branch.",
  ])
})

test('--status keeps the newest run of a check that ran twice', async () => {
  const old = { ...check('server', 'FAILURE', 1), startedAt: '2026-12-18T09:00:00Z' }
  const s = setup({ rules: [view('OPEN', [old, check('server', 'SUCCESS', 2), check('ci', 'SUCCESS', 3)])] })
  const r = await s.land(['--status'])
  assert.equal(r.code, 1)
  assert.match(r.text, /pass {2}server/)
  assert.doesNotMatch(r.text, /fail/)
})

test('a queued run of a check, which has no start time yet, counts as its newest run', () => {
  const done = check('ci', 'SUCCESS', 1)
  const queued = { ...check('ci', null, 2, 'QUEUED'), startedAt: null }
  assert.deepEqual(checksOf([done, queued]).map(c => c.state), ['wait'])
  assert.deepEqual(checksOf([queued, done]).map(c => c.state), ['wait'])
})

test('--status waits while the ci check has not started, even when every fast check passed', async () => {
  const s = setup({ rules: [view('OPEN', [check('CodeQL', 'SUCCESS', 1), check('title', 'SUCCESS', 2)])] })
  const r = await s.land(['--status'])
  assert.equal(r.code, 0)
  assert.match(r.lines.at(-1), /^Waiting on the checks/)
})

test('--status --wait follows until merged and exits 0', async () => {
  const s = setup({
    rules: [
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
      { ...view('OPEN', [check('site', null, 1, 'QUEUED')]), once: true },
      view('OPEN', [check('site', 'FAILURE', 154326802310)]),
      { args: 'api repos/{owner}/{repo}/actions/jobs/154326802310/logs', stdoutFile: join(fixtures, 'site-check.txt') },
    ],
  })
  const r = await s.land(['--status', '--wait'])
  assert.equal(r.code, 1)
  assert.ok(r.lines.includes('      - / at 320px: layout shift 0.0015 on load'))
})

test('--status says when every check passed and land should merge it, when it conflicts, and when it is stacked', async () => {
  const green = setup({ rules: [view('OPEN', [check('ci', 'SUCCESS', 1)])] })
  const r = await green.land(['--status'])
  assert.equal(r.code, 1)
  assert.match(r.lines.at(-1), /^Every check passed\. Run node ci\/dev\.mjs land to update it if main moved in its area, and merge it\.$/)
  const queued = setup({ rules: [view('OPEN', [check('ci', 'SUCCESS', 1)]), { args: 'api graphql -F number=7', stdout: JSON.stringify({ data: { repository: { pullRequest: { state: 'OPEN', mergeQueueEntry: { state: 'AWAITING_CHECKS', position: 2, enqueuedAt: '2026-12-19T10:00:00Z' }, timelineItems: { nodes: [] } } } } }) }] })
  const q = await queued.land(['--status'])
  assert.equal(q.code, 0)
  assert.equal(q.lines.at(-1), 'Every check passed, and #7 is in the merge queue at position 2: ci is running on its merge group. Follow it: node ci/dev.mjs land --follow')
  const dirty = setup({ rules: [view('OPEN', [check('ci', 'SUCCESS', 1)], { mergeStateStatus: 'DIRTY' })] })
  const d = await dirty.land(['--status'])
  assert.equal(d.code, 1)
  assert.match(d.lines.at(-1), /conflicts with main/)
  const stacked = setup({ rules: [view('OPEN', [check('ci', 'SUCCESS', 1)], { baseRefName: 'feat/base' })] })
  const k = await stacked.land(['--status'])
  assert.equal(k.code, 1)
  assert.match(k.lines.at(-1), /^#7 is stacked on feat\/base, not main, so land does not merge it/)
})

test('--status --json prints one object', async () => {
  const s = setup({ rules: [view('MERGED', [check('ci', 'SUCCESS', 1)])] })
  const r = await s.land(['--status', '--json'])
  assert.equal(r.code, 0)
  assert.equal(r.lines.length, 1)
  assert.deepEqual(JSON.parse(r.lines[0]), { number: 7, url: 'https://github.com/o/r/pull/7', state: 'MERGED', checks: [{ name: 'ci', state: 'pass' }], failures: [], shaky: [], verdict: 'Merged #7.' })
})

test('--status names each shaky story or test the ci check marked, on a green PR', async () => {
  const marks = 'Shaky, not this PR: a11y pages--work failed, then passed when run once more. First failure: color-contrast (1)\n'
  const s = setup({ rules: [view('OPEN', [check('ci', 'SUCCESS', 5)]), { args: 'api repos/{owner}/{repo}/check-runs/5/annotations', stdout: marks }] })
  const r = await s.land(['--status'])
  assert.match(r.text, /^SHAKY Shaky, not this PR: a11y pages--work failed, then passed when run once more\. First failure: color-contrast \(1\)$/m)
})

test('--status with no PR asks for land, and a signed-out gh is a setup problem', async () => {
  const none = setup({ rules: [{ args: 'pr view', status: 1, stderr: 'no pull requests found for branch "feat/land"\n' }] })
  const r = await none.land(['--status'])
  assert.equal(r.code, 1)
  assert.match(r.text, /No pull request for feat\/land\. Open one: node ci\/dev\.mjs land/)
  const out = setup({ rules: [{ args: 'pr view', status: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login\n' }] })
  const o = await out.land(['--status'])
  assert.equal(o.code, 2)
})

test('a bad flag is a setup problem', async () => {
  const s = setup()
  assert.equal((await s.land(['--nope'])).code, 2)
  assert.equal((await s.land(['--wait'])).code, 2)
  assert.equal((await s.land(['--pr', '7'])).code, 2)
  assert.equal((await s.land(['--follow', '--status'])).code, 2)
  assert.equal((await s.land(['--follow', '--title', 'feat(ci): x'], {}, { follow: true })).code, 2)
})

test('the dispatcher lists its commands with their summary and refuses an unknown one', () => {
  const dev = join(import.meta.dirname, '../dev.mjs')
  const help = spawnSync(process.execPath, [dev, '--help'], { encoding: 'utf8' })
  assert.equal(help.status, 0)
  assert.match(help.stdout, /^ {2}land {5}Check, push, open the PR, and merge it: through the merge queue when its base has one/m)
  assert.doesNotMatch(help.stdout, /test/)
  assert.equal(spawnSync(process.execPath, [dev], { encoding: 'utf8' }).status, 0)
  const unknown = spawnSync(process.execPath, [dev, 'nope'], { encoding: 'utf8' })
  assert.equal(unknown.status, 2)
  assert.match(unknown.stderr, /unknown command nope/)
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
    { args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }]) },
    { args: 'pr view 7', run: `node ${view} ${s.remote} ${merged}` },
    { args: 'api repos/{owner}/{repo}/rules/branches/main', stdout: '[]' },
    { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/update-branch', run: `sh ${update} ${s.remote} '${rival}'` },
    { args: 'pr merge 7 --squash --match-head-commit', run: `touch ${merged}` },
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

const mergeCall = s => s.ghCalls().find(c => c[0] === 'pr' && c[1] === 'merge')

const HOME = { file: 'app/src/pages/home/Home.jsx', subject: 'fix(app): draw Work home from the workspace', content: "import { Work } from '../work/Work.jsx'\nimport { Rival } from '../work/Rival.jsx'\n" }

test('when main gains a commit that a changed file imports, land updates the branch, says why, and merges only the updated head', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const first = s.git('rev-parse', 'HEAD')
  const rival = mainGains(s, 'app/src/pages/work/Work.jsx', 'perf(app): drop the workspace constant (#125)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  const updates = r.lines.filter(l => l.startsWith('update  '))
  assert.equal(updates.length, 1)
  assert.match(updates[0], new RegExp(`^update {2}main gained ${rival.slice(0, 7)} perf\\(app\\): drop the workspace constant \\(#125\\), related because app/src/pages/home/Home\\.jsx imports app/src/pages/work/Work\\.jsx; .*\\(1/${MAX_UPDATES}\\)$`))
  const head = s.remoteHead('feat/land')
  assert.notEqual(head, first)
  assert.equal(execFileSync('git', ['--git-dir', s.remote, 'merge-base', '--is-ancestor', rival, head]).length, 0)
  assert.deepEqual(mergeCall(s), ['pr', 'merge', '7', '--squash', '--match-head-commit', head])
  assert.equal(r.lines.at(-1), 'Merged #7.')
})

test('a commit on main in another area, on an app page the PR does not import, or on a ci tool no shared test covers never holds the PR back', async () => {
  const s = setup(HOME)
  onGitHub(s)
  const first = s.git('rev-parse', 'HEAD')
  mainGains(s, '.railway/railway.ts', 'fix(deploy): name the volume (#300)')
  mainGains(s, 'docs/NOTES.md', 'docs(repo): a note (#301)')
  mainGains(s, 'app/src/pages/search/Search.jsx', 'fix(app): search spacing (#302)')
  mainGains(s, 'ci/dev/other.mjs', 'fix(ci): a tool the app never runs (#303)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(!r.lines.some(l => l.startsWith('update  ')))
  assert.ok(!s.ghCalls().some(c => c.includes('PUT')))
  assert.deepEqual(mergeCall(s), ['pr', 'merge', '7', '--squash', '--match-head-commit', first])
})

test('land stops after MAX_UPDATES updates and names the PR it kept losing to', async () => {
  const s = setup(HOME)
  onGitHub(s, { rival: '#200' })
  mainGains(s, 'app/src/pages/work/Work.jsx', 'feat(app): a first rival change (#199)')
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 1)
  assert.equal(r.lines.filter(l => l.startsWith('update  ')).length, MAX_UPDATES)
  assert.match(r.text, new RegExp(`Stopped after ${MAX_UPDATES} updates: main kept moving in this PR's area, last through #199, #200\\.`))
  assert.equal(mergeCall(s), undefined)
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
  assert.deepEqual(mergeCall(s), ['pr', 'merge', '7', '--squash', '--match-head-commit', s.git('rev-parse', 'HEAD')])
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
  const s = setup({ rules: [{ args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't', autoMergeRequest: { mergeMethod: 'SQUASH' } }]) }, { args: 'pr merge 7 --disable-auto', stdout: '' }] })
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
    { args: 'pr view feat/land', stdout: JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7', headRefOid: s.git('rev-parse', 'HEAD') }) },
    { args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }]) },
    { args: 'pr view 7', run: `node ${view} ${s.remote} ${join(s.dir, 'never')} ${base}` },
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
  assert.ok(!s.ghCalls().some(c => c.includes('PUT') || (c[0] === 'pr' && c[1] === 'merge')))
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
    { args: 'pr merge 7 --squash --match-head-commit', stdout: '' },
  ], { base: 'feat/base' })
  const r = await s.land(['--follow'], {}, { follow: true })
  assert.equal(r.code, 1, r.text)
  assert.ok(!s.ghCalls().some(c => (c[0] === 'pr' && c[1] === 'merge') || c.includes('PUT') || c[1] === 'graphql'))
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
  assert.ok(!s.ghCalls().some(c => c[0] === 'pr' && c[1] === 'merge'))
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

test('each other removal reason ends on its own next step', async () => {
  const cases = [
    ['manual', /^#7 was taken out of the merge queue by hand\. When it should merge, queue it again: node ci\/dev\.mjs land --follow --pr 7$/],
    ['MERGE_CONFLICT', /^Removed #7 from the merge queue: merge conflict\. It conflicts with main .*git rebase origin\/main/],
    ['queue_cleared', /^Removed #7 from the merge queue: queue cleared, so nothing in it failed\. Queue it again/],
    ['branch_protections', /^Removed #7 from the merge queue: branch protections\. GitHub names no failing line\. Fix what the reason names, commit, and run node ci\/dev\.mjs land again\.$/],
    [null, /^Removed #7 from the merge queue: no reason given\. GitHub names no failing line/],
  ]
  for (const [reason, line] of cases) {
    const s = setup()
    onQueue(s, [
      RULES(true),
      queueView('OPEN', ENTRY('AWAITING_CHECKS')),
      queueView('OPEN', null, later(reason)),
      { args: 'api repos/{owner}/{repo}/actions/runs?event=merge_group', stdout: 'null\n' },
    ])
    const r = await s.land(['--follow'], {}, { follow: true })
    assert.equal(r.code, 1, `${reason}: ${r.text}`)
    assert.match(r.lines.at(-1), line, String(reason))
  }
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
    { args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }]) },
    { args: 'pr view 7', run: `node ${view} ${s.remote} ${merged} ${red}` },
    { args: 'api repos/{owner}/{repo}/rules/branches/main', stdout: '[]' },
    { args: 'api repos/{owner}/{repo}/actions/jobs/5/logs', stdout: NOT_YOURS_LOG },
    ...mainRuns.map(stdout => ({ args: 'api repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=main', once: true, stdout })),
    { args: 'api -X PUT repos/{owner}/{repo}/pulls/7/update-branch', run: `rm ${red} && sh ${update} ${s.remote} ''` },
    { args: 'pr merge 7 --squash --match-head-commit', run: `touch ${merged}` },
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
  assert.equal(s.ghCalls().filter(c => c.includes('PUT')).length, 1)
  assert.deepEqual(mergeCall(s), ['pr', 'merge', '7', '--squash', '--match-head-commit', s.remoteHead('feat/land')])
})

test('land stops red and says so when main stays red past the wait', async () => {
  const s = setup({ file: 'app/src/pages/home/Home.jsx', subject: 'fix(app): draw Work home from the workspace' })
  redOnMain(s, [mainRun('failure', 'a8bbe4f'), mainRun('failure', 'a8bbe4f'), mainRun('failure', 'a8bbe4f')])
  const r = await s.land([], { LEGAN_LAND_MAIN_WAIT_MS: '1' }, { follow: true })
  assert.equal(r.code, 1)
  assert.equal(r.lines.at(-1), 'main stayed red for 0 min. The failure is not this change\'s: run node ci/dev.mjs land again once main is green.')
  assert.ok(!s.ghCalls().some(c => c.includes('PUT')))
  assert.ok(r.lines.includes('--- compared with main'))
})

const IMPORTS = {
  'app/src/pages/docs/Doc.jsx': ['app/src/pages/docs/Doc.jsx', 'app/src/design-system/Menu.jsx', 'app/src/lib/address.js'],
  'app/src/pages/assist/Pane.jsx': ['app/src/pages/assist/Pane.jsx', 'app/src/pages/docs/Doc.jsx', 'app/src/design-system/Menu.jsx', 'app/src/lib/address.js'],
  'app/src/pages/search/Search.jsx': ['app/src/pages/search/Search.jsx', 'app/src/design-system/Menu.jsx'],
  'app/src/pages/docs/Doc.stories.jsx': ['app/src/pages/docs/Doc.stories.jsx', 'app/src/pages/docs/Doc.jsx', 'app/src/pages/StoryPage.jsx', 'app/src/pages/search/Search.jsx', 'app/src/pages/assist/Pane.jsx', 'app/src/design-system/Menu.jsx', 'app/src/lib/address.js'],
  'app/src/pages/StoryPage.jsx': ['app/src/pages/StoryPage.jsx', 'app/src/pages/search/Search.jsx', 'app/src/pages/assist/Pane.jsx'],
}

const fakeGraph = (extra = {}) => ({
  files: [...Object.keys(IMPORTS), 'app/src/design-system/Menu.jsx', 'app/src/lib/address.js', 'app/src/design-system/tokens.css'],
  stories: ['app/src/pages/docs/Doc.stories.jsx'],
  everyStory: new Set(['app/src/design-system/tokens.css']),
  unresolved: [],
  reachOf: path => new Set(IMPORTS[path] ?? [path]),
  ...extra,
})

const fakeTests = [
  { test: 'ci/dev/land.test.mjs', covers: ['ci/dev/land.test.mjs', 'ci/dev/land.mjs', 'ci/dev/land/areas.mjs', 'ci/changes.mjs', 'ci/verify/'] },
  { test: 'ci/remote.test.mjs', covers: ['ci/remote.test.mjs', 'ci/remote.mjs', 'ci/changes.mjs', 'ci/remote/'] },
  { test: 'ci/verify/core/steps.test.mjs', covers: ['ci/verify/core/steps.test.mjs', 'ci/verify/core/steps.mjs', 'ci/verify/'] },
].map(closeCover)

const fakeTree = (graph = fakeGraph()) => ({
  graph: () => readGraph(() => graph),
  tests: fakeTests,
  codeFolderOf: path => path.startsWith('ci/verify/') ? 'ci/verify/' : 'ci/',
  toolReach: path => new Set(path === 'ci/dev/core/home.mjs' ? ['ci/verify/core/stack-control.mjs'] : []),
})

test('two changes to one file are related, and a docs change relates to nothing else', () => {
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'app/src/pages/docs/Doc.jsx', fakeTree()), 'both change app/src/pages/docs/Doc.jsx')
  assert.equal(related(['docs/NOTES.md'], ['app/src/pages/docs/Doc.jsx', 'server/src/main.ts', 'ci/dev/land.mjs'], fakeTree()), null)
})

test('app files are related when one imports the other, in either direction and through any chain', () => {
  const tree = fakeTree()
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'app/src/lib/address.js', tree), 'app/src/pages/docs/Doc.jsx imports app/src/lib/address.js')
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'app/src/pages/assist/Pane.jsx', tree), 'app/src/pages/assist/Pane.jsx imports app/src/pages/docs/Doc.jsx')
})

test('two app pages that only a third file composes are not related', () => {
  const tree = fakeTree()
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'app/src/pages/search/Search.jsx', tree), null)
  assert.equal(link('app/src/pages/search/Search.jsx', 'app/src/pages/assist/Pane.jsx', tree), null)
})

test('a changed story is related to every file it reaches, even through the whole app it loads', () => {
  const tree = fakeTree()
  assert.equal(link('app/src/pages/docs/Doc.stories.jsx', 'app/src/lib/address.js', tree), 'app/src/pages/docs/Doc.stories.jsx imports app/src/lib/address.js')
  assert.equal(link('app/src/pages/search/Search.jsx', 'app/src/pages/docs/Doc.stories.jsx', tree), 'app/src/pages/docs/Doc.stories.jsx imports app/src/pages/search/Search.jsx')
})

test('a file every story loads, or a path that runs every story, is related to every app change', () => {
  const tree = fakeTree()
  assert.equal(link('app/src/pages/search/Search.jsx', 'app/src/design-system/tokens.css', tree), 'every story loads app/src/design-system/tokens.css')
  assert.equal(link('app/.storybook/preview.jsx', 'app/src/pages/search/Search.jsx', tree), 'app/.storybook/preview.jsx reaches every story')
})

test('a file the import graph does not know falls back to the shared lanes, for that file only', () => {
  const reason = link('app/src/pages/docs/New.jsx', 'app/src/pages/search/Search.jsx', fakeTree())
  assert.match(reason, /^app\/src\/pages\/docs\/New\.jsx is not in the import graph, and .* both run the static lane$/)
})

test('an import graph that fails to build or cannot follow an import relates every pair of app files', () => {
  const failing = fakeTree()
  failing.graph = () => readGraph(() => { throw new Error('boom\nmore') })
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'app/src/pages/search/Search.jsx', failing), 'the import graph is unreadable: it failed to build: boom')
  const blind = fakeTree(fakeGraph({ unresolved: ['app/src/x.js imports ./gone'] }))
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'app/src/pages/search/Search.jsx', blind), 'the import graph is unreadable: it cannot follow app/src/x.js imports ./gone')
})

test('a ci change relates to an app change only when it is a check that reads every file', () => {
  const tree = fakeTree()
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'ci/dev/land.mjs', tree), null)
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'ci/checks/migrations.mjs', tree), 'ci/checks/migrations.mjs checks every file')
  assert.equal(link('app/src/pages/docs/Doc.jsx', 'ci/comments.mjs', tree), 'ci/comments.mjs checks every file')
})

test('two ci changes are related when one imports the other or one test imports or names both, not through a folder a test only mentions', () => {
  const tree = fakeTree()
  assert.equal(link('ci/dev/land.mjs', 'ci/changes.mjs', tree), 'ci/dev/land.test.mjs tests both ci/dev/land.mjs and ci/changes.mjs')
  assert.equal(link('ci/dev/land.mjs', 'ci/remote.mjs', tree), null)
  assert.equal(link('ci/dev/land.mjs', 'ci/dev/body.mjs', tree), 'ci/dev/land.test.mjs tests both ci/dev/land.mjs and ci/dev/body.mjs')
  assert.equal(link('ci/dev/land.mjs', 'ci/verify/core/steps.mjs', tree), null)
  assert.equal(link('ci/verify/core/stack-control.mjs', 'ci/dev/core/home.mjs', tree), 'ci/dev/core/home.mjs imports ci/verify/core/stack-control.mjs')
})

test('a journey file relates to the engine that runs it, and not to other tools', () => {
  const tree = fakeTree()
  assert.equal(link('ci/verify/journeys/documents.steps', 'ci/verify/core/steps.mjs', tree), 'ci/verify/core/steps.mjs is in ci/verify/, which runs ci/verify/journeys/documents.steps')
  assert.equal(link('ci/verify/journeys/documents.steps', 'ci/dev/land.mjs', tree), null)
  assert.equal(link('ci/verify/journeys/documents.steps', 'ci/verify/journeys/inbox.steps', tree), 'ci/verify/journeys/inbox.steps is in ci/verify/, which runs ci/verify/journeys/documents.steps')
})

test('a workflow file relates to ci changes, and not to app changes', () => {
  const tree = fakeTree()
  assert.equal(link('.github/workflows/remote.yml', 'ci/remote.mjs', tree), '.github/workflows/remote.yml runs the ci tools')
  assert.equal(link('.github/workflows/ci.yml', 'app/src/pages/docs/Doc.jsx', tree), null)
})

test('server changes relate within one module, through shared server code, and to the app code that calls the server', () => {
  const tree = fakeTree()
  assert.equal(link('server/src/modules/documents/store.ts', 'server/src/modules/documents/routes.ts', tree), 'both change server/src/modules/documents/')
  assert.equal(link('server/src/modules/documents/store.ts', 'server/src/modules/identity/address.ts', tree), null)
  assert.equal(link('server/src/modules/documents/store.ts', 'server/src/platform/db.ts', tree), 'server/src/platform/db.ts is shared server code')
  assert.equal(link('server/src/modules/documents/store.ts', 'app/src/lib/remote/documents.js', tree), 'app/src/lib/remote/documents.js calls the server')
  assert.equal(link('server/src/modules/documents/store.ts', 'app/src/pages/docs/Doc.jsx', tree), null)
  assert.equal(link('server/src/modules/documents/chartValues.json', 'app/src/pages/docs/Doc.jsx', tree), 'server/src/modules/documents/chartValues.json is shared by the server and the app')
  assert.equal(link('runner/src/agent.ts', 'server/src/modules/machines/x.ts', tree), 'the runner talks to the server')
})

test('related gives the first reason found across every pair, or null', () => {
  const tree = fakeTree()
  assert.equal(related(['app/src/pages/search/Search.jsx', 'app/src/pages/docs/Doc.jsx'], ['app/src/lib/address.js'], tree), 'app/src/pages/docs/Doc.jsx imports app/src/lib/address.js')
  assert.equal(related(['app/src/pages/search/Search.jsx'], ['app/src/lib/address.js', 'ci/remote.mjs'], tree), null)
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
  assert.equal(s.ghCalls().filter(c => c[0] === 'pr' && c[1] === 'merge').length, 1)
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
const RUN_JOBS = ['changes', 'comments', 'title', 'pr-body', 'static', 'storybook', 'cli-unit', 'server', 'image', 'journeys (documents)', 'journeys (inbox)']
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
  assert.equal(s.ghCalls().filter(c => c[0] === 'pr' && c[1] === 'merge').length, 1)
  assert.equal(r.lines.at(-1), 'Merged #7.')
})

test('when every other job passed and the ci job is queued with no start time, land still waits', async () => {
  const s = setup(HOME)
  rollupsThenGreen(s, [ciQueued, ciQueued])
  const r = await s.land([], { LEGAN_LAND_CHECK_START_MS: '0' }, { follow: true })
  assert.equal(r.code, 0, r.text)
  assert.ok(r.lines.some(l => /^wait {4}CI is running on [0-9a-f]{7}$/.test(l)), r.text)
  assert.equal(s.ghCalls().filter(c => c[0] === 'pr' && c[1] === 'merge').length, 1)
})

test('after a rerun of failed jobs, the earlier attempt\'s failed ci check reads as waiting, not red', async () => {
  const picked = checksOf(rerunning)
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

const DAY = 24 * 60 * 60 * 1000

function agedFolder(folder, name, age) {
  const at = join(folder, name)
  mkdirSync(join(at, 'app'), { recursive: true })
  const when = new Date(Date.now() - age)
  utimesSync(at, when, when)
  return at
}

test('sweepTrees deletes only land tree folders older than a day', () => {
  const folder = mkdtempSync(join(scratch, 'sweep-'))
  const old = agedFolder(folder, `${TREE_PREFIX}old`, 2 * DAY)
  const fresh = agedFolder(folder, `${TREE_PREFIX}fresh`, 60 * 1000)
  const other = agedFolder(folder, 'someone-else-old', 2 * DAY)
  assert.equal(sweepTrees({ folder }), 1)
  assert.deepEqual([old, fresh, other].map(existsSync), [false, true, true])
  assert.equal(sweepTrees({ folder: join(folder, 'missing') }), 0)
})

async function followerKilledBy(signal) {
  const s = setup(HOME)
  ciStartsLate(s, { views: Infinity })
  writeFileSync(s.rulesFile, JSON.stringify([{ args: 'pr view feat/land', stdout: JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7', headRefOid: s.git('rev-parse', 'HEAD') }) }, ...JSON.parse(readFileSync(s.rulesFile, 'utf8'))]))
  mainGains(s, 'app/src/pages/search/Search.jsx', 'fix(app): search spacing (#302)')
  const temp = mkdtempSync(join(scratch, 'temp-'))
  const stale = agedFolder(temp, `${TREE_PREFIX}stale`, 2 * DAY)
  const script = `import { run } from ${JSON.stringify(join(import.meta.dirname, 'land.mjs'))}\nprocess.exitCode = await run(['--follow'], { out: line => console.log(line), err: line => console.error(line), env: process.env, cwd: process.cwd() })\n`
  const runner = join(s.dir, 'follow.mjs')
  writeFileSync(runner, script)
  const child = spawn(process.execPath, [runner], { cwd: s.work, env: { ...s.env, TMPDIR: temp, LEGAN_LAND_POLL_MS: '20' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const exited = new Promise(done => child.on('exit', code => done(code)))
  const trees = () => readdirSync(temp).filter(name => name.startsWith(TREE_PREFIX))
  for (let tries = 0; tries < 400 && !(trees().length && /has not started yet/.test(output)); tries++) await new Promise(done => setTimeout(done, 25))
  const seen = trees()
  child.kill(signal)
  return { code: await exited, seen, left: trees(), stale, output }
}

test('a follower stopped by SIGTERM removes its tree folder, and a new follower sweeps folders older than a day', async () => {
  const r = await followerKilledBy('SIGTERM')
  assert.equal(existsSync(r.stale), false, r.output)
  assert.equal(r.seen.length, 1, r.output)
  assert.deepEqual(r.left, [], r.output)
  assert.equal(r.code, 143)
})

test('a follower stopped by SIGINT removes its tree folder', async () => {
  const r = await followerKilledBy('SIGINT')
  assert.equal(r.seen.length, 1, r.output)
  assert.deepEqual(r.left, [], r.output)
  assert.equal(r.code, 130)
})

const LIMITED = (args, seconds, extra = {}) => ({
  args,
  once: true,
  status: 1,
  stdout: `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: ${Math.ceil(Date.now() / 1000) + seconds}\r\nX-Ratelimit-Resource: core\r\n\r\n{"message":"API rate limit exceeded"}`,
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

const LIMITED_HEAD = seconds => `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: ${Math.ceil(Date.now() / 1000) + seconds}\r\n\r\n{"message":"API rate limit exceeded"}`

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
  assert.ok(r.lines.some(l => /^update {2}main gained [0-9a-f]{7} perf\(app\): main moved during the wait/.test(l)), r.text)
  const head = s.remoteHead('feat/land')
  assert.notEqual(head, first)
  assert.deepEqual(mergeCall(s), ['pr', 'merge', '7', '--squash', '--match-head-commit', head])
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

test('a GraphQL error from gh pr create looks for an open PR before it tries the REST API', async () => {
  const open = { args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }]) }
  const s = setup({ rules: [{ ...NO_PR, once: true }, { args: 'pr create', status: 1, stderr: 'GraphQL: Something went wrong while executing your query. (createPullRequest)\n' }, open] })
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 0, r.text)
  assert.ok(!s.ghCalls().some(c => c[0] === 'api' && c[1] === 'repos/{owner}/{repo}/pulls'))
  assert.match(r.text, /opened #7 through gh pr create, found open after a GraphQL error/)
})

test('--status on a green PR stops on the limit cap instead of reading the queue as empty', async () => {
  const s = setup({ rules: [view('OPEN', [check('ci', 'SUCCESS', 1)]), { args: 'api graphql -F number=7', status: 1, stdout: LIMITED_HEAD(70 * 60), stderr: 'gh: API rate limit exceeded (HTTP 403)\n' }] })
  const r = await s.land(['--status'])
  assert.equal(r.code, 2, r.text)
  assert.match(r.text, /GitHub's API limit is reached until \d\d:\d\d:\d\dZ, past the 65 min this command waits for it/)
  assert.doesNotMatch(r.text, /Every check passed/)
})

const AGAIN = /Run the same command again after \d\d:\d\d UTC\.$/
const limitedRule = (args, extra = {}) => ({ args, once: true, status: 1, stdout: LIMITED_HEAD(2), stderr: 'gh: API rate limit exceeded (HTTP 403)\n', ...extra })

test('a write other than squash or update that meets the limit is not sent again: land stops at once and says what was and was not done', async () => {
  const create = setup({ rules: [NO_PR, limitedRule('pr create'), OPENED] })
  const c = await create.land(['--body-file', create.body])
  assert.equal(c.code, 2, c.text)
  assert.match(c.lines.at(-1), /^Pushed [0-9a-f]{7} to feat\/land\. Opening its pull request met GitHub's API limit, so whether it opened is unknown; nothing else was done\. Run the same command again after \d\d:\d\d UTC\. A second run finds an open pull request for feat\/land and does not open another\.$/)
  assert.equal(create.ghCalls().filter(c => c[1] === 'create').length, 1)
  assert.equal(create.remoteHead('feat/land'), create.git('rev-parse', 'HEAD'))
  const open = { args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't' }]) }
  const edit = setup({ rules: [open, limitedRule('api -X PATCH repos/{owner}/{repo}/pulls/7'), { args: 'api -X PATCH', stdout: '' }, MERGE] })
  const e = await edit.land(['--body-file', edit.body])
  assert.equal(e.code, 2, e.text)
  assert.match(e.lines.at(-1), /^Pushed [0-9a-f]{7} to #7\. The edit of its body met GitHub's API limit, so whether it applied is unknown\. land stopped there\. /)
  assert.match(e.lines.at(-1), AGAIN)
  assert.equal(edit.ghCalls().filter(c => c.includes('PATCH')).length, 1)
  const q = setup()
  const head = q.git('rev-parse', 'HEAD')
  onQueue(q, [RULES(true), queueView('OPEN', null), limitedRule(`api graphql -f id=PR_7 -f head=${head}`), enqueued(q, head)])
  const r = await q.land([], {}, { follow: true })
  assert.equal(r.code, 2, r.text)
  assert.match(r.lines.at(-1), /^#7 is green at [0-9a-f]{7}\. Handing it to the merge queue met GitHub's API limit, so whether it is queued is unknown\. land stopped there\. /)
  assert.equal(q.ghCalls().filter(c => c.includes('id=PR_7')).length, 1)
})

const AUTO_ON = { args: 'pr list', stdout: JSON.stringify([{ number: 7, url: 'https://github.com/o/r/pull/7', title: 't', autoMergeRequest: { mergeMethod: 'SQUASH' } }]) }

test('land pushes before it turns auto-merge off, as main does: a refused push leaves the PR alone, and a limit on turning it off says auto-merge may still be on', async () => {
  const refused = setup({ rules: [AUTO_ON, { args: 'pr merge 7 --disable-auto', stdout: '' }] })
  refused.git('push', '-q', 'origin', 'HEAD:refs/heads/feat/land')
  refused.git('commit', '-q', '--amend', '-m', 'feat(ci): rewritten')
  const no = await refused.land([])
  assert.equal(no.code, 1, no.text)
  assert.match(no.text, /land never force-pushes/)
  assert.ok(!refused.ghCalls().some(c => c.includes('--disable-auto')))
  const s = setup({ rules: [AUTO_ON, limitedRule('pr merge 7 --disable-auto'), { args: 'pr merge 7 --disable-auto', stdout: '' }] })
  const head = s.git('rev-parse', 'HEAD')
  const r = await s.land([])
  assert.equal(r.code, 2, r.text)
  assert.equal(s.remoteHead('feat/land'), head)
  assert.match(r.lines.at(-1), new RegExp(`^Pushed ${head.slice(0, 7)} to #7\\. Turning auto-merge off met GitHub's API limit\\. ${MAY_BE_ON} Or run the same command again after \\d\\d:\\d\\d UTC\\.$`))
  assert.doesNotMatch(r.text, /still ON/)
  assert.equal(s.ghCalls().filter(c => c.includes('--disable-auto')).length, 1)
  const edit = setup({ rules: [AUTO_ON, limitedRule('api -X PATCH repos/{owner}/{repo}/pulls/7'), { args: 'pr merge 7 --disable-auto', stdout: '' }] })
  const e = await edit.land(['--body-file', edit.body])
  assert.equal(e.code, 2, e.text)
  assert.match(e.lines.at(-1), new RegExp(`^Pushed [0-9a-f]{7} to #7\\. ${MAY_BE_ON} The edit of its body met GitHub's API limit`))
  assert.ok(!edit.ghCalls().some(c => c.includes('--disable-auto')))
})

const MAY_BE_ON = 'Auto-merge may still be on for #7: check it with gh pr view 7 --json state,headRefOid,autoMergeRequest before acting, and if it is on, turn it off with gh pr merge 7 --disable-auto\\.'

const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()

test('land pushes the commit it checked, never HEAD: a commit made between the check and the push does not reach origin', async () => {
  const s = setup({ rules: [NO_PR, OPENED, MERGE] })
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
  const s = setup({ rules: [NO_PR, OPENED, MERGE] })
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
  const s = setup({ rules: [NO_PR, OPENED, MERGE] })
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
  const s = setup({ rules: [NO_PR, OPENED, MERGE] })
  s.git('switch', '-q', '--orphan', 'feat/empty')
  const r = await s.land(['--body-file', s.body])
  assert.equal(r.code, 1, r.text)
  assert.match(r.lines.at(-1), /^Could not read the commit HEAD points at/)
  assert.equal(s.ghCalls().length, 0)
  const f = setup({ rules: [{ args: 'pr view feat/land', stdout: JSON.stringify({ number: 7, url: 'https://github.com/o/r/pull/7' }) }] })
  const followed = await f.land(['--follow'], {}, { follow: true })
  assert.equal(followed.code, 1, followed.text)
  assert.match(followed.lines.at(-1), /^gh pr view gave no head commit for #7, so land has none to trust and does not merge it/)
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
  limitFirst(plain, { args: 'pr view 7', once: true, run: `sh ${stranger} ${plain.remote} && node ${join(plain.dir, 'view.mjs')} ${plain.remote} ${join(plain.dir, 'merged')}` })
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
    { args: 'pr create', status: 1, stderr: 'GraphQL: Something went wrong while executing your query. (createPullRequest)\n' },
    limitedRule('pr list', { run: `sh ${script} ${waited.remote}` }),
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
  limitFirst(s, LIMITED('pr merge 7 --squash', 2, { run: `sh ${stranger} ${s.remote}` }))
  const r = await s.land([], {}, { follow: true })
  assert.equal(r.code, 1, r.text)
  assert.match(r.lines.at(-1), /^#7's head is [0-9a-f]{7}, not [0-9a-f]{7}, the commit land checked/)
  assert.equal(s.ghCalls().filter(c => c[0] === 'pr' && c[1] === 'merge').length, 1)
})
