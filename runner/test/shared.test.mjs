import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createApi } from '../api.mjs'
import { claimFolder } from '../place.mjs'
import { repo } from '../repos.mjs'
import { contained, sandboxProblem } from '../sandbox.mjs'
import { sharedCode, sharedHome, sharedProblem, sharedTools } from '../shared.mjs'
import { sharedInstallDoor, sharedSourceDoor } from '../shared-network.mjs'
import { keepPassed, triedOn } from '../tried.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { repository } from './git-fixture.mjs'
import { setup, withEnv } from './harness.mjs'

const FIRST = 'a'.repeat(64)
const SECOND = 'b'.repeat(64)
const BUILD = { agent: 'codex', source: 'src-one', job: { action: 'build', shared: { starter: FIRST } } }
const CHOICE = { agent: 'codex', address: 'http://127.0.0.1:8030' }
const LINUX = { skip: process.platform !== 'linux' }
const SANDBOX = { skip: LINUX.skip || (await sandboxProblem() ? 'needs a sandbox: Linux bubblewrap' : false) }

test('a shared computer refuses work outside its shared-run rules', () => {
  const check = (run, options) => sharedProblem(run, { platform: 'linux', mode: 'shared', source: CHOICE, version: '0.180.0', ...options })?.reason ?? null
  assert.equal(check(BUILD), null)
  assert.equal(check({ job: { action: 'checks', shared: BUILD.job.shared, online: false, install: false } }), null)
  assert.equal(check({ job: { action: 'deliver', shared: BUILD.job.shared, requestedBy: 'A Worker' } }), null)
  for (const action of ['test', 'compare', 'feedback', 'issues', 'chat', 'document']) assert.equal(check({ ...BUILD, job: { ...BUILD.job, action } }), 'shared_work')
  for (const over of [{ online: true }, { install: true }, { shown: { checks: [{ online: true }] } }]) {
    assert.equal(check({ job: { ...BUILD.job, action: 'checks', online: false, install: false, ...over } }), 'shared_work')
  }
  for (const run of [
    { ...BUILD, signIn: 'account' }, { ...BUILD, hub: {} }, { ...BUILD, source: null }, { ...BUILD, agent: 'grok' },
    { ...BUILD, job: { ...BUILD.job, proxy: {} } },
  ]) assert.equal(check(run), 'shared_account')
  assert.equal(check({ ...BUILD, agent: 'claude' }, { source: { ...CHOICE, agent: 'claude' } }), 'shared_agent')
  assert.equal(check({ ...BUILD, agent: 'claude' }, { source: { ...CHOICE, agent: 'claude' }, version: '2.1.358' }), null)
  assert.equal(check({ ...BUILD, resumeSessionId: 'session' }), 'shared_session')
  assert.equal(check({ ...BUILD, job: { action: 'build' } }), 'shared_scope')
  assert.equal(check({ ...BUILD, job: { ...BUILD.job, shared: { starter: '../a' } } }), 'shared_scope')
  assert.equal(check(BUILD, { platform: 'win32' }), 'shared_platform')
  assert.equal(check(BUILD, { platform: 'darwin' }), 'shared_platform')
  assert.equal(check(BUILD, { blocked: 'sandbox unavailable' }), 'shared_sandbox')
  assert.equal(check(BUILD, { mode: 'personal' }), 'shared_scope')
  assert.equal(check({}), 'shared_work')
})

function computer(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'legan-shared-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const folder = (...parts) => {
    const path = join(root, ...parts)
    mkdirSync(path, { recursive: true })
    return path
  }
  const personal = folder('personal')
  const home = folder('personal', 'runner')
  withEnv(t, { HOME: personal, LEGAN_HOME: home, SHARED_TEST_VALUE: 'allowed', OTHER_TEST_VALUE: 'private', OPENAI_API_KEY: 'made-up-personal-key' })
  return { folder, personal, home }
}

test('each starter has its own home and the runner keeps its state to itself', SANDBOX, t => {
  const machine = computer(t)
  const marker = (path, text) => {
    const at = join(machine.personal, path)
    mkdirSync(dirname(at), { recursive: true })
    writeFileSync(at, text)
    return at
  }
  for (const path of ['AGENTS.md', 'CLAUDE.md', '.codex/config.toml', '.claude/settings.json', '.codex/skills/personal/SKILL.md', '.gitconfig']) {
    marker(path, 'personal marker')
  }
  const hidden = ['runner.json', 'runner.log', 'runner-runs/journal.json', 'work/first/out/build.log'].map(path => marker(`runner/${path}`, 'runner marker'))
  const run = (scope, command, words = []) => {
    const folder = machine.folder(scope, 'code')
    const temp = machine.folder(scope, 'tmp')
    const ownHome = sharedHome({ home: machine.home }, scope)
    const start = contained(command, { folder, temp, ownHome, words, names: ['SHARED_TEST_VALUE'], shared: true })
    const result = spawnSync(start.file, start.args, { cwd: start.cwd, env: start.env, encoding: 'utf8' })
    assert.equal(result.status, 0, result.error?.message ?? result.stderr)
    return ownHome
  }
  const first = run(FIRST, 'set -eu; test ! -f "$HOME/AGENTS.md"; printf first > "$HOME/marker"; mkdir -p "$CODEX_HOME/sessions"; printf session > "$CODEX_HOME/sessions/mine"; test "$SHARED_TEST_VALUE" = allowed; test -z "${OTHER_TEST_VALUE-}${OPENAI_API_KEY-}"')
  const second = run(SECOND, 'set -eu; test ! -e "$HOME/marker"; test ! -e "$CODEX_HOME/sessions/mine"; test ! -e "$CLAUDE_CONFIG_DIR/settings.json"; for path do test ! -e "$path"; done; printf second > "$HOME/marker"', [first, machine.personal, ...hidden])
  run(FIRST, 'set -eu; test "$(cat "$HOME/marker")" = first; test "$(cat "$CODEX_HOME/sessions/mine")" = session')
  assert.deepEqual([readFileSync(join(first, 'marker'), 'utf8'), readFileSync(join(second, 'marker'), 'utf8')], ['first', 'second'])
})

test('shared commands see a synthetic computer and a read-only system', SANDBOX, t => {
  const machine = computer(t)
  const folder = machine.folder('code')
  const temp = machine.folder('scratch')
  const runtime = machine.folder('runtime')
  const ownHome = sharedHome({ home: machine.home }, FIRST)
  const task = contained('set -eu; test "$(hostname)" = legan; test "$(wc -l < /etc/passwd)" -eq 1; test "$(wc -l < /etc/group)" -eq 1; test "$(cut -d: -f1,5,6 /etc/passwd)" = "legan:Legan:/run/legan-home"; test ! -r /proc/self/mountinfo; ! touch /legan-new-file 2>/dev/null; ! touch "$1/new-program" 2>/dev/null; touch done', { folder, temp, ownHome, reads: [runtime], words: [runtime], shared: true })
  const result = spawnSync(task.file, task.args, { cwd: task.cwd, env: task.env, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(readFileSync(join(folder, 'done'), 'utf8'), '')
})

test('concurrent shared builds keep their processes, temporary files and doors apart', SANDBOX, async t => {
  const machine = computer(t)
  const temp = machine.folder('first', 'tmp')
  const model = await sharedSourceDoor(CHOICE.address, temp)
  t.after(model.close)
  const install = await sharedInstallDoor(temp)
  t.after(install.close)
  const start = (starter, command, scratch, words = []) => contained(command, { folder: machine.folder(starter, 'work'), temp: scratch, ownHome: sharedHome({ home: machine.home }, starter), shared: true, nested: true, words })
  const first = start(FIRST, 'set -eu; test -S /tmp/legan-model.sock; test -S /tmp/legan-install.sock; touch /tmp/first-file; echo ready; read -r done', temp, ['first-shared-process'])
  const child = spawn(first.file, first.args, { cwd: first.cwd, env: first.env, stdio: ['pipe', 'pipe', 'pipe'] })
  const exit = once(child, 'exit')
  t.after(() => { child.stdin.end(); child.kill() })
  const [ready] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) })
  assert.equal(ready.toString().trim(), 'ready')
  const second = start(SECOND, 'set -eu; test ! -e /tmp/first-file; test ! -S /tmp/legan-model.sock; test ! -S /tmp/legan-install.sock; test ! -e "$1/first-file"; ! ps ax -o args | grep -q "[f]irst-shared-process"', machine.folder('second', 'tmp'), [temp])
  const result = spawnSync(second.file, second.args, { cwd: second.cwd, env: second.env, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  child.stdin.end('done\n')
  assert.equal((await exit)[0], 0)
})

test('a shared tool folder is separate from every registered repository', LINUX, t => {
  const machine = computer(t)
  const parent = machine.folder('repos')
  const repo = machine.folder('repos', 'registered')
  const nested = machine.folder('repos', 'registered', 'nested')
  const tools = machine.folder('tools')
  const link = join(tools, 'link')
  symlinkSync(repo, link)
  for (const path of [parent, repo, nested, link]) assert.throws(() => sharedTools([path], [repo]), { reason: 'shared_tools' })
  assert.deepEqual(sharedTools([machine.folder('runtime')], [repo]), [join(machine.folder('runtime'))])
})

test('only the starter and repository that saved a build can use its commit on a shared computer', t => {
  const machine = computer(t)
  const commit = 'f'.repeat(40)
  const repo = 'github.com/example/one'
  const code = sharedCode({ home: machine.home }, FIRST, repo)
  const second = sharedCode({ home: machine.home }, SECOND, repo)
  assert.throws(() => code.require(commit), { reason: 'shared_code' })
  code.keep(commit)
  assert.doesNotThrow(() => code.require(commit))
  assert.throws(() => second.require(commit), { reason: 'shared_code' })
  assert.throws(() => sharedCode({ home: machine.home }, FIRST, 'github.com/example/two').require(commit), { reason: 'shared_code' })
})

test('each starter keeps its own packages and install home for an order', LINUX, async t => {
  const machine = computer(t)
  const work = machine.folder('personal', 'runner', 'work')
  const claim = (id, starter) => claimFolder({ repository: 'repo', order: 'same', ...(starter && { shared: { starter } }) }, { id, home: { work }, repo: { install: 'install' }, signal: new AbortController().signal, log() {} })
  const own = await claim('personal')
  const first = await claim('first', FIRST)
  mkdirSync(first.kept)
  writeFileSync(join(first.kept, 'install-home'), 'first')
  const second = await claim('second', SECOND)
  mkdirSync(second.kept)
  writeFileSync(join(second.kept, 'install-home'), 'second')
  assert.equal(new Set([own.kept, first.kept, second.kept]).size, 3)
  await first.release(true)
  const again = await claim('again', FIRST)
  assert.equal(again.kept, first.kept)
  assert.deepEqual([readFileSync(join(again.kept, 'install-home'), 'utf8'), readFileSync(join(second.kept, 'install-home'), 'utf8')], ['first', 'second'])
  await Promise.all([again.release(true), second.release(true), own.release(true)])
})

test('a passed try is reused by its own starter and by the computer that works for one person', t => {
  const machine = computer(t)
  const work = machine.folder('personal', 'runner', 'work')
  const context = { home: { work }, repo: { key: 'repo', checks: [{ command: 'test -f answer' }] }, log() {} }
  const commit = 'a'.repeat(40)
  const checks = [{ status: 'passed' }]
  const first = { ...context, shared: FIRST }
  const second = { ...context, shared: SECOND }
  keepPassed(context, commit, checks)
  assert.deepEqual(triedOn(context, commit), ['passed'])
  assert.deepEqual(triedOn(first, commit), [])
  keepPassed(first, commit, checks)
  assert.deepEqual(triedOn(first, commit), ['passed'])
  assert.deepEqual(triedOn(second, commit), [])
})

test('two shared builds use the default install and keep their files apart', SANDBOX, async t => {
  const fixture = await setup(t, { backend: { me: { sources: true } } })
  fixture.commands.codex = fakeAgent(fixture.programs, 'shared-codex', String.raw`
if (process.argv.includes('--version')) { console.log('codex-cli 0.180.0'); process.exit(0) }
const fs = require('node:fs')
if (process.argv.includes('sandbox')) {
  const inside = /"([^"]+\/inside\.txt)"/.exec(process.argv.at(-1))
  if (inside) fs.writeFileSync(inside[1], 'legan')
  process.exit(0)
}
if (!process.argv.includes('exec')) process.exit(0)
const path = require('node:path')
const assert = require('node:assert/strict')
let prompt = ''
process.stdin.on('data', chunk => prompt += chunk).on('end', () => {
  const first = prompt.includes('first starter')
  const marker = path.join(process.env.HOME, 'my-file')
  assert.equal(fs.existsSync(marker), false)
  assert.equal(fs.existsSync('deps/starter'), false)
  assert.equal(fs.readFileSync('deps/installed', 'utf8'), 'installed')
  fs.writeFileSync(marker, first ? 'first' : 'second')
  fs.writeFileSync('deps/starter', first ? 'first' : 'second')
  fs.writeFileSync('change.txt', first ? 'first' : 'second')
  const events = [{ type: 'thread.started', thread_id: 'b5a0c2d4-0000-4000-8000-000000000001' }, { type: 'item.completed', item: { id: 'say', type: 'agent_message', text: 'Done.' } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1, cached_input_tokens: 0 } }]
  for (const event of events) console.log(JSON.stringify(event))
})`)
  fixture.home.writeSources({ 'src-one': { ...CHOICE, name: 'Local', protocol: 'openai-responses' } })
  const { folder, key } = repository(fixture.dir, 'shared', { '.gitignore': 'deps/\n' })
  const messages = []
  const install = 'mkdir deps && printf installed > deps/installed && printf installed > "$HOME/installed"'
  assert.equal(await repo(fixture.home, ['add', folder, '--install', install, '--check', 'test -f change.txt && test ! -e deps/starter'], line => messages.push(line)), 0, messages.join('\n'))
  const api = createApi(fixture.config)
  let mode = 'shared'
  let allowed = true
  fixture.start({ api: { ...api, poll: async (...args) => ({ ...await api.poll(...args), ...(mode && { computerMode: mode }) }), factoryAccess: async () => ({ allowed }) } })
  const job = (starter, attempt, extra = {}) => ({ action: 'build', repository: key, order: 'same-order', key: 'WO-1', attempt, shared: { starter }, ...extra })
  const run = async (work, prompt = 'Run the build.', extra = {}) => {
    const queued = fixture.backend.queueRun({ folder: 'shared-order', prompt, agent: 'codex', source: 'src-one', work, ...extra })
    await fixture.backend.settled(queued.id, 25_000)
    const events = fixture.backend.events(queued.id)
    return { event: events.at(-1), events }
  }
  const a = await run(job(FIRST, 1), 'Build for the first starter.')
  assert.equal(a.event.type, 'done', JSON.stringify(a.events))
  mode = null
  const b = await run(job(SECOND, 2), 'Build for the second starter.')
  assert.equal(b.event.type, 'done', JSON.stringify(b.events))
  assert.ok(a.events.some(event => event.label === 'Installing the packages'))
  assert.ok(b.events.some(event => event.label === 'Installing the packages'))
  assert.deepEqual([a.event.evidence.checks[0].status, b.event.evidence.checks[0].status], ['passed', 'passed'])
  const denied = await run(job(SECOND, 3, { from: a.event.evidence.head }))
  assert.equal(denied.event.reason, 'shared_code', JSON.stringify(denied.events))
  const noScope = await run(job(undefined, 4, { shared: undefined }))
  assert.equal(noScope.event.reason, 'shared_scope')
  allowed = false
  assert.equal((await run(job(SECOND, 5))).event.reason, 'factory_access_lost')
  mode = 'personal'
  assert.equal((await run(job(SECOND, 6))).event.reason, 'shared_scope')
  assert.throws(() => readFileSync(join(fixture.home.home, 'shared-homes', SECOND, 'my-file')), { code: 'ENOENT' })
})
