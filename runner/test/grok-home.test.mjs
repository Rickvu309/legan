import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fence } from '../grok-fence.mjs'
import { grokEnv, grokHome, guardInForce, openGrokHome, removeUnused } from '../grok-home.mjs'
import { PROVEN, versionProblem } from '../grok-versions.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { eventually, withEnv } from './harness.mjs'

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
  assert.deepEqual([env.GROK_TURN_SUMMARY, env.GROK_TITLE_REFRESH, env.GROK_SESSION_RECAP, env.GROK_REMOTE_FETCH, env.GROK_STORAGE_MODE, env.GROK_SESSION_REGISTRY, env.GROK_AUTH_EARLY_INVALIDATION_SECS], ['0', '0', '0', '0', 'local', '0', '0'])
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
  assert.ok(readFileSync(join(env.GROK_HOME, 'config.toml'), 'utf8').endsWith('[mcp_servers.legan]\nurl = "${LEGAN_TOOLS_URL}"\nheaders = { "Authorization" = "Bearer ${LEGAN_TOOLS_TOKEN}" }\nstartup_timeout_sec = 15\ntool_timeout_sec = 60\n'))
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
  assert.deepEqual(opened.map(({ folder, reads, home, temp }) => ({ folder, reads, home, temp })), opened.map(({ env }, i) => ({ folder: [one, two][i], reads: i ? [] : [at('given')], home: env.GROK_HOME, temp: env.TMPDIR })))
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
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  t.after(() => other.kill())
  await new Promise((done, failed) => other.on('spawn', done).on('error', failed))
  for (const name of [`${ended.pid}-a`, `${other.pid}-b`, 'odd']) put(`legan/grok/runs/${name}/sessions/one`)
  ;(await open()).close()
  assert.deepEqual(records(at).sort(), [`runs/${other.pid}-b`, 'runs/odd'].sort())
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
  assert.deepEqual(PROVEN, ['1.0.121', '1.0.122'])
  const { env, close } = await open()
  close()
  assert.deepEqual([env.GROK_REQUIRED_MINIMUM_VERSION, env.GROK_REQUIRED_MAXIMUM_VERSION], ['1.0.121', '1.0.121'])
  assert.deepEqual(['1.0.121', '1.0.122', '1.0.120', '0.9.300', '1.0.900', '2.0.0', '1.0.121-beta', '', undefined, 4].map(versionProblem), [null, null, 'outdated', 'outdated', 'unchecked', 'unchecked', 'unchecked', 'missing', 'missing', 'missing'])
  const wrong = { '1.0.120': ['agent_outdated', /^Grok Build 1\.0\.120 is too old for Legan to keep it .* Update it .* 1\.0\.121 or newer, then start the work again\.$/], '1.0.900-beta': ['sandbox_unavailable', /^Legan hasn’t checked Grok Build 1\.0\.900-beta yet, so the work didn’t start\. Update Legan on this computer, or choose another agent\.$/] }
  for (const [grokVersion, [reason, words]] of Object.entries(wrong)) {
    say({ more: { grokVersion } })
    await assert.rejects(open(), error => error.reason === reason && words.test(error.message), grokVersion)
  }
  say({ more: { grokVersion: '1.0.122' } })
  const second = await open({ prove: () => assert.fail('This version is known.') })
  second.close()
  assert.deepEqual([second.env.GROK_REQUIRED_MINIMUM_VERSION, second.env.GROK_REQUIRED_MAXIMUM_VERSION], ['1.0.122', '1.0.122'])
  say({ more: { grokVersion: '1.0.120', hooks: [] } })
  await assert.rejects(open(), { reason: 'agent_outdated' })
  say({ more: { grokVersion: null } })
  await assert.rejects(open(), { reason: 'sandbox_unavailable' })
  assert.deepEqual(records(at), [])
})

const NEWER = { more: { grokVersion: '1.0.900' } }
const kept = at => { try { return JSON.parse(readFileSync(at('legan/grok/checked.json'), 'utf8')) } catch { return null } }

test('Legan checks a new version of Grok Build before the first work with it, and only once', UNIX, async t => {
  const { at, open, say, command } = computer(t)
  say(NEWER)
  const asked = []
  let holds
  const prove = file => { asked.push(file); return new Promise(done => { holds = () => done([]) }) }
  const opening = [open({ prove }), open({ prove, cwd: at('legan/tasks/two') })]
  await eventually(() => holds, 'the check')
  await new Promise(done => setTimeout(done, 300))
  holds()
  for (const { env, close } of await Promise.all(opening)) {
    assert.deepEqual([env.GROK_REQUIRED_MINIMUM_VERSION, env.GROK_REQUIRED_MAXIMUM_VERSION], ['1.0.900', '1.0.900'])
    close()
  }
  assert.deepEqual(asked, [command])
  assert.deepEqual([kept(at).version, statSync(at('legan/grok/checked.json')).mode & 0o777], ['1.0.900', 0o600])
  const never = () => assert.fail('It was checked before.')
  ;(await open({ prove: never })).close()
  const again = async () => { const before = asked.length; const opened = open({ prove: file => { asked.push(file); return [] } }); (await opened).close(); return asked.length - before }
  writeFileSync(command, `${readFileSync(command, 'utf8')}\n`)
  assert.equal(await again(), 1, 'another file')
  say({ more: { grokVersion: '1.0.901' } })
  assert.equal(await again(), 1, 'another version')
  writeFileSync(at('legan/grok/checked.json'), JSON.stringify({ ...kept(at), by: '0.0.1' }))
  assert.equal(await again(), 1, 'another Legan')
  for (const broken of ['', '{', 'null', '[]', '{}']) {
    writeFileSync(at('legan/grok/checked.json'), broken)
    assert.equal(await again(), 1, broken)
  }
  assert.equal(await again(), 0)
})

test('a new version that Legan could not confirm does not start, and one whose check did not finish is checked again', UNIX, async t => {
  const { at, open, say, command } = computer(t)
  say(NEWER)
  let times = 0
  const fails = async () => { times++; throw new Error('no answer') }
  for (let i = 0; i < 2; i++) await assert.rejects(open({ prove: fails }), error => error.reason === 'sandbox_unavailable' && /^Legan couldn’t finish its check of Grok Build 1\.0\.900 .* the work didn’t start\. Start it again/.test(error.message))
  assert.deepEqual([times, kept(at)], [2, null])
  const open1 = async () => { times++; return ['hook: beside'] }
  for (let i = 0; i < 2; i++) await assert.rejects(open({ prove: open1 }), error => error.reason === 'sandbox_unavailable' && /^Legan couldn’t confirm on this computer that Grok Build 1\.0\.900 stays in the folder .* the work didn’t start\. Choose another agent/.test(error.message) && !error.message.includes('beside'))
  assert.deepEqual([times, kept(at)], [3, null])
  assert.deepEqual(records(at), [])
  writeFileSync(command, `${readFileSync(command, 'utf8')}\n`)
  ;(await open({ prove: async () => [] })).close()
  say({})
  ;(await open({ prove: open1 })).close()
  say({ more: { grokVersion: '1.0.120' } })
  await assert.rejects(open({ prove: open1 }), { reason: 'agent_outdated' })
  assert.equal(times, 3)
})

test('a new version that Legan could not confirm is checked again after some hours', UNIX, async t => {
  const { open, say } = computer(t)
  say(NEWER)
  let times = 0
  const prove = async () => ++times === 1 ? ['hook: own'] : []
  const refused = { reason: 'sandbox_unavailable' }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await assert.rejects(open({ prove }), refused)
  t.mock.timers.tick(5 * 60 * 60 * 1000)
  await assert.rejects(open({ prove }), refused)
  assert.equal(times, 1)
  t.mock.timers.tick(60 * 60 * 1000)
  ;(await open({ prove })).close()
  assert.equal(times, 2)
})

test('the check of a version goes on while a run waits for it, and ends with the last one', UNIX, async t => {
  const { at, open, say } = computer(t)
  say(NEWER)
  const [one, two] = [new AbortController(), new AbortController()]
  let given
  const prove = (_, { signal }) => { given = signal; return new Promise((_done, failed) => { signal.addEventListener('abort', () => failed(signal.reason)) }) }
  const opening = [open({ prove, signal: one.signal }), open({ prove, cwd: at('legan/tasks/two'), signal: two.signal })].map(run => run.then(() => 'opened', error => error.message))
  await eventually(() => given, 'the check')
  await new Promise(done => setTimeout(done, 300))
  one.abort(new Error('first stopped'))
  assert.equal(await opening[0], 'first stopped')
  assert.equal(given.aborted, false)
  two.abort(new Error('second stopped'))
  assert.equal(await opening[1], 'second stopped')
  assert.equal(given.aborted, true)
  assert.deepEqual([records(at), kept(at)], [[], null])
})

test('a version that is being checked starts for its check, and only then', UNIX, async t => {
  const { at, open, say } = computer(t)
  say(NEWER)
  const { env, close } = await open({ checking: true, prove: () => assert.fail('It is being checked.') })
  close()
  assert.deepEqual([env.GROK_REQUIRED_MAXIMUM_VERSION, kept(at)], ['1.0.900', null])
  say({ more: { grokVersion: '1.0.120' } })
  await assert.rejects(open({ checking: true }), { reason: 'agent_outdated' })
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
  const changed = '{"decision":"allow","hookSpecificOutput":{"hookEventName":"PreToolUse","updatedInput":{"target_file":"b.txt"}}}'
  const says = (text, after = '') => `process.stdout.write(${JSON.stringify(text)}); ${after}`
  const args = (place, code) => hook.args.toSpliced(4, 1, put(`broken/${place}.mjs`, code))
  assert.deepEqual(await ask({ ...hook, args: args('changed', says(changed)) }, call), { code: 0, stdout: changed, stderr: '' })
  const wrong = {
    'half of it': says(changed.slice(0, -1)), 'two answers': says(`${changed}\n${changed}`), 'two on a line': says(changed + changed), 'a yes behind it': says(`${changed}{"decision":"allow"}`), 'words behind it': says(`${changed} fine`), 'words before it': says(`fine ${changed}`),
    'fails after it': says(changed, 'process.exitCode = 1'), 'is killed after it': says(changed, 'process.kill(process.pid, "SIGKILL")'), 'an unknown field': says(changed.replace('{"decision"', '{"more":1,"decision"')), 'a field behind it': says(changed.replace(/}$/, ',"more":1}')), 'one inside': says(changed.replace('"updatedInput"', '"more":1,"updatedInput"')),
    'an inner field behind it': says(changed.replace(/}}$/, ',"permissionDecision":"ask"}}')), 'another event': says(changed.replace('PreToolUse', 'PostToolUse')), 'no input': says(changed.replace('{"target_file":"b.txt"}', 'null')), 'a list': says(changed.replace('{"target_file":"b.txt"}', '[]')), 'no yes': says(changed.replace('"decision":"allow",', '')),
  }
  await Promise.all(Object.entries(wrong).map(async ([name, code], place) => assert.equal((await ask({ ...hook, args: args(`changed-${place}`, code) }, call)).code, 2, name)))
  for (const at of [3, 4]) assert.equal((await ask({ ...hook, args: hook.args.toSpliced(at, 1, '/not/there') }, call)).code, 2, 'is gone')
})

const COMPANY = { hookType: 'command', target: '/opt/company/check', matcher: null, source: { type: 'managed', path: '/etc/grok/managed_config.toml' } }

test('Legan doesn’t start Grok Build where another setting controls its steps', UNIX, async t => {
  const { at, put, command, open } = computer(t)
  const beside = (...events) => put('bin/more', JSON.stringify(events.map(event => ({ ...COMPANY, event }))))
  writeFileSync(command, readFileSync(command, 'utf8').replace("matcher: null })), ...said.more", "matcher: null })).concat(JSON.parse(fs.readFileSync(path.join(path.dirname(__filename), 'more'), 'utf8'))), ...said.more"))
  beside()
  ;(await open()).close()
  const later = ['session_start', 'user_prompt_submit', 'post_tool_use', 'post_tool_use_failure', 'permission_denied', 'stop', 'stop_failure', 'stop_cancelled', 'notification', 'subagent_start', 'subagent_stop', 'pre_compact', 'post_compact', 'session_end']
  beside(...later)
  ;(await open()).close()
  for (const event of ['pre_tool_use', 'PreToolUse', 'before_read_file', 'something_new', '', null]) {
    beside('stop', event)
    await assert.rejects(open(), error => error.reason === 'sandbox_unavailable' && /^Another program or a company setting on this computer also controls the steps .* The work didn’t start\. Choose another agent, or ask whoever looks after this computer\.$/.test(error.message), String(event))
  }
  assert.deepEqual(records(at), [])
})

test('Legan doesn’t start Grok Build when its own folder holds a setting that Legan would leave out', UNIX, async t => {
  const { at, put, command, open } = computer(t)
  put('me/.grok/config.toml')
  put('me/.grok/managed_config.toml')
  ;(await open()).close()
  rmSync(`${command}.seen`)
  put('moved/x')
  process.env.GROK_HOME = at('moved')
  const refused = name => assert.rejects(open(), error => error.reason === 'sandbox_unavailable' && error.message.startsWith('Your Grok Build folder on this computer has rules that Legan’s work would leave out, '), name)
  for (const folder of ['me/.grok', 'moved']) for (const name of ['requirements.toml', 'team_hooks.json']) {
    const file = put(`${folder}/${name}`)
    chmodSync(file, 0)
    await refused(file)
    rmSync(file)
    symlinkSync(at('not-there'), file)
    await refused(file)
    rmSync(file)
  }
  assert.deepEqual([existsSync(`${command}.seen`), records(at)], [false, []])
  ;(await open()).close()
})

test('nothing starts when the program leaves the hook of Legan out', UNIX, async t => {
  const { at, open, say } = computer(t)
  const leftOut = [{ raw: '' }, { raw: 'null' }, { raw: '{}' }, { raw: 'words' }, { more: { hooks: [] } }, { more: { hookLoadErrors: ['x'] } }, { more: { permissions: { enforced: [{ setting: 'nonManagedHooks', enabled: false }] } } }]
  for (const said of leftOut) {
    say(said)
    await assert.rejects(open(), error => error.reason === 'sandbox_unavailable' && error.message.startsWith('The settings of Grok Build on this computer, or of your company, don’t let Legan add its check, so the work didn’t start. '), JSON.stringify(said))
  }
  await assert.rejects(open({ command: at('bin/not-there') }), { reason: 'agent_missing', message: 'Grok Build is not installed on this computer.' })
  assert.deepEqual(records(at), [])
  say({ wait: true })
  const stop = new AbortController()
  const opening = open({ signal: stop.signal })
  stop.abort(new Error('stopped'))
  await assert.rejects(opening, /stopped/)
  assert.deepEqual(records(at), [])
})

test('the hook in force is one hook for every tool, from the home of Legan', UNIX, () => {
  const hook = { event: 'pre_tool_use', target: '/bin/sh', matcher: null, source: { type: 'user', path: '/x/hooks' } }
  const said = (...hooks) => guardInForce(JSON.stringify({ hooks }), '/x')
  assert.equal(said(hook), true)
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

test('the chosen model stands in the settings of its own run, and only there', UNIX, async t => {
  const { at, open } = computer(t)
  const settings = async more => { const { home, close } = await open(more); try { return readFileSync(join(home, 'config.toml'), 'utf8') } finally { close() } }
  const plain = await settings()
  assert.doesNotMatch(plain, /^\[model\./m)
  for (const model of ['made-up', 'Made_Up-4.6', 'maker/made-up:free', 'a'.repeat(100)]) assert.equal(await settings({ model, conversation: TALK }), `${plain}[model."${model}"]\nmodel = "${model}"\n`)
  for (const model of [undefined, null]) assert.equal(await settings({ model, conversation: TALK }), plain)
  const before = records(at)
  for (const model of ['', 'a"b', "a'b", 'a\nb', 'a\n', 'a\r', 'a]b', '[a]', 'a b', 'a\\b', 'a#b', 'a=b', '../a', '-a', 'a\u0000', 'é', 'a'.repeat(101), 7, {}, ['made-up']]) {
    await assert.rejects(open({ model, conversation: OTHER }), { reason: 'model', message: 'Legan can’t give the name of this model to Grok Build, so the work didn’t start. Choose another model, then try again.' }, JSON.stringify(model))
  }
  assert.deepEqual(records(at), before)
})

test('no work starts in a folder whose path is too long for its rules, and a long one that fits does', UNIX, async t => {
  const { at, command, open } = computer(t)
  const long = parts => { const path = at(['legan/tasks', ...Array.from({ length: parts }, () => 'a-long-name'.repeat(5))].join('/')); mkdirSync(path, { recursive: true }); return path }
  ;(await open({ cwd: long(3) })).close()
  rmSync(`${command}.seen`)
  await assert.rejects(open({ cwd: long(12) }), error => error.reason === 'computer_folder' && /too long .* didn’t start.* LEGAN_HOME .* another agent\.$/.test(error.message))
  assert.deepEqual([existsSync(`${command}.seen`), records(at)], [false, []])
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

test('a conversation remembers that one of its messages held a sign', UNIX, async t => {
  const { at, open } = computer(t)
  const signedIn = async more => {
    const { env, close } = await open(more)
    const { signed } = JSON.parse(readFileSync(join(env.GROK_HOME, 'limits.json'), 'utf8'))
    mkdirSync(join(env.GROK_HOME, 'sessions'), { recursive: true })
    writeFileSync(join(env.GROK_HOME, 'sessions/history'), 'x')
    close()
    return signed
  }
  assert.equal(await signedIn({}), false)
  assert.equal(await signedIn({ signed: true }), true)
  assert.equal(await signedIn({ conversation: TALK }), false)
  assert.equal(await signedIn({ conversation: TALK, signed: true }), true)
  for (const day of [0, 40]) {
    await removeUnused({ now: Date.now() + day * 24 * 60 * 60 * 1000 })
    assert.equal(await signedIn({ conversation: TALK }), true)
  }
  assert.equal(await signedIn({ conversation: OTHER }), false)
  writeFileSync(at(`legan/grok/used/${TALK}`), 'broken')
  assert.equal(await signedIn({ conversation: TALK }), true)
  rmSync(at(`legan/grok/used/${TALK}`))
  assert.equal(await signedIn({ conversation: TALK }), true)
})
