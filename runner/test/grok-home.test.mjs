import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fence } from '../grok-fence.mjs'
import { PROVEN, grokEnv, grokHome, guardInForce, openGrokHome, versionProblem } from '../grok-home.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' }
const GROK = `const fs = require('node:fs'), path = require('node:path')
const home = process.env.GROK_HOME, said = JSON.parse(fs.readFileSync(__filename + '.json', 'utf8'))
if (said.wait) { setInterval(() => {}, 1000) } else {
  const hooks = JSON.parse(fs.readFileSync(path.join(home, 'hooks/legan.json'), 'utf8')).hooks.PreToolUse.flatMap(group => group.hooks)
  fs.writeFileSync(__filename + '.seen', JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd() }))
  console.log(said.raw ?? JSON.stringify({ grokVersion: '1.0.121', hooks: hooks.map(hook => ({ event: 'pre_tool_use', hookType: 'command', target: hook.command, source: { type: 'user', path: path.join(home, 'hooks') }, matcher: null })), ...said.more }))
}`

function computer(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-grok-home-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = path => join(dir, path)
  const put = (path, text = 'made up') => { mkdirSync(join(at(path), '..'), { recursive: true }); writeFileSync(at(path), text); return at(path) }
  for (const path of ['legan/tasks/one/a.txt', 'legan/tasks/two/b.txt', 'given/c.txt', 'me/.grok/auth.json', 'bin/x']) put(path)
  const command = fakeAgent(at('bin'), 'grok', GROK)
  const say = said => writeFileSync(`${command}.json`, JSON.stringify(said))
  say({})
  withEnv(t, { HOME: at('me'), LEGAN_HOME: at('legan'), GROK_HOME: undefined, GROK_AUTH_PATH: undefined })
  for (const name of ['GROK_HOME', 'GROK_AUTH_PATH']) delete process.env[name]
  const open = more => openGrokHome({ command, cwd: at('legan/tasks/one'), ...more })
  return { dir, at, put, command, say, open, seen: () => JSON.parse(readFileSync(`${command}.seen`, 'utf8')) }
}

const records = at => ['runs', 'conversations'].flatMap(name => { try { return readdirSync(at(`legan/grok/${name}`)).map(one => `${name}/${one}`) } catch { return [] } })
const [TALK, OTHER] = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b']
const hookOf = home => JSON.parse(readFileSync(join(home, 'hooks/legan.json'), 'utf8')).hooks.PreToolUse[0].hooks[0]
const event = (cwd, tool, input) => JSON.stringify({ hookEventName: 'pre_tool_use', cwd, toolName: tool, tool_name: tool, toolInput: input, tool_input: input, toolInputTruncated: false })
const ask = ({ command, args }, input) => new Promise(done => {
  const child = spawn(command, args, { env: {}, stdio: ['pipe', 'pipe', 'pipe'] })
  let [stdout, stderr] = ['', '']
  child.stdout.on('data', text => { stdout += text })
  child.stderr.on('data', text => { stderr += text })
  child.stdin.on('error', () => {})
  child.on('close', code => done({ code, stdout, stderr }))
  child.stdin.end(input)
})
const lets = async (home, cwd, tool, input) => { const { code, stdout } = await ask(hookOf(home), event(cwd, tool, input)); return code === 0 && stdout === '{"decision":"allow"}' }

test('a run of Grok Build gets a home of Legan’s own and an environment built from nothing', UNIX, async t => {
  const { at, open, seen } = computer(t)
  withEnv(t, { XAI_API_KEY: 'made-up', GROK_CONFIG: '{}', GROK_SANDBOX: 'off', GROK_EXTERNAL_OTEL: '1', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9', OTEL_LOG_USER_PROMPTS: '1', MY_TOKEN: 'made-up', LANG: 'en_US.UTF-8', HTTPS_PROXY: 'http://127.0.0.1:9', PATH: `${at('bin')}:/usr/bin` })
  const { env, close } = await open()
  t.after(close)
  assert.deepEqual([env.GROK_HOME, env.GROK_AUTH_PATH, env.HOME, env.LANG, env.HTTPS_PROXY], [env.GROK_HOME, at('me/.grok/auth.json'), join(env.GROK_HOME, 'home'), 'en_US.UTF-8', 'http://127.0.0.1:9'])
  assert.equal(join(env.GROK_HOME, '..'), at('legan/grok/runs'))
  assert.deepEqual([env.TMPDIR, statSync(env.TMPDIR).mode & 0o777], [join(env.GROK_HOME, 'tmp'), 0o700])
  for (const name of ['XAI_API_KEY', 'GROK_CONFIG', 'GROK_SANDBOX', 'MY_TOKEN', 'LEGAN_HOME']) assert.ok(!(name in env), name)
  assert.ok(!env.PATH.includes(at('bin')))
  assert.deepEqual([env.GROK_EXTERNAL_OTEL, Object.keys(env).filter(name => name.startsWith('OTEL_'))], ['0', []])
  for (const vendor of ['CLAUDE', 'CURSOR']) for (const part of ['SKILLS', 'RULES', 'AGENTS', 'MCPS', 'HOOKS']) assert.equal(env[`GROK_${vendor}_${part}_ENABLED`], '0')
  assert.deepEqual([env.GROK_DISABLE_AUTOUPDATER, env.GROK_TELEMETRY_ENABLED, env.GROK_TELEMETRY_TRACE_UPLOAD, env.GROK_FEEDBACK_ENABLED, env.GROK_WORKFLOWS], ['1', '0', '0', '0', '0'])
  const config = readFileSync(join(env.GROK_HOME, 'config.toml'), 'utf8')
  for (const part of ['compat.claude', 'compat.cursor', 'compat.codex']) assert.ok(config.includes(`[${part}]\n`), part)
  assert.match(config, /\nrate_limit_retry_threshold = 1\n/)
  for (const path of [grokHome(), join(env.GROK_HOME, '..'), env.GROK_HOME, join(env.GROK_HOME, 'hooks')]) assert.equal(statSync(path).mode & 0o777, 0o700)
  assert.deepEqual([seen().args, seen().cwd, seen().env.GROK_HOME], [['inspect', '--json'], at('legan/tasks/one'), env.GROK_HOME])
})

test('the tools of Legan have one place in the home, empty until a run is given them', UNIX, async t => {
  const { open } = computer(t)
  withEnv(t, { LEGAN_TOOLS_URL: 'http://127.0.0.1:9', LEGAN_TOOLS_TOKEN: 'made-up' })
  const { env, close } = await open()
  t.after(close)
  assert.deepEqual([env.LEGAN_TOOLS_URL, env.LEGAN_TOOLS_TOKEN], ['', ''])
  assert.ok(readFileSync(join(env.GROK_HOME, 'config.toml'), 'utf8').endsWith('[mcp_servers.legan]\nurl = "${LEGAN_TOOLS_URL}"\nheaders = { "Authorization" = "Bearer ${LEGAN_TOOLS_TOKEN}" }\n'))
})

test('a proxy of this computer is kept, and what runs on the computer itself goes around it', UNIX, () => {
  const names = ['NO_PROXY', 'no_proxy']
  const around = env => names.map(name => grokEnv('/x', env)[name])
  assert.deepEqual(around({}), [undefined, undefined])
  for (const name of ['HTTPS_PROXY', 'http_proxy', 'ALL_PROXY']) {
    assert.equal(grokEnv('/x', { [name]: 'http://127.0.0.1:9' })[name], 'http://127.0.0.1:9')
    assert.deepEqual(around({ [name]: 'http://127.0.0.1:9' }), Array(2).fill('127.0.0.1,localhost'), name)
  }
  assert.deepEqual(around({ HTTPS_PROXY: 'x', NO_PROXY: 'one.example' }), Array(2).fill('one.example,127.0.0.1,localhost'))
  assert.deepEqual(around({ HTTPS_PROXY: 'x', NO_PROXY: 'one.example', no_proxy: 'two.example,localhost' }), Array(2).fill('one.example,two.example,localhost,127.0.0.1'))
  assert.deepEqual(around({ HTTPS_PROXY: 'x', no_proxy: '*' }), ['*', '*'])
})

test('a run also starts with rules for its own folder and its given places', UNIX, async t => {
  const { at, open } = computer(t)
  const [one, two] = [at('legan/tasks/one'), at('legan/tasks/two')]
  const flags = places => fence(places).flatMap(rule => ['--deny', rule])
  const opened = [await open({ reads: [at('given')] }), await open({ cwd: two, closed: true })]
  for (const { close } of opened) close()
  assert.deepEqual(opened[0].args, flags({ read: [one, at('given')], write: [one] }))
  assert.deepEqual(opened[1].args, flags({ read: [two], write: [] }))
  withEnv(t, { GROK_AUTH_PATH: at('given/keys/auth.json') })
  const { args, close } = await open({ reads: [at('given')] })
  close()
  assert.deepEqual(args, flags({ read: [one, at('given')], write: [one], never: [at('given/keys/auth.json')] }))
  mkdirSync(at('odd {a,b}'))
  for (const more of [{ cwd: at('odd {a,b}') }, { reads: [at('odd {a,b}')] }]) await assert.rejects(open(more), error => error.reason === 'computer_folder' && error.message.includes('odd {a,b}'))
  assert.deepEqual(records(at), [])
})

test('the hook keeps each run to its own limits, several side by side, also in one folder', UNIX, async t => {
  const { at, open } = computer(t)
  const [first, second] = [at('legan/tasks/one'), at('legan/tasks/two')]
  const runs = await Promise.all([open({ reads: [at('given')], web: true }), open({ cwd: second, closed: true }), open({ closed: true })])
  const [one, two, three] = runs.map(({ env }) => (...call) => lets(env.GROK_HOME, ...call))
  assert.equal(new Set(runs.map(({ env }) => env.GROK_HOME)).size, 3)
  assert.deepEqual(await Promise.all([
    one(first, 'read_file', { target_file: 'a.txt' }), one(first, 'read_file', { target_file: at('given/c.txt') }), one(first, 'write', { file_path: 'new.txt', content: 'x' }), one(first, 'web_search', { query: 'x' }), two(second, 'read_file', { target_file: 'b.txt' }), three(first, 'read_file', { target_file: 'a.txt' }),
  ]), Array(6).fill(true))
  const homes = runs.flatMap(({ env }) => ['config.toml', 'hooks/legan.json', 'limits.json', 'disabled-hooks', 'tmp/a'].map(name => join(env.GROK_HOME, name)))
  const no = await Promise.all([
    one(first, 'read_file', { target_file: at('legan/tasks/two/b.txt') }), one(second, 'read_file', { target_file: 'b.txt' }), two(second, 'read_file', { target_file: at('given/c.txt') }), two(second, 'write', { file_path: 'b.txt', content: 'x' }), two(second, 'web_search', { query: 'x' }), one(first, 'write', { file_path: at('given/c.txt'), content: 'x' }), three(first, 'write', { file_path: 'a.txt', content: 'x' }),
    ...homes.flatMap(name => [one(first, 'write', { file_path: name, content: '{}' }), one(first, 'read_file', { target_file: name })]),
    ...['auth.json', 'auth.json.lock', 'auth.json.commit.lock'].map(name => one(first, 'read_file', { target_file: at(`me/.grok/${name}`) })),
  ])
  assert.deepEqual(no.filter(Boolean), [])
  const [hook] = runs.map(({ env }) => hookOf(env.GROK_HOME))
  const call = event(first, 'read_file', { target_file: 'a.txt' })
  assert.equal((await ask(hook, call)).stdout, '{"decision":"allow"}')
  runs[0].close()
  runs[0].close()
  assert.notEqual((await ask(hook, call)).stdout, '{"decision":"allow"}')
  assert.equal(await two(second, 'read_file', { target_file: 'b.txt' }), true)
  for (const { close } of runs) close()
  assert.deepEqual(records(at), [])
})

test('a run without a conversation leaves nothing, and a conversation keeps its records and nothing else', UNIX, async t => {
  const { at, open } = computer(t)
  const fill = home => { for (const name of ['sessions/one/history', 'logs/one', 'docs/one', 'models_cache.json', 'tmp/one', 'home/one']) { mkdirSync(join(home, name, '..'), { recursive: true }); writeFileSync(join(home, name), 'made up') } }
  const [build, talk] = [await open(), await open({ conversation: TALK })]
  for (const { env, close } of [build, talk]) { fill(env.GROK_HOME); close() }
  assert.deepEqual(records(at), [`conversations/${TALK}`])
  assert.deepEqual(readdirSync(talk.env.GROK_HOME), ['sessions'])
  const [again, other] = [await open({ conversation: TALK }), await open({ conversation: OTHER })]
  assert.equal(readFileSync(join(again.env.GROK_HOME, 'sessions/one/history'), 'utf8'), 'made up')
  assert.equal(existsSync(join(other.env.GROK_HOME, 'sessions')), false)
  for (const { close } of [again, other]) close()
  assert.deepEqual([records(at), readdirSync(at('legan/grok/used'))], [[`conversations/${TALK}`], [TALK]])
  for (const conversation of ['', '..', 'a/b', '/tmp', 'a b', '.', null, 4, 'talk-1', TALK.toUpperCase(), `${TALK}0`, `${TALK}\n`]) await assert.rejects(open({ conversation }), /conversation/, String(conversation))
})

test('what an ended Legan left of its runs goes at the next start, and the homes of a running one stay', UNIX, async t => {
  const { at, put, open } = computer(t)
  const ended = spawn(process.execPath, ['-e', ''])
  await new Promise(done => ended.on('close', done))
  for (const name of [`${ended.pid}-a`, `${process.ppid}-b`, 'odd']) put(`legan/grok/runs/${name}/sessions/one`)
  ;(await open()).close()
  assert.deepEqual(records(at).sort(), [`runs/${process.ppid}-b`, 'runs/odd'].sort())
})

test('an earlier run that closes late leaves the home of the next one', UNIX, async t => {
  const { at, open } = computer(t)
  const early = await open({ conversation: TALK })
  const later = await open({ conversation: TALK, closed: true })
  early.close()
  assert.equal(await lets(later.env.GROK_HOME, at('legan/tasks/one'), 'read_file', { target_file: 'a.txt' }), true)
  later.close()
  assert.deepEqual(records(at), [])
})

test('only a version that was proven starts, and no other can take its place on the way', UNIX, async t => {
  const { at, open, say } = computer(t)
  assert.equal(PROVEN[0], '1.0.121')
  const { env, close } = await open()
  close()
  assert.deepEqual([env.GROK_REQUIRED_MINIMUM_VERSION, env.GROK_REQUIRED_MAXIMUM_VERSION], ['1.0.121', '1.0.121'])
  assert.deepEqual(['1.0.121', '1.0.120', '0.9.300', '1.0.122', '2.0.0', '1.0.121-beta', '', undefined, 4].map(versionProblem), [null, 'outdated', 'outdated', 'unchecked', 'unchecked', 'unchecked', 'missing', 'missing', 'missing'])
  const wrong = { '1.0.120': ['agent_outdated', /^Grok Build 1\.0\.120 is too old .* Update it/], '1.0.122': ['sandbox_unavailable', /^Legan hasn’t checked Grok Build 1\.0\.122 yet, .* Update Legan .* or choose another agent\.$/] }
  for (const [grokVersion, [reason, words]] of Object.entries(wrong)) {
    say({ more: { grokVersion } })
    await assert.rejects(open(), error => error.reason === reason && words.test(error.message), grokVersion)
  }
  say({ more: { grokVersion: null } })
  await assert.rejects(open(), { reason: 'sandbox_unavailable' })
  assert.deepEqual(records(at), [])
})

test('the hook refuses when its program is broken, says something else or nothing', UNIX, async t => {
  const { at, put, open } = computer(t)
  const { env, close } = await open()
  t.after(close)
  const { failClosed, timeout, ...hook } = hookOf(env.GROK_HOME)
  assert.equal(failClosed, true)
  assert.ok(timeout > 0 && timeout <= 10)
  const call = event(at('legan/tasks/one'), 'read_file', { target_file: 'a.txt' })
  assert.equal((await ask(hook, call)).stdout, '{"decision":"allow"}')
  const kinds = {
    'is empty': '', 'says nothing': 'process.exit(0)', 'says words': 'console.log("fine")', 'says something unknown': 'console.log(\'{"decision":"maybe"}\')', 'has no opinion': 'console.log(\'{"decision":"defer"}\')', 'would ask': 'console.log(\'{"decision":"ask"}\')',
    'says more than yes': 'console.log(\'{"decision":"allow"}\'); console.log(1)', 'says half': 'process.stdout.write(\'{"decision":\')', 'fails after a yes': 'console.log(\'{"decision":"allow"}\'); process.exitCode = 1', 'throws': 'throw new Error("no")', 'does not parse': '(', 'is killed': 'process.kill(process.pid, "SIGKILL")',
    'is killed after a yes': 'console.log(\'{"decision":"allow"}\'); process.kill(process.pid, "SIGKILL")',
  }
  await Promise.all(Object.entries(kinds).map(async ([name, code], place) => {
    const args = hook.args.toSpliced(4, 1, put(`broken/${place}.mjs`, code))
    assert.equal((await ask({ ...hook, args }, call)).code, 2, name)
  }))
  for (const at of [3, 4]) assert.equal((await ask({ ...hook, args: hook.args.toSpliced(at, 1, '/not/there') }, call)).code, 2, 'is gone')
})

test('nothing starts when the program leaves the hook of Legan out', UNIX, async t => {
  const { at, open, say } = computer(t)
  const leftOut = [{ raw: '' }, { raw: 'null' }, { raw: '{}' }, { raw: 'words' }, { more: { hooks: [] } }, { more: { hookLoadErrors: ['x'] } }, { more: { permissions: { enforced: [{ setting: 'nonManagedHooks', enabled: false }] } } }]
  for (const said of leftOut) {
    say(said)
    await assert.rejects(open(), error => error.reason === 'sandbox_unavailable' && error.message.startsWith('Legan can’t keep Grok Build inside'), JSON.stringify(said))
  }
  await assert.rejects(open({ command: at('bin/not-there') }), { reason: 'sandbox_unavailable' })
  assert.deepEqual(records(at), [])
  say({ wait: true })
  const stop = new AbortController()
  const opening = open({ signal: stop.signal })
  stop.abort(new Error('stopped'))
  await assert.rejects(opening, /stopped/)
  assert.deepEqual(records(at), [])
})

test('the hook in force is one hook for every tool, from the home of Legan', () => {
  const hook = { event: 'pre_tool_use', target: '/bin/sh', matcher: null, source: { type: 'user', path: '/x/hooks' } }
  const said = (...hooks) => guardInForce(JSON.stringify({ hooks }), '/x')
  assert.equal(said(hook), true)
  assert.equal(said(hook, { ...hook, source: { type: 'managed', path: '/etc/grok' } }), true)
  for (const other of [[], [hook, hook], [{ ...hook, matcher: 'read_file' }], [{ ...hook, event: 'stop' }], [{ ...hook, target: '/bin/true' }], [{ ...hook, source: { path: '/y/hooks' } }]]) assert.equal(said(...other), false)
})

test('what was left in the home of a conversation beside its records is gone before the next run', UNIX, async t => {
  const { put, open } = computer(t)
  const files = home => ['config.toml', 'hooks/legan.json'].map(name => readFileSync(join(home, name), 'utf8'))
  const first = await open({ conversation: TALK })
  const before = files(first.env.GROK_HOME)
  first.close()
  const inside = name => `legan/grok/conversations/${TALK}/${name}`
  put(inside('sessions/one'), 'kept')
  const left = ['hooks/other.json', 'hooks/legan.json', 'config.toml', 'disabled-hooks', 'trusted_folders.toml', 'trusted-hook-projects', 'trusted-plugins', 'hooks-paths', 'requirements.toml', 'managed_config.toml', 'skills/a/SKILL.md', 'AGENTS.md', 'home/.gitconfig'].map(name => put(inside(name), 'x'))
  const { env, close } = await open({ conversation: TALK })
  assert.deepEqual(files(env.GROK_HOME), before)
  assert.deepEqual(readdirSync(join(env.GROK_HOME, 'hooks')), ['legan.json'])
  assert.deepEqual(left.filter(existsSync).map(path => path.slice(env.GROK_HOME.length + 1)), ['hooks/legan.json', 'config.toml'])
  assert.equal(readFileSync(join(env.GROK_HOME, 'sessions/one'), 'utf8'), 'kept')
  close()
})

test('no work starts in a folder with a sign-in, or in a home that is a link', UNIX, async t => {
  const { at, open, put } = computer(t)
  for (const cwd of [at('me'), at('me/.grok'), at('.')]) await assert.rejects(open({ cwd }), { reason: 'computer_folder' }, cwd)
  put('legan/tasks/one/deep/auth.json')
  withEnv(t, { GROK_AUTH_PATH: at('legan/tasks/one/deep/auth.json') })
  await assert.rejects(open(), { reason: 'computer_folder' })
  withEnv(t, { GROK_AUTH_PATH: at('me/.grok/auth.json'), GROK_HOME: homedir() })
  await assert.rejects(open(), { reason: 'account_folder' })
  withEnv(t, { GROK_HOME: at('me/.grok') })
  mkdirSync(at('legan/grok'))
  symlinkSync(at('given'), at('legan/grok/runs'))
  await assert.rejects(open(), { reason: 'computer_folder' })
  mkdirSync(at('legan/grok/conversations'))
  symlinkSync(at('given'), at(`legan/grok/conversations/${TALK}`))
  await assert.rejects(open({ conversation: TALK }), { reason: 'computer_folder' })
  assert.deepEqual(readdirSync(at('given')), ['c.txt'])
})

test('Legan names the sign-in of Grok Build and never opens it', UNIX, async t => {
  const { at, open } = computer(t)
  const signIn = at('me/.grok/auth.json')
  const before = readFileSync(signIn, 'utf8')
  chmodSync(signIn, 0)
  const { atimeMs, mtimeMs } = statSync(signIn)
  const { env, close } = await open()
  assert.equal(env.GROK_AUTH_PATH, signIn)
  assert.equal(await lets(env.GROK_HOME, at('legan/tasks/one'), 'read_file', { target_file: signIn }), false)
  close()
  assert.deepEqual([statSync(signIn).atimeMs, statSync(signIn).mtimeMs, readdirSync(at('me/.grok'))], [atimeMs, mtimeMs, ['auth.json']])
  chmodSync(signIn, 0o600)
  assert.equal(readFileSync(signIn, 'utf8'), before)
})
