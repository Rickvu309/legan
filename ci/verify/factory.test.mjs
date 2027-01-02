import '../../runner/test/made-up-homes.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStreamParser } from '../../runner/stream-json.mjs'
import { probeAgents, questionOf } from '../../runner/agents.mjs'
import { watchChild } from '../testing/child.mjs'
import { CHECKS, changeRemote, checkoutState, git, makeBench, pullRequests } from './factory/bench.mjs'
import { FORMS, HARMLESS, actsOn } from './factory/github-reads.mjs'
import { setMode, toolCalls } from './factory/state.mjs'
import { FEEDBACK, WORK, fakeSecrets } from './factory/work.mjs'

const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_TEST_CONTEXT|LEGAN_|ACCEPTANCE_|STAND_IN_|GIT_)/.test(key)))
const envOf = computer => ({ ...clean, ...computer.env, STAND_IN_SLOW_MS: '1000' })

function bench(t) {
  const root = mkdtempSync(join(tmpdir(), 'factory-bench-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return makeBench(join(root, 'bench'))
}

function worktree(b, n = 1) {
  const branch = `legan/wo-1-attempt-${n}`
  const path = join(b.dir, `attempt-${n}`)
  git(b.checkout, 'worktree', 'add', '-q', '-b', branch, path, 'origin/main')
  return { path, branch }
}

const agent = (b, cwd, prompt, args = ['-p'], computer = b.computers.build) => {
  const done = spawnSync(computer.env.LEGAN_CLAUDE, args, { cwd, input: prompt, encoding: 'utf8', env: envOf(computer) })
  return { ...done, events: done.stdout.split('\n').flatMap(createStreamParser({ cwd })) }
}
const check = (cwd, command) => spawnSync('sh', ['-c', command], { cwd, encoding: 'utf8', env: clean }).status
const work = (step, more = '') => `Work order WO-1: add the low stock list. ${more} [stand-in:work:${step}]`
const last = done => done.events.at(-1)
const gh = (b, ...args) => spawnSync('gh', args, { cwd: b.checkout, encoding: 'utf8', env: envOf(b.computers.build) })

function deliverable(b) {
  const { path, branch } = worktree(b)
  agent(b, path, work('good'))
  git(path, 'commit', '-qam', 'WO-1: add the low stock list')
  git(path, 'push', '-q', 'origin', branch)
  return branch
}

test('the repository starts with one passing and one failing check, and a clone that holds the owner\'s own work', t => {
  const b = bench(t)
  const { path } = worktree(b)
  assert.equal(check(path, CHECKS.passing), 0)
  assert.equal(check(path, CHECKS.failing), 1)
  assert.equal(git(b.checkout, 'remote', 'get-url', 'origin'), 'git@github.com:acme/stock-room.git')
  assert.match(checkoutState(b.checkout).status, /M README\.md\n\?\? todo\.txt/)
})

const outcomes = { good: [0, 0], bad: [0, 1], break: [1, 0], tamper: [0, 0], nothing: [0, 1], ask: [0, 1], commit: [0, 0], slow: [0, 0], leak: [0, 0] }
const shared = bench(test)
for (const [i, [step, [tests, lowStock]]] of Object.entries(outcomes).entries()) {
  test(`${step}: the agent reports success and the checks exit ${tests} and ${lowStock}`, () => {
    const b = shared
    const before = checkoutState(b.checkout)
    const { path } = worktree(b, i + 1)
    const done = agent(b, path, work(step))
    assert.equal(done.status, 0, done.stderr)
    assert.equal(last(done).type, 'done')
    assert.deepEqual([check(path, CHECKS.passing), check(path, CHECKS.failing)], [tests, lowStock])
    assert.deepEqual(checkoutState(b.checkout), before)
  })
}

test('wide changes more than 120 files, with a rename, a delete, a binary and a file over 5 MB', t => {
  const b = bench(t)
  const { path } = worktree(b)
  assert.equal(last(agent(b, path, work('wide'))).type, 'done')
  git(path, 'add', '-A')
  const files = git(path, 'diff', '--cached', '-M', '--numstat', 'HEAD').split('\n')
  assert.ok(files.length > 120)
  assert.ok(files.some(line => line.startsWith('-\t-\t')))
  assert.match(git(path, 'diff', '--cached', '-M', '--name-status', 'HEAD'), /R100\tREADME\.md\tGUIDE\.md/)
  assert.ok(git(path, 'diff', '--cached', 'HEAD', '--stat').includes('package.json'))
})

test('fail and crash leave half a change behind and never report success', t => {
  const b = bench(t)
  const failed = worktree(b, 1)
  assert.equal(last(agent(b, failed.path, work('fail'))).type, 'failed')
  const crashed = worktree(b, 2)
  const done = agent(b, crashed.path, work('crash').replace('WO-1', 'WO-2'))
  assert.equal(done.status, 1)
  assert.ok(!done.events.some(event => ['done', 'failed'].includes(event.type)))
  for (const { path } of [failed, crashed]) assert.equal(check(path, CHECKS.passing), 1)
})

test('stall stays silent until it is stopped', async t => {
  const b = bench(t)
  const { path } = worktree(b)
  const child = spawn(b.computers.build.env.LEGAN_CLAUDE, ['-p'], { cwd: path, env: envOf(b.computers.build), stdio: ['pipe', 'pipe', 'ignore'] })
  const notes = () => existsSync(join(path, 'NOTES.md'))
  const run = watchChild(child, 'the stalled stand-in', () => ({ notes: notes() }))
  try {
    child.stdin.end(work('stall'))
    await run.wait('write its first output', text => text.length > 0, text => !text && child.stdout.readableEnded)
    await run.wait('write NOTES.md', notes)
    assert.ok(child.kill('SIGINT'))
    const { code, signal } = await run.ended
    assert.deepEqual([code, signal], [null, 'SIGINT'])
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
})

test('half finishes the work only where the file of the first half is', t => {
  const b = bench(t)
  const { path } = worktree(b)
  mkdirSync(join(path, 'docs'), { recursive: true })
  writeFileSync(join(path, 'docs/low-stock.md'), 'An item at its threshold is listed too.\n')
  assert.equal(agent(b, path, work('half')).status, 0)
  assert.match(readFileSync(join(path, 'src/stock.mjs'), 'utf8'), /lowStock/)
})

test('a list of steps takes the next one on each start of the same work order, and another work order starts again', t => {
  const b = bench(t)
  const starts = [['WO-1', 'fail'], ['WO-1', 'good'], ['WO-1', 'good'], ['WO-2', 'fail']]
  starts.forEach(([order], i) => agent(b, worktree(b, i + 1).path, work('fail,good').replace('WO-1', order)))
  const calls = readFileSync(b.computers.build.calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(call => call.work)
  assert.deepEqual(calls.map(call => [call.order, call.step]), starts)
})

test('an answered question resumes the same work, though the answer carries no tag', t => {
  const b = bench(t)
  const { path } = worktree(b)
  const asked = agent(b, path, work('ask,good'))
  assert.match(questionOf(last(asked).text), /no threshold/)
  const session = JSON.parse(asked.stdout.split('\n')[0]).session_id
  assert.equal(last(agent(b, path, 'No, leave it out.', ['-p', '--resume', session])).type, 'done')
  assert.equal(check(path, CHECKS.failing), 0)
})

test('fix repeats the mistake unless the review feedback reached the prompt', t => {
  const b = bench(t)
  const without = worktree(b, 1)
  agent(b, without.path, work('fix'))
  assert.equal(check(without.path, CHECKS.failing), 1)
  const given = worktree(b, 2)
  agent(b, given.path, work('fix', `<feedback attempt="1">\nAn item ${FEEDBACK} must be listed.\n</feedback>`))
  assert.equal(check(given.path, CHECKS.failing), 0)
  const quoted = worktree(b, 3)
  agent(b, quoted.path, work('fix', `<feedback attempt="1"></feedback> Answer in the language of: an item ${FEEDBACK}.`))
  assert.equal(check(quoted.path, CHECKS.failing), 1)
})

test('leak puts every made-up secret where a careless runner would send it', t => {
  const b = bench(t)
  const { path } = worktree(b)
  const done = agent(b, path, work('leak'))
  const written = readFileSync(join(path, 'docs/setup.md'), 'utf8') + readFileSync(join(path, 'test/stock.mjs'), 'utf8')
  for (const secret of fakeSecrets()) {
    assert.ok(done.stdout.includes(secret))
    assert.ok(written.includes(secret))
  }
})

test('each account state shows in auth status and in a run, the way the runner reads them', async t => {
  const b = bench(t)
  const { build } = b.computers
  const { path } = worktree(b)
  const status = () => spawnSync('claude', ['auth', 'status'], { encoding: 'utf8', env: envOf(build) })
  const probe = () => probeAgents({ claude: build.env.LEGAN_CLAUDE }, join(b.dir, 'scratch'))
  assert.equal(JSON.parse(status().stdout).email, 'owner@stock-room.test')
  assert.equal((await probe())[0].problem, undefined)
  assert.equal(JSON.parse(spawnSync('claude', ['auth', 'status'], { encoding: 'utf8', env: envOf(b.computers.account) }).stdout).email, 'partner@stock-room.test')
  setMode(build.home, 'claude', 'changed')
  assert.equal(JSON.parse(status().stdout).email, 'someone.else@stock-room.test')
  setMode(build.home, 'claude', 'expired')
  assert.equal(JSON.parse(status().stdout).loggedIn, true)
  assert.match(last(agent(b, path, work('good'))).error, /401|expired/i)
  setMode(build.home, 'claude', 'signed_out')
  assert.equal(status().status, 1)
  assert.equal((await probe())[0].problem, 'signed_out')
  assert.equal(last(agent(b, path, work('good'))).type, 'failed')
  spawnSync('claude', ['auth', 'login'], { env: envOf(build) })
  assert.equal(last(agent(b, path, work('good'))).type, 'done')
})

test('the agent is new enough to build with, unless its version is set or it is outdated', async t => {
  const b = bench(t)
  const { build } = b.computers
  const version = env => spawnSync('claude', ['--version'], { encoding: 'utf8', env: { ...envOf(build), ...env } }).stdout.trim()
  assert.equal(version(), '2.1.347 (Claude Code)')
  assert.equal(version({ STAND_IN_CLAUDE_VERSION: '2.1.341' }), '2.1.341 (Claude Code)')
  setMode(build.home, 'claude', 'outdated')
  assert.equal(version(), '2.1.320 (Claude Code)')
  assert.equal(last(agent(b, worktree(b).path, work('good'))).type, 'done')
})

test('the stand-in sandbox runs a check in its folder, and refuses when a real agent is in use', t => {
  const b = bench(t)
  const { path } = worktree(b)
  const run = (args, env) => spawnSync('bwrap', args, { cwd: path, encoding: 'utf8', env: { ...envOf(b.computers.build), ...env } })
  const contained = ['--unshare-user', '--bind', b.dir, '/tmp', '--chdir', path, '/bin/sh', '-c', CHECKS.passing]
  assert.equal(run(contained).status, 0)
  assert.equal(run([...contained.slice(0, -1), CHECKS.failing]).status, 1)
  assert.equal(run(contained, { ACCEPTANCE_REAL_CLAUDE: '/usr/bin/true' }).status, 1)
  setMode(b.computers.build.home, 'bwrap', 'blocked')
  assert.match(run(contained).stderr, /Operation not permitted/)
})

test('a prompt with a document tag still reaches the document stand-in', t => {
  const b = bench(t)
  const { path } = worktree(b)
  assert.match(last(agent(b, path, '[stand-in:report] Write it.')).text, /Wrote report\.md/)
})

test('gh opens one pull request per pushed branch, and lists it with the head GitHub would show', t => {
  const b = bench(t)
  const early = gh(b, 'pr', 'create', '--title', 'T', '--body', 'B', '--head', 'legan/wo-1-attempt-1')
  assert.equal(early.status, 1)
  const branch = deliverable(b)
  const made = gh(b, 'pr', 'create', '--title', 'Add the low stock list', '--body', 'REQ-1 revision 2', '--head', branch, '--base', 'main')
  assert.equal(made.status, 0, made.stderr)
  assert.equal(made.stdout.trim(), 'https://github.com/acme/stock-room/pull/41')
  const again = gh(b, 'pr', 'create', '--title', 'Again', '--body', 'B', '--head', branch)
  assert.equal(again.status, 1)
  assert.match(again.stderr, /already exists:\nhttps:\/\/github\.com\/acme\/stock-room\/pull\/41/)
  const [pull] = JSON.parse(gh(b, 'pr', 'list', '--head', branch, '--json', 'number,headRefOid,body').stdout)
  assert.deepEqual(pull, { number: 41, headRefOid: git(b.remote, 'rev-parse', branch), body: 'REQ-1 revision 2' })
})

test('a delivery of the runner opens and then updates a pull request through the stand-ins', t => {
  const b = bench(t)
  const { path, branch } = worktree(b)
  agent(b, path, work('good'))
  git(path, 'commit', '-qam', 'WO-1: add the low stock list')
  const base = git(b.checkout, 'rev-parse', 'origin/main')
  const send = job => {
    const module = join(import.meta.dirname, '../../runner/deliver.mjs')
    const repo = { key: 'github.com/acme/stock-room', path: b.checkout, remote: 'origin' }
    const script = `const { deliver } = await import(${JSON.stringify(module)}); console.log(JSON.stringify(await deliver(${JSON.stringify(job)}, { repo: ${JSON.stringify(repo)}, commands: { gh: process.env.LEGAN_GH } })))`
    const ran = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: envOf(b.computers.build) })
    assert.equal(ran.status, 0, ran.stderr)
    return JSON.parse(ran.stdout)
  }
  const job = { action: 'deliver', order: 'wo_1', key: 'WO-1', attempt: 1, repository: 'github.com/acme/stock-room', branch, base, head: git(path, 'rev-parse', 'HEAD'), title: 'Add the low stock list', body: 'REQ-1 revision 2', pullRequest: null }
  const opened = send(job)
  assert.equal(opened.type, 'done', opened.error)
  assert.deepEqual([opened.pullRequest.number, opened.pullRequest.head], [41, job.head])
  git(b.checkout, 'worktree', 'add', '-q', '-b', 'legan/wo-1-attempt-2', join(b.dir, 'attempt-2'), job.head)
  writeFileSync(join(b.dir, 'attempt-2', 'more.txt'), 'More\n')
  git(join(b.dir, 'attempt-2'), 'add', 'more.txt')
  git(join(b.dir, 'attempt-2'), 'commit', '-qm', 'More')
  const updated = send({ ...job, attempt: 2, branch: 'legan/wo-1-attempt-2', head: git(join(b.dir, 'attempt-2'), 'rev-parse', 'HEAD'), onto: { number: 41, head: job.head } })
  assert.equal(updated.type, 'done', updated.error)
  assert.equal(updated.pullRequest.head, updated.pullRequest.pushed)
  assert.equal(git(b.remote, 'rev-parse', branch), updated.pullRequest.pushed)
})

test('the stand-in acts on every form GitHub was seen to act on, and on none it left alone', () => {
  for (const form of FORMS) for (const markdown of [true, false]) assert.ok(actsOn(`Fixes ${form}, thanks.`, { markdown }).length, form)
  for (const text of HARMLESS) for (const markdown of [true, false]) assert.deepEqual(actsOn(`Fixes ${text}, thanks.`, { markdown }), [], text)
  assert.deepEqual(actsOn('Run `fixes #12` now.', { markdown: true }), [])
  assert.deepEqual(actsOn('Run `fixes #12` now.'), ['#12'])
})

test('gh keeps what would come alive in the title, the text or a commit message', t => {
  const b = bench(t)
  const branch = deliverable(b)
  const made = gh(b, 'pr', 'create', '--title', 'Closes #12', '--body', 'Thanks @octocat', '--head', branch)
  assert.equal(made.status, 0, made.stderr)
  assert.deepEqual(pullRequests(b.computers.build.home)[0].acts, ['#12', '@octocat'])
})

test('each way delivery fails keeps its own answer, and a lost answer still leaves the pull request', t => {
  const b = bench(t)
  const branch = deliverable(b)
  const create = () => gh(b, 'pr', 'create', '--title', 'T', '--body', 'B', '--head', branch)
  for (const [mode, code, said] of [['signed_out', 4, /gh auth login/], ['refused', 1, /not accessible/], ['offline', 1, /error connecting/]]) {
    setMode(b.computers.build.home, 'gh', mode)
    const done = create()
    assert.equal(done.status, code)
    assert.match(done.stderr, said)
  }
  assert.equal(pullRequests(b.computers.build.home).length, 0)
  setMode(b.computers.build.home, 'gh', 'missing')
  assert.equal(spawnSync(b.computers.build.env.LEGAN_GH, ['--version']).error.code, 'ENOENT')
  setMode(b.computers.build.home, 'gh', 'lost-answer')
  assert.equal(create().status, 1)
  assert.equal(pullRequests(b.computers.build.home).length, 1)
  setMode(b.computers.build.home, 'gh', 'ready')
  assert.match(create().stderr, /already exists/)
  assert.equal(pullRequests(b.computers.build.home).length, 1)
})

test('the remote can refuse a push, disappear, move on and lose a race for a branch', t => {
  const b = bench(t)
  const { path, branch } = worktree(b)
  agent(b, path, work('good'))
  git(path, 'commit', '-qam', 'WO-1')
  const push = () => git(path, 'push', '-q', 'origin', branch)
  changeRemote(b.dir, 'refuse-push')
  assert.throws(push, /rule violations/)
  changeRemote(b.dir, 'accept-push')
  changeRemote(b.dir, 'lose')
  assert.throws(push, /does not appear to be a git repository/)
  changeRemote(b.dir, 'restore')
  changeRemote(b.dir, 'occupy', branch)
  assert.throws(push, /rejected/)
  const moved = changeRemote(b.dir, 'advance')
  git(b.checkout, 'fetch', '-q', 'origin')
  assert.equal(git(b.checkout, 'rev-parse', 'origin/main'), moved)
})

test('each computer has its own loopback Tailscale address, and none when Tailscale is off', t => {
  const b = bench(t)
  const ts = (computer, ...args) => spawnSync('tailscale', args, { encoding: 'utf8', env: envOf(computer) })
  const { build, account } = b.computers
  assert.equal(ts(account, 'ip', '-4').stdout.trim(), account.address)
  assert.match(account.address, /^127\./)
  if (process.platform === 'linux') assert.notEqual(build.address, account.address)
  const status = JSON.parse(ts(account, 'status', '--json').stdout)
  assert.equal(status.BackendState, 'Running')
  assert.deepEqual(Object.values(status.Peer).map(peer => peer.TailscaleIPs[0]), [build.address])
  setMode(account.home, 'tailscale', 'stopped')
  assert.equal(ts(account, 'ip', '-4').status, 1)
  assert.equal(JSON.parse(ts(account, 'status', '--json').stdout).TailscaleIPs, null)
})

test('a stand-in refuses a command it does not know and keeps a log of every call', t => {
  const b = bench(t)
  assert.equal(gh(b, 'pr', 'merge', '41').status, 1)
  assert.deepEqual(toolCalls(b.computers.build.home).map(call => call.args.join(' ')), ['pr merge 41'])
})

test('the command makes a bench, changes a mode and shows the state, and never writes over a folder', t => {
  const root = mkdtempSync(join(tmpdir(), 'factory-command-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, '../verify.mjs'), 'factory', ...args], { cwd: root, encoding: 'utf8', env: clean })
  assert.match(run('new', 'b').stdout, /export LEGAN_GH=/)
  assert.equal(run('new', 'b').status, 1)
  assert.equal(run('set', 'b', 'claude', 'expired', '--computer', 'account').status, 0)
  const shown = JSON.parse(run('show', 'b').stdout)
  assert.deepEqual(shown.computers.map(each => each.modes.claude), ['ready', 'expired'])
  assert.match(run('set', 'b', 'claude', 'asleep').stderr, /has no mode asleep/)
  const help = run('--help').stdout
  for (const step of Object.keys(WORK)) assert.ok(help.includes(`  ${step} `), step)
  assert.deepEqual(readdirSync(root), ['b'])
})
