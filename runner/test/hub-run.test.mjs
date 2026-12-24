import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { alive, legan } from '../home.mjs'
import { hubUse } from '../hub-join.mjs'
import { claimSessions, hubRun } from '../hub-run.mjs'
import { secretFiles } from '../reach.mjs'
import { OUTRANKS_A_KEY, forgetSources } from '../source.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { settingsThatOutrankAKey } from './fake-source.mjs'
import { WITH_ME, ask, standInProvider } from './hub-provider.mjs'
import { eventually } from './harness.mjs'

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const POSIX = { skip: process.platform === 'win32' && 'a session through a hub runs on macOS and Linux' }
const HUB_KEY = `lgh_${'h'.repeat(43)}`
const GUIDE = /https:\/\/docs\.legan\.app\/your-computer\/hub/

const PROGRAM = `
  const { appendFileSync, readFileSync } = require('node:fs')
  const { execFileSync } = require('node:child_process')
  const out = process.env.SAW
  const say = one => appendFileSync(out, JSON.stringify(one) + '\\n')
  const file = process.argv[process.argv.indexOf('--settings') + 1]
  const settings = JSON.parse(readFileSync(file, 'utf8'))
  const key = execFileSync('sh', ['-c', settings.apiKeyHelper], { encoding: 'utf8' })
  say({ pid: process.pid, args: process.argv.slice(2), cwd: process.cwd(), env: process.env, tty: [process.stdin.isTTY, process.stdout.isTTY].map(Boolean), size: process.stdout.getWindowSize?.() ?? null, file, settings, key })
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => { say({ signal: name }); if (!process.env.STAYS) process.exit(name === 'SIGINT' ? 7 : 0) })
  process.stdout.on('resize', () => say({ resized: process.stdout.getWindowSize() }))
  const then = process.env.THEN
  if (then === 'wait') setInterval(() => {}, 1000)
  else if (then === 'signal') process.kill(process.pid, 'SIGKILL')
  else { console.log('out: ' + (process.stdin.isTTY ? '' : readFileSync(0, 'utf8'))); console.error('err'); process.exitCode = Number(then ?? 0) }`

async function laptop(t, { program = PROGRAM, uses = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-hubrun-')))
  const hub = await standInProvider(t)
  const home = legan(join(dir, 'legan'))
  const port = Number(new URL(hub.address).port)
  home.writeConfig({ server: 'http://127.0.0.1:9', token: 'made-up', name: 'Laptop' })
  if (uses) hubUse(home).save({ join: 'join-1', name: 'Desktop', address: `127.0.0.1:${port}`, device: { id: 'n1', user: '1' }, key: HUB_KEY })
  const node = { ID: 'n1', HostName: 'desk', UserID: 1, TailscaleIPs: ['127.0.0.1'], AllowedIPs: ['127.0.0.1/32'] }
  const tailscale = fakeAgent(dir, 'tailscale', `
    if (process.argv[2] === 'status') console.log(JSON.stringify({ BackendState: 'Running', Self: ${JSON.stringify(node)}, Peer: {} }))
    else console.log(JSON.stringify({ Node: { ...${JSON.stringify(node)}, StableID: 'n1', User: 1, Addresses: ['127.0.0.1/32'] } }))`)
  const claude = fakeAgent(dir, 'claude', program)
  const saw = join(dir, 'saw')
  const work = join(dir, 'work')
  mkdirSync(work)
  const env = { PATH: process.env.PATH, HOME: join(dir, 'person'), NODE_OPTIONS: WITH_ME, LEGAN_HOME: home.home, LEGAN_TAILSCALE: tailscale, LEGAN_CLAUDE: claude, SAW: saw }
  const seen = () => existsSync(saw) ? readFileSync(saw, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  function start(args = [], extra = {}) {
    const child = spawn(process.execPath, [CLI, 'hub', 'run', 'claude', ...args], { cwd: work, env: { ...env, ...extra }, detached: true })
    const said = { out: '', err: '' }
    child.stdout.on('data', piece => { said.out += piece })
    child.stderr.on('data', piece => { said.err += piece })
    const ended = new Promise(ok => child.once('close', (code, signal) => ok({ code, signal, ...said })))
    return { child, ended }
  }
  const started = (count = 1) => eventually(() => seen().length >= count, 'the program')
  const sessions = () => existsSync(home.sessions) ? readdirSync(home.sessions) : []
  t.after(() => {
    for (const { pid } of seen()) if (pid && alive(pid)) try { process.kill(pid, 'SIGKILL') } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, hub, home, port, claude, work, env, seen, start, started, sessions }
}

async function run(w, args = [], extra) {
  const { child, ended } = w.start(args, extra)
  child.stdin.end('typed')
  return ended
}

test('the program gets its own arguments, folder, input and output, and its exit code is the command’s', POSIX, async t => {
  const w = await laptop(t)
  assert.deepEqual(await run(w, ['--model', 'a b', '-p', 'say "hello"'], { THEN: '3' }), { code: 3, signal: null, out: 'out: typed\n', err: 'err\n' })
  const [saw] = w.seen()
  assert.deepEqual((await run(w, ['--', '--settings'])).code, 0, 'a question may hold the word')
  assert.deepEqual([saw.args.slice(2), saw.cwd], [['--model', 'a b', '-p', 'say "hello"'], w.work])
  assert.equal((await run(w, [], { THEN: 'signal' })).code, 137)
  assert.deepEqual(w.sessions(), [], 'the files go')
})

test('the key is in no argument, no environment and no output, and names that outrank it are emptied', POSIX, async t => {
  const w = await laptop(t)
  const theirs = Object.assign({}, ...Object.values(settingsThatOutrankAKey('http://127.0.0.1:9')))
  const { out, err } = await run(w, [], { ...theirs, OWN: 'stays' })
  const [{ key, args, env, settings, file }] = w.seen()
  assert.match(key, /^lgj_/)
  for (const text of [JSON.stringify(args), JSON.stringify(env), JSON.stringify(settings), out, err]) assert.doesNotMatch(text, /lg[jh]_/)
  assert.equal(env.OWN, 'stays')
  for (const name of OUTRANKS_A_KEY) assert.deepEqual([env[name], settings.env[name]], [undefined, ''], name)
  assert.equal(env.ANTHROPIC_BASE_URL, undefined)
  assert.match(settings.env.ANTHROPIC_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.deepEqual(Object.keys(settings).sort(), ['apiKeyHelper', 'customHeadersHelper', 'disableAgentView', 'env'])
  assert.equal(settings.disableAgentView, true)
  assert.ok(file.startsWith(w.home.sessions))
})

test('a request to the door passes a proxy of the person by, and their own exceptions stay', POSIX, async t => {
  const w = await laptop(t)
  await run(w, [], { no_proxy: 'intern.example' })
  await run(w)
  const [first, second] = w.seen()
  assert.deepEqual([first.env.NO_PROXY, first.env.no_proxy], ['intern.example,127.0.0.1', 'intern.example,127.0.0.1'])
  assert.deepEqual([second.env.NO_PROXY, second.env.no_proxy], ['127.0.0.1', '127.0.0.1'])
})

test('the exceptions in the person’s own settings are joined with this computer’s address, and * stays *', POSIX, async t => {
  const w = await laptop(t)
  const [own, near] = [join(w.env.HOME, '.claude'), join(w.work, '.claude')].map(folder => (mkdirSync(folder, { recursive: true }), folder))
  const put = (file, env) => writeFileSync(file, JSON.stringify({ env }))
  const lists = async extra => {
    await run(w, [], extra)
    const { settings, env } = w.seen().at(-1)
    assert.deepEqual([settings.env.NO_PROXY, settings.env.no_proxy, env.NO_PROXY], [settings.env.no_proxy, env.no_proxy, env.no_proxy])
    return env.NO_PROXY
  }
  put(join(own, 'settings.json'), { HTTP_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'user.example' })
  assert.equal(await lists({ NO_PROXY: 'terminal.example', no_proxy: 'lower.example' }), 'user.example,lower.example,127.0.0.1')
  put(join(near, 'settings.json'), { NO_PROXY: 'repository.example' })
  assert.equal(await lists(), 'user.example,127.0.0.1', 'Claude Code takes no proxy from a repository')
  put(join(near, 'settings.local.json'), { NO_PROXY: 'local.example' })
  assert.equal(await lists(), 'local.example,127.0.0.1')
  writeFileSync(join(near, 'settings.local.json'), 'half {')
  assert.equal(await lists(), 'user.example,127.0.0.1')
  const elsewhere = join(w.dir, 'elsewhere')
  mkdirSync(elsewhere)
  put(join(elsewhere, 'settings.json'), { no_proxy: ' * ' })
  assert.equal(await lists({ CLAUDE_CONFIG_DIR: elsewhere }), '*')
  assert.equal(await lists({ CLAUDE_CONFIG_DIR: w.dir, NO_PROXY: '*' }), '*')
})

test('no settings file of the person is changed', POSIX, async t => {
  const w = await laptop(t)
  const files = [join(w.env.HOME, '.claude'), join(w.work, '.claude')].map(folder => {
    mkdirSync(folder, { recursive: true })
    const file = join(folder, 'settings.json')
    writeFileSync(file, '{ "model":"mine",\n\n "env": {"A":"b"} }')
    return file
  })
  const before = files.map(file => [readFileSync(file, 'utf8'), statSync(file).mtimeMs])
  await run(w)
  assert.deepEqual(files.map(file => [readFileSync(file, 'utf8'), statSync(file).mtimeMs]), before)
  assert.deepEqual([readdirSync(join(w.env.HOME, '.claude')), readdirSync(join(w.work, '.claude'))], [['settings.json'], ['settings.json']])
})

test('the hub gets its own key and no kind of work, and the door says when this computer uses it no more', POSIX, async t => {
  const w = await laptop(t)
  w.start([], { THEN: 'wait' })
  await w.started()
  const [{ settings, key }] = w.seen()
  const port = Number(new URL(settings.env.ANTHROPIC_BASE_URL).port)
  const question = () => ask(port, { headers: { 'x-api-key': key }, body: '{}' })
  assert.equal((await question()).status, 200)
  const [{ headers }] = w.hub.requests
  assert.deepEqual([headers['x-api-key'], headers['x-legan-work']], [HUB_KEY, undefined])
  assert.equal(statSync(join(w.home.sessions, w.sessions()[0])).mode & 0o777, 0o700)
  hubUse(w.home).clear()
  const gone = await question()
  assert.match(String(gone.body), /This computer no longer uses the hub on Desktop/)
})

for (const signal of ['SIGTERM', 'SIGHUP']) test(`${signal} goes on to the program, the door ends and the files go`, POSIX, async t => {
  const w = await laptop(t)
  const { child, ended } = w.start([], { THEN: 'wait' })
  await w.started()
  const [{ settings, key, pid }] = w.seen()
  child.kill(signal)
  await ended
  assert.deepEqual([w.seen()[1], w.sessions(), alive(pid)], [{ signal }, [], false])
  await assert.rejects(ask(Number(new URL(settings.env.ANTHROPIC_BASE_URL).port), { headers: { 'x-api-key': key }, body: '{}' }))
})

test('a program that stays when the terminal closes is ended after a while', POSIX, async t => {
  const w = await laptop(t)
  const { child, ended } = w.start([], { THEN: 'wait', STAYS: '1' })
  await w.started()
  child.kill('SIGHUP')
  assert.equal((await ended).code, 137)
  assert.deepEqual([w.seen()[1], w.sessions(), alive(w.seen()[0].pid)], [{ signal: 'SIGHUP' }, [], false])
})

test('Ctrl+C is the program’s: Legan waits for what it does with it', POSIX, async t => {
  const w = await laptop(t)
  const { child, ended } = w.start([], { THEN: 'wait' })
  await w.started()
  process.kill(-child.pid, 'SIGINT')
  assert.deepEqual(await ended, { code: 7, signal: null, out: '', err: '' })
  assert.deepEqual([w.seen().slice(1), w.sessions()], [[{ signal: 'SIGINT' }], []])
})

test('files of a session that ended hard go at the next start, and those of a living one stay', POSIX, async t => {
  const w = await laptop(t)
  const lives = w.start([], { THEN: 'wait' })
  await w.started()
  const [living] = w.sessions()
  const dead = w.start([], { THEN: 'wait' })
  await w.started(2)
  dead.child.kill('SIGKILL')
  await eventually(() => !alive(dead.child.pid), 'its end')
  mkdirSync(join(w.home.sessions, `${process.pid}-another`))
  assert.equal(w.sessions().length, 3)
  await run(w)
  assert.deepEqual(w.sessions(), [living])
  lives.child.kill('SIGTERM')
  await lives.ended
  assert.deepEqual(w.sessions(), [])
})

test('a start of the runner leaves the files of a session alone, and Legan’s jobs can’t read them', POSIX, async t => {
  const w = await laptop(t)
  mkdirSync(join(w.home.sources, 'run-left'), { recursive: true })
  const own = claimSessions(w.home)
  await forgetSources(w.home.sources, () => assert.fail('no program is ended'))
  assert.deepEqual([existsSync(own), readdirSync(w.home.sources)], [true, []])
  assert.ok(secretFiles().some(file => file.endsWith('/hub-sessions')))
})

test('it says why it can’t start, with a next step, and starts nothing', POSIX, async t => {
  const w = await laptop(t)
  const none = await laptop(t, { uses: false })
  const said = async (at, args, options = {}) => {
    const lines = []
    const code = await hubRun(at.home, args, line => lines.push(line), { network: { allowed: () => true, address: async () => '127.0.0.1', whois: async () => ({ id: 'n1', user: '1', tagged: false, routes: [], addresses: ['127.0.0.1'] }) }, program: at.claude, managed: null, guide: 'https://docs.legan.app/your-computer/hub', command: line => `legan hub ${line}`, limits: { connectMs: 300, silentMs: 300 }, ...options })
    assert.equal(code, 1)
    return lines.join('\n')
  }
  assert.match(await said(none, ['claude']), /uses no hub yet.*Router/s)
  assert.match(await said(w, ['codex']), /Legan can’t start Codex through a hub yet\. Use .*hub allow/)
  assert.match(await said(w, ['codex']), GUIDE)
  assert.match(await said(w, ['codex'], { platform: 'win32' }), /Codex/)
  assert.match(await said(w, ['claude'], { platform: 'win32' }), /Windows.*https:\/\/docs\.legan\.app/s)
  assert.match(await said(w, ['claude'], { program: join(w.dir, 'nothing-here') }), /Claude Code wasn’t found/)
  for (const args of [['--settings', 'x.json'], ['--settings={}']]) assert.match(await said(w, ['claude', ...args]), /--settings/)
  assert.match(await said(w, ['claude'], { managed: '/etc/claude-code/managed-settings.json' }), /Your company’s Claude Code settings/)
  assert.match(await said(w, ['claude'], { network: { allowed: () => true, address: async () => null, whois: async () => null } }), /The hub on Desktop can’t be reached/)
  hubUse(w.home).save({ ...hubUse(w.home).read(), address: '127.0.0.1:9' })
  assert.match(await said(w, ['claude']), /The hub on Desktop can’t be reached.*turned on/s)
  assert.deepEqual([w.seen(), w.sessions()], [[], []])
})

for (const [end, signal, code] of [['ctrl+c', 'SIGINT', 7], ['hangup', 'SIGHUP', 0]]) test(`a pseudo terminal: ${end}`, POSIX, async t => {
  const w = await laptop(t)
  const child = spawn('python3', [fileURLToPath(new URL('terminal.py', import.meta.url)), process.execPath, CLI, 'hub', 'run', 'claude', '-x', end], { cwd: w.work, env: { ...w.env, THEN: 'wait', TERM: 'xterm' } })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', piece => { said += piece })
  await new Promise(ok => child.once('close', ok))
  const [start, ...more] = w.seen()
  assert.ok(start, said)
  t.diagnostic(JSON.stringify({ platform: process.platform, tty: start.tty, size: start.size, more, said, sessions: w.sessions(), alive: alive(start.pid) }))
  assert.deepEqual([start.tty, start.size, more, w.sessions(), alive(start.pid)], [[true, true], [77, 33], [{ resized: [99, 44] }, { signal }], [], false])
  assert.match(said, new RegExp(`ended ${code}`))
})

test('a pseudo terminal, control: a plain program without Legan, whose terminal nobody reads', POSIX, async t => {
  const w = await laptop(t)
  const plain = join(w.dir, 'plain.cjs')
  writeFileSync(plain, `const { appendFileSync } = require('node:fs')
    const say = one => appendFileSync(process.env.SAW, JSON.stringify(one) + '\\n')
    say({ pid: process.pid })
    process.stdout.on('resize', () => say({ resized: process.stdout.getWindowSize() }))
    process.on('SIGINT', () => process.exit(7))
    setInterval(() => {}, 1000)`)
  const still = join(w.dir, 'still.sh')
  writeFileSync(still, `trap 'exit 7' INT; echo '{"pid":0} "resized":[99,44]' > "$SAW"; while :; do sleep 0.2; done`)
  for (const [end, ...command] of [['unread', process.execPath, plain], ['ctrl+c', process.execPath, plain], ['unread', '/bin/bash', still], ['ctrl+c', '/bin/bash', still]]) {
    rmSync(w.env.SAW, { force: true })
    const child = spawn('python3', [fileURLToPath(new URL('terminal.py', import.meta.url)), ...command, end], { cwd: w.work, env: { ...w.env, TERM: 'xterm' } })
    let said = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', piece => { said += piece })
    await new Promise(ok => child.once('close', ok))
    t.diagnostic(JSON.stringify({ plain: end, command, platform: process.platform, said }))
  }
  rmSync(w.env.SAW, { force: true })
})
