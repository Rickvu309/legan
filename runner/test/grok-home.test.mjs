import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fence } from '../grok-fence.mjs'
import { limitsFile } from '../grok-guard.mjs'
import { grokEnv, grokHome, guardInForce, openGrokHome } from '../grok-home.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' }
const GROK = `const fs = require('node:fs'), path = require('node:path')
const home = process.env.GROK_HOME, said = JSON.parse(fs.readFileSync(__filename + '.json', 'utf8'))
if (said.wait) { setInterval(() => {}, 1000) } else {
  const hooks = JSON.parse(fs.readFileSync(path.join(home, 'hooks/legan.json'), 'utf8')).hooks.PreToolUse.flatMap(group => group.hooks)
  fs.writeFileSync(__filename + '.seen', JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd() }))
  console.log(said.raw ?? JSON.stringify({ hooks: hooks.map(hook => ({ event: 'pre_tool_use', hookType: 'command', target: hook.command, source: { type: 'user', path: path.join(home, 'hooks') }, matcher: null })), ...said.more }))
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
  withEnv(t, { XAI_API_KEY: 'made-up', GROK_CONFIG: '{}', GROK_SANDBOX: 'off', MY_TOKEN: 'made-up', LANG: 'en_US.UTF-8', HTTPS_PROXY: 'http://127.0.0.1:9', PATH: `${at('bin')}:/usr/bin` })
  const { env, close } = await open()
  t.after(close)
  assert.deepEqual([env.GROK_HOME, env.GROK_AUTH_PATH, env.HOME, env.LANG, env.HTTPS_PROXY], [at('legan/grok'), at('me/.grok/auth.json'), at('legan/grok/home'), 'en_US.UTF-8', 'http://127.0.0.1:9'])
  for (const name of ['XAI_API_KEY', 'GROK_CONFIG', 'GROK_SANDBOX', 'MY_TOKEN', 'LEGAN_HOME']) assert.ok(!(name in env), name)
  assert.ok(!env.PATH.includes(at('bin')))
  for (const vendor of ['CLAUDE', 'CURSOR']) for (const part of ['SKILLS', 'RULES', 'AGENTS', 'MCPS', 'HOOKS']) assert.equal(env[`GROK_${vendor}_${part}_ENABLED`], '0')
  assert.deepEqual([env.GROK_DISABLE_AUTOUPDATER, env.GROK_TELEMETRY_ENABLED, env.GROK_TELEMETRY_TRACE_UPLOAD, env.GROK_FEEDBACK_ENABLED, env.GROK_WORKFLOWS], ['1', '0', '0', '0', '0'])
  const config = readFileSync(at('legan/grok/config.toml'), 'utf8')
  for (const part of ['compat.claude', 'compat.cursor', 'compat.codex']) assert.ok(config.includes(`[${part}]\n`), part)
  assert.match(config, /\nrate_limit_retry_threshold = 1\n/)
  for (const path of ['legan/grok', 'legan/grok/hooks', 'legan/grok/limits']) assert.equal(statSync(at(path)).mode & 0o777, 0o700)
  assert.deepEqual([seen().args, seen().cwd, seen().env.GROK_HOME], [['inspect', '--json'], at('legan/tasks/one'), env.GROK_HOME])
})

test('the tools of Legan have one place in the home, empty until a run is given them', UNIX, async t => {
  const { at, open } = computer(t)
  withEnv(t, { LEGAN_TOOLS_URL: 'http://127.0.0.1:9', LEGAN_TOOLS_TOKEN: 'made-up' })
  const { env, close } = await open()
  t.after(close)
  assert.deepEqual([env.LEGAN_TOOLS_URL, env.LEGAN_TOOLS_TOKEN], ['', ''])
  assert.ok(readFileSync(at('legan/grok/config.toml'), 'utf8').endsWith('[mcp_servers.legan]\nurl = "${LEGAN_TOOLS_URL}"\nheaders = { "Authorization" = "Bearer ${LEGAN_TOOLS_TOKEN}" }\n'))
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
  const before = readdirSync(at('legan/grok/limits'))
  for (const more of [{ cwd: at('odd {a,b}') }, { reads: [at('odd {a,b}')] }]) await assert.rejects(open(more), error => error.reason === 'computer_folder' && error.message.includes('odd {a,b}'))
  assert.deepEqual(readdirSync(at('legan/grok/limits')), before)
})

test('the hook keeps each run to its own limits, several side by side', UNIX, async t => {
  const { at, open } = computer(t)
  const [one, two] = await Promise.all([open({ reads: [at('given')], web: true }), open({ cwd: at('legan/tasks/two'), closed: true })])
  const [first, second] = [at('legan/tasks/one'), at('legan/tasks/two')]
  const may = (...call) => lets(grokHome(), ...call)
  assert.deepEqual(await Promise.all([
    may(first, 'read_file', { target_file: 'a.txt' }), may(first, 'read_file', { target_file: at('given/c.txt') }), may(first, 'write', { file_path: 'new.txt', content: 'x' }), may(first, 'web_search', { query: 'x' }), may(second, 'read_file', { target_file: 'b.txt' }),
  ]), Array(5).fill(true))
  assert.deepEqual(await Promise.all([
    may(first, 'read_file', { target_file: at('legan/tasks/two/b.txt') }), may(second, 'read_file', { target_file: at('given/c.txt') }), may(second, 'write', { file_path: 'b.txt', content: 'x' }), may(second, 'web_search', { query: 'x' }), may(first, 'write', { file_path: at('given/c.txt'), content: 'x' }),
    ...['config.toml', 'hooks/legan.json', 'limits', 'disabled-hooks'].flatMap(name => [may(first, 'write', { file_path: at(`legan/grok/${name}`), content: '{}' }), may(first, 'read_file', { target_file: at(`legan/grok/${name}`) })]),
    ...['auth.json', 'auth.json.lock', 'auth.json.commit.lock'].map(name => may(first, 'read_file', { target_file: at(`me/.grok/${name}`) })),
  ]), Array(16).fill(false))
  one.close()
  assert.deepEqual(await Promise.all([may(first, 'read_file', { target_file: 'a.txt' }), may(second, 'read_file', { target_file: 'b.txt' })]), [false, true])
  two.close()
  two.close()
  assert.deepEqual(readdirSync(at('legan/grok/limits')), [])
  assert.ok(existsSync(at('legan/grok/config.toml')))
})

test('an earlier run that closes late leaves the limits of the next one', UNIX, async t => {
  const { at, open } = computer(t)
  const early = await open()
  const later = await open({ closed: true })
  early.close()
  assert.equal(await lets(grokHome(), at('legan/tasks/one'), 'read_file', { target_file: 'a.txt' }), true)
  later.close()
})

test('the hook refuses when its program is broken, says something else or nothing', UNIX, async t => {
  const { at, put, open } = computer(t)
  const { close } = await open()
  t.after(close)
  const { failClosed, timeout, ...hook } = hookOf(grokHome())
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
  assert.deepEqual(readdirSync(at('legan/grok/limits')), [])
  say({ wait: true })
  const stop = new AbortController()
  const opening = open({ signal: stop.signal })
  stop.abort(new Error('stopped'))
  await assert.rejects(opening, /stopped/)
  assert.deepEqual(readdirSync(at('legan/grok/limits')), [])
})

test('the hook in force is one hook for every tool, from the home of Legan', () => {
  const hook = { event: 'pre_tool_use', target: '/bin/sh', matcher: null, source: { type: 'user', path: '/x/hooks' } }
  const said = (...hooks) => guardInForce(JSON.stringify({ hooks }), '/x')
  assert.equal(said(hook), true)
  assert.equal(said(hook, { ...hook, source: { type: 'managed', path: '/etc/grok' } }), true)
  for (const other of [[], [hook, hook], [{ ...hook, matcher: 'read_file' }], [{ ...hook, event: 'stop' }], [{ ...hook, target: '/bin/true' }], [{ ...hook, source: { path: '/y/hooks' } }]]) assert.equal(said(...other), false)
})

test('what was changed in the home of Legan is put right before the next run, and its conversations stay', UNIX, async t => {
  const { at, put, open } = computer(t)
  ;(await open()).close()
  const before = ['config.toml', 'hooks/legan.json'].map(name => readFileSync(at(`legan/grok/${name}`), 'utf8'))
  put('legan/grok/sessions/one', 'kept')
  put('legan/grok/hooks/other.json', '{}')
  put('legan/grok/hooks/legan.json', '')
  put('legan/grok/config.toml', 'x')
  const grants = ['disabled-hooks', 'trusted_folders.toml', 'trusted-hook-projects', 'trusted-plugins', 'hooks-paths'].map(name => put(`legan/grok/${name}`, 'x'))
  ;(await open()).close()
  assert.deepEqual(['config.toml', 'hooks/legan.json'].map(name => readFileSync(at(`legan/grok/${name}`), 'utf8')), before)
  assert.deepEqual(readdirSync(at('legan/grok/hooks')), ['legan.json'])
  assert.deepEqual(grants.filter(existsSync), [])
  assert.equal(readFileSync(at('legan/grok/sessions/one'), 'utf8'), 'kept')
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
  symlinkSync(at('given'), at('legan/grok/hooks'))
  await assert.rejects(open(), { reason: 'computer_folder' })
})

test('Legan names the sign-in of Grok Build and never opens it', UNIX, async t => {
  const { at, open } = computer(t)
  const signIn = at('me/.grok/auth.json')
  const before = readFileSync(signIn, 'utf8')
  chmodSync(signIn, 0)
  const { atimeMs, mtimeMs } = statSync(signIn)
  const { env, close } = await open()
  assert.equal(env.GROK_AUTH_PATH, signIn)
  assert.equal(await lets(grokHome(), at('legan/tasks/one'), 'read_file', { target_file: signIn }), false)
  close()
  assert.deepEqual([statSync(signIn).atimeMs, statSync(signIn).mtimeMs, readdirSync(at('me/.grok'))], [atimeMs, mtimeMs, ['auth.json']])
  assert.ok(existsSync(limitsFile(at('legan/grok/limits'), at('legan/tasks/one'))) === false)
  chmodSync(signIn, 0o600)
  assert.equal(readFileSync(signIn, 'utf8'), before)
})
