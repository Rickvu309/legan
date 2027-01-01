import assert from 'node:assert/strict'
import { ChildProcess, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildArgs, localAgent } from '../agents.mjs'
import { legan } from '../home.mjs'
import { startAgent } from '../proxy-agent.mjs'
import { SYSTEM, everyBuildReads } from '../reach.mjs'
import { repo, reportRepos } from '../repos.mjs'
import { contained } from '../sandbox.mjs'
import { checkAgain } from '../work.mjs'
import { FIX, UNIX, builder } from './builder.mjs'
import { fakeAgent, fakeCodex, lentCodex } from './fake-agents.mjs'
import { repository, run } from './git-fixture.mjs'
import { withEnv } from './harness.mjs'

const LINUX = { skip: process.platform !== 'linux' && 'The system folders of Linux' }
const FOLDER = /can read the folder this repository is in.* Move the repository to your home folder/
const STORE = /can read the folder with this repository’s Git data.* Clone the repository into your home folder/

function place(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-place-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const add = async (...args) => {
    const lines = []
    const code = await repo(home, ['add', ...args], line => lines.push(line))
    return { code, text: lines.join('\n') }
  }
  const folder = name => { mkdirSync(join(dir, name), { recursive: true }); return join(dir, name) }
  const refused = async (args, why) => {
    const before = home.readRepos()
    const { code, text } = await add(...args)
    assert.equal(code, 1, text)
    assert.match(text, why)
    assert.ok(!text.includes(dir), 'the sentence names no folder')
    assert.ok(text.length <= 300, 'Legan shows it whole')
    assert.deepEqual(home.readRepos(), before)
  }
  return { dir, home, add, folder, refused }
}

function likeSystem(t, folder) {
  SYSTEM.push(folder)
  t.after(() => { SYSTEM.splice(SYSTEM.indexOf(folder), 1) })
}

test('Codex starts with the same limits on this computer’s account and on another computer’s', UNIX, async t => {
  const { dir, home, folder } = place(t)
  withEnv(t, { HOME: dir, CODEX_HOME: folder('codex-home') })
  const said = join(dir, 'argv.json')
  const codex = fakeAgent(dir, 'codex', `const fs = require('node:fs')
${lentCodex()}fs.writeFileSync(${JSON.stringify(said)}, JSON.stringify(process.argv.slice(2)))`)
  const work = folder('work')
  symlinkSync(work, join(dir, 'link'))
  const cwd = join(dir, 'link')
  const { signal } = new AbortController()
  const ofLent = /^(?:agents\.enabled|features\.multi_agent|skills\.config)=/
  const started = () => {
    const args = JSON.parse(readFileSync(said, 'utf8'))
    rmSync(said)
    const own = /^(?:default_permissions|permissions\.\w+\.filesystem|shell_environment_policy\.(?:inherit|include_only)|developer_instructions)/
    const limits = args.filter((arg, at) => ![own, ofLent].some(one => one.test(arg === '-c' ? args[at + 1] : arg)))
    return { only: args.filter(arg => ofLent.test(arg)), limits: limits.map(arg => arg.replace(/^permissions\.\w+\./, 'permissions.')).sort() }
  }
  const same = { agent: 'codex', model: 'gpt-6.3-astra', prompt: 'Build', signal }
  await localAgent({ commands: { codex }, sandboxed: true, killGraceMs: 200, onKept() {} })({ ...same, cwd, onLine() {}, onStderr() {} })
  const { only: own, limits: local } = started()
  assert.deepEqual(own, ['skills.config=[]'])
  const lent = await startAgent({ ...same, work: cwd, home, commands: { codex }, stallMs: 1000, graceMs: 200, onKept() {} })
  await lent.exited
  const { only, limits } = started()
  assert.deepEqual(only.sort(), ['agents.enabled=false', 'features.multi_agent=false', 'skills.config=[]'])
  assert.deepEqual(limits, local)
  for (const wanted of ['web_search="disabled"', 'features.apps=false', 'features.plugins=false', 'features.hooks=false', 'notify=[]', 'skills.include_instructions=false', `shell_environment_policy.set.GIT_CONFIG_GLOBAL=${JSON.stringify(devNull)}`, `projects={${JSON.stringify(work)}={"trust_level"="untrusted"}}`]) assert.ok(local.includes(wanted), wanted)
})

test('every folder that the sandbox or Codex opens by itself counts as one that builds can read', LINUX, () => {
  const { args } = contained('true', { folder: tmpdir(), temp: tmpdir(), ownHome: tmpdir() })
  const opened = args.flatMap((arg, at) => arg === '--ro-bind' ? [args[at + 1]] : arg === '--symlink' ? [realpathSync(args[at + 2])] : [])
  const [, files] = /filesystem=(\{.*\})$/.exec(buildArgs({ agent: 'codex', commands: true, folder: '/work' }).find(arg => /\.filesystem=/.test(arg)))
  const byCodex = [...files.matchAll(/"(\/[^"]*)"="read"/g)].map(([, path]) => path)
  assert.ok(opened.length > 2 && byCodex.length > 1)
  for (const path of [...opened, ...byCodex]) assert.equal(everyBuildReads(join(path, 'app')), true, path)
  for (const path of ['/home/ada/app', '/root/app', '/workspace', '/workspaces/app', '/srv/app', '/data/app', '/optional/app']) assert.equal(everyBuildReads(path), false, path)
})

test('on a Mac a repository lives in a home folder or on another disk', UNIX, t => {
  const { platform } = process
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }))
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  for (const path of ['/Users/ada/app', '/Volumes/Work/app', '/private/tmp/app', '/private/var/folders/x/app']) assert.equal(everyBuildReads(path), false, path)
  for (const path of ['/opt/app', '/opt/homebrew/app', '/usr/local/src/app', '/srv/app', '/Library/app', '/private/etc/app']) assert.equal(everyBuildReads(path), true, path)
})

test('a repository in a system folder is refused, also through a link from the home folder', LINUX, async t => {
  const { dir, folder, add, refused } = place(t)
  const system = folder('system')
  const { folder: own } = repository(system)
  symlinkSync(own, join(dir, 'app'))
  assert.equal((await add(own)).code, 0)
  likeSystem(t, system)
  await refused([own], FOLDER)
  await refused([join(dir, 'app')], FOLDER)
})

test('Git data that builds can read is refused: of a linked worktree, linked objects, and borrowed objects', LINUX, async t => {
  const { dir, folder, add, refused } = place(t)
  const system = folder('system')
  const { folder: main, bare } = repository(system, 'store')
  const worktree = join(dir, 'worktree')
  run(main, 'worktree', 'add', '-q', '-b', 'side', worktree)
  const linked = repository(dir, 'linked').folder
  renameSync(join(linked, '.git/objects'), join(system, 'objects'))
  symlinkSync(join(system, 'objects'), join(linked, '.git/objects'))
  const borrowing = repository(dir, 'borrowing').folder
  writeFileSync(join(borrowing, '.git/objects/info/alternates'), `${join(bare, 'objects')}\n`)
  const packs = repository(dir, 'packs').folder
  renameSync(join(packs, '.git/objects/pack'), join(system, 'pack'))
  symlinkSync(join(system, 'pack'), join(packs, '.git/objects/pack'))
  const quoted = repository(dir, 'quoted').folder
  renameSync(repository(system, 'lender').bare, join(system, 'the "lender"\tkept'))
  writeFileSync(join(quoted, '.git/objects/info/alternates'), `${JSON.stringify(join(system, 'the "lender"\tkept', 'objects'))}\n`)
  const all = [worktree, linked, borrowing, packs, quoted]
  for (const path of all) assert.equal((await add(path)).code, 0, path)
  likeSystem(t, system)
  for (const path of all) await refused([path], STORE)
})

test('a report looks up each Git store once and the next report notices a move into a tool folder', UNIX, async t => {
  const { dir, home, folder, add } = place(t)
  const tools = folder('tools')
  const first = repository(dir, 'first')
  const second = repository(dir, 'second')
  for (const { folder: path } of [first, second]) assert.equal((await add(path, '--tools', tools)).code, 0)

  const spawn = t.mock.method(ChildProcess.prototype, 'spawn')
  const lookups = () => spawn.mock.calls.filter(({ arguments: [options] }) => options.args.includes('count-objects')).length
  assert.deepEqual((await reportRepos(home)).map(repo => repo.problem), [undefined, undefined])
  assert.equal(lookups(), 2)

  const moved = join(tools, 'second')
  renameSync(second.folder, moved)
  symlinkSync(moved, second.folder)
  const problems = Object.fromEntries((await reportRepos(home)).map(repo => [repo.key, repo.problem]))
  assert.match(problems[first.key], /could read git\.example\.com\/acme\/second/)
  assert.match(problems[second.key], FOLDER)
  assert.equal(lookups(), 4)
})

test('a repository in a folder opened with --tools is refused, whichever of the two comes first', UNIX, async t => {
  const { dir, home, folder, add, refused } = place(t)
  const shelf = folder('shelf')
  const inside = repository(shelf, 'inside')
  const outside = repository(dir, 'outside')
  await refused([inside.folder, '--tools', shelf], FOLDER)
  await refused([inside.folder, '--tools', join(inside.folder, '.git/hooks')], STORE)

  assert.equal((await add(outside.folder, '--tools', shelf)).code, 0)
  await refused([inside.folder], FOLDER)
  home.writeRepos([])
  assert.equal((await add(inside.folder)).code, 0)
  await refused([outside.folder, '--tools', shelf], /could read git\.example\.com\/acme\/inside in a folder you opened with --tools/)
  assert.equal((await add(outside.folder, '--tools', folder('sdk'))).code, 0, 'another tool folder is fine')

  home.writeRepos(home.readRepos().map(saved => saved.key === outside.key ? { ...saved, tools: [shelf] } : saved))
  const problems = Object.fromEntries((await reportRepos(home)).map(({ key, problem }) => [key, problem]))
  assert.match(problems[outside.key], /could read git\.example\.com\/acme\/inside/)
  assert.equal(problems[inside.key], undefined)
  home.secrets = () => ['ACME/Inside']
  const [{ key, problem }, ...others] = await reportRepos(home)
  assert.deepEqual([key, others], [outside.key, []])
  assert.match(problem, /could read another repository in a folder/)
})

test('a repository in a tool folder that every build may read is refused', UNIX, async t => {
  const { dir, folder, add, refused } = place(t)
  withEnv(t, { HOME: dir })
  const { folder: own } = repository(folder('.pyenv'), 'app')
  await refused([own], FOLDER)
  assert.equal((await add(repository(folder('code'), 'other').folder)).code, 0)
})

test('a saved repository that is now where builds can read it is reported, and no copy of it is made', LINUX, async t => {
  const b = await builder(t, { checks: ['true'] })
  const system = join(b.dir, 'system')
  mkdirSync(system)
  renameSync(b.folder, join(system, 'app'))
  symlinkSync(join(system, 'app'), b.folder)
  const [{ problem: none }] = await reportRepos(b.home)
  assert.equal(none, undefined)
  likeSystem(t, realpathSync(system))
  const [{ problem }] = await reportRepos(b.home)
  assert.match(problem, FOLDER)
  const ran = join(b.dir, 'ran')
  const failed = await b.last(b.order(`fs.writeFileSync(${JSON.stringify(ran)}, '')`))
  assert.deepEqual([failed.type, failed.reason, failed.error], ['failed', 'repo_unsupported', problem])
  assert.equal(existsSync(ran), false)
  assert.deepEqual(existsSync(b.home.work) ? readdirSync(b.home.work) : [], [])
})

test('the checks of a repository that is now where builds can read it are not tried', LINUX, async t => {
  const b = await builder(t, { install: 'touch ../../ran', checks: ['touch ../../ran'] })
  const system = join(b.dir, 'system')
  mkdirSync(system)
  renameSync(b.folder, join(system, 'app'))
  symlinkSync(join(system, 'app'), b.folder)
  const tried = () => b.last(b.order('', { action: 'checks', order: null, key: null, attempt: null, commit: null, install: true, online: true }))
  assert.equal((await tried()).type, 'done', 'an ordinary folder is fine')
  rmSync(join(b.home.work, 'ran'))
  likeSystem(t, realpathSync(system))
  const failed = await tried()
  assert.deepEqual([failed.type, failed.reason], ['failed', 'repo_unsupported'])
  assert.match(failed.error, FOLDER)
  assert.equal(existsSync(join(b.home.work, 'ran')), false)
})

test('a press runs nothing in a repository that is now where builds can read it', LINUX, async t => {
  const b = await builder(t, { checks: ['touch ../../ran'] })
  b.home.writeRepos(b.home.readRepos().map(repo => ({ ...repo, checks: repo.checks.map(check => ({ ...check, online: true })) })))
  const { evidence } = await b.last(b.order(FIX))
  const system = join(b.dir, 'system')
  mkdirSync(system)
  renameSync(b.folder, join(system, 'app'))
  symlinkSync(join(system, 'app'), b.folder)
  const pressed = () => b.last(b.order('', { action: 'checks', commit: evidence.head, install: false, online: true, shown: { checks: [{ command: 'touch ../../ran', online: true }], install: null } }))
  assert.equal((await pressed()).type, 'done', 'an ordinary folder is fine')
  rmSync(join(b.home.work, 'ran'))
  likeSystem(t, realpathSync(system))
  const failed = await pressed()
  assert.deepEqual([failed.type, failed.reason], ['failed', 'repo_unsupported'])
  assert.match(failed.error, FOLDER)
  assert.equal(existsSync(join(b.home.work, 'ran')), false)
})

test('a repository beside the program of Codex is not built with it, and is built with another agent', UNIX, async t => {
  const b = await builder(t, { checks: ['true'] })
  withEnv(t, { CLAUDE_CONFIG_DIR: join(tmpdir(), 'legan-no-settings') })
  b.commands.codex = fakeCodex(b.dir)
  await b.runner.close()
  b.start()
  const failed = await b.last(b.order('Fix it', {}, { agent: 'codex' }))
  assert.deepEqual([failed.type, failed.reason], ['failed', 'repo_unsupported'])
  assert.match(failed.error, /the folder that Codex is installed in, and this repository or its Git data is there/)
  const elsewhere = await b.last(b.order('Fix it', { proxy: { machine: 'mach_x', address: '127.0.0.1:9', grant: `lgg_${'a'.repeat(43)}` } }, { agent: 'codex' }))
  assert.notEqual(elsewhere.reason, 'repo_unsupported', 'the Codex of another computer reads nothing here')
  assert.equal((await b.last(b.order(FIX))).type, 'done')
})

test('a repository is refused while Git doesn’t say where its data is, its own or that of another repository', UNIX, async t => {
  const { dir, home, folder, add, refused } = place(t)
  const [first, second] = ['first', 'second'].map(name => repository(dir, name))
  const sdk = folder('sdk')
  assert.equal((await add(second.folder)).code, 0)
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const silent = (command, name) => fakeAgent(folder('bin'), 'git', `const args = process.argv.slice(2)
if (args.includes(${JSON.stringify(command)}) && process.cwd().endsWith(${JSON.stringify(`/${name}`)}) && !args.includes('--show-toplevel')) process.exit(1)
process.exitCode = require('node:child_process').spawnSync(${JSON.stringify(real)}, args, { stdio: 'inherit' }).status`)
  const { PATH } = process.env
  withEnv(t, { PATH: `${folder('bin')}:${PATH}` })
  for (const command of ['count-objects', 'rev-parse']) {
    silent(command, 'first')
    await refused([first.folder], /Git didn’t say where this repository keeps its data/)
    silent(command, 'second')
    await refused([first.folder, '--tools', sdk], /Git didn’t say where git\.example\.com\/acme\/second keeps its data/)
    assert.equal((await add(first.folder)).code, 0, 'without a tool folder the other one doesn’t matter')
    home.writeRepos(home.readRepos().filter(({ key }) => key === second.key))
  }
})

test('a saved repository that is no longer one doesn’t stand in the way of another', UNIX, async t => {
  const { dir, folder, add } = place(t)
  const [first, second] = ['first', 'second'].map(name => repository(dir, name))
  const sdk = folder('sdk')
  assert.equal((await add(second.folder)).code, 0)
  rmSync(join(second.folder, '.git'), { recursive: true })
  const cwd = process.cwd()
  t.after(() => process.chdir(cwd))
  process.chdir(dir)
  const { code, text } = await add(first.folder, '--tools', sdk)
  assert.equal(code, 0, text)
})

test('the checks of a build don’t run again where builds can read the repository', LINUX, async t => {
  const { dir, folder } = place(t)
  const source = repository(folder('system'))
  likeSystem(t, join(dir, 'system'))
  await assert.rejects(checkAgain({ job: { repository: source.key } }, { repo: { key: source.key, path: source.folder }, repos: [] }), { reason: 'repo_unsupported', message: FOLDER })
})
