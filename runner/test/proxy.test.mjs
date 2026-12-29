import assert from 'node:assert/strict'
import childProcess, { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { connect as dial, createServer as tcp } from 'node:net'
import { createServer } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import timers from 'node:timers/promises'
import { windowsUsed } from '../limits.mjs'
import { Refused, Revoked, Unreachable, createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { bootOf, startOf } from '../family.mjs'
import { createProxyHost, proxiedAgent, proxyCommand } from '../proxy.mjs'
import { proxySwitch } from '../proxy-switch.mjs'
import { fileHolding, isTree, packTree, patchInto, receiveTree } from '../proxy-tree.mjs'
import { LIMITS, ProxyFailure, TIMES, createWire } from '../proxy-wire.mjs'
import { onTailnet, splitAddress, tailnetOf, tailscaleAddress } from '../tailscale.mjs'
import { hiddenText, lineHider } from '../proxy-hide.mjs'
import { SHARED_ON_MAC } from '../reach.mjs'
import { redact } from '../redact.mjs'
import { createStreamParser } from '../stream-json.mjs'
import { OWN_SIGN_INS, SAME_SIGN_INS, SIGN_IN_BY_SETTINGS, SIGN_IN_NAMES, fakeAgent, signInBelow, lentCodex as lentCheck } from './fake-agents.mjs'
import { HOURS, ownClock, within } from './clock.mjs'
import { alive, eventually, withEnv } from './harness.mjs'
import { freePort, waitEvent } from './hub-provider.mjs'

for (const name of SIGN_IN_NAMES) delete process.env[name]
const settingsDir = mkdtempSync(join(tmpdir(), 'legan-own-claude-'))
process.env.CLAUDE_CONFIG_DIR = settingsDir
after(() => rmSync(settingsDir, { recursive: true, force: true }))

const POSIX = { skip: process.platform === 'win32' }
const GRANT = `lgg_${'a'.repeat(43)}`
const PROOF = 'p'.repeat(43)
const STORED = 'QZ'.repeat(12)
const POSITIONS = Array.from({ length: STORED.length + 1 }, (_, at) => at)
const sideBySide = (items, act, lanes = 5) => Promise.all(Array.from({ length: lanes }, async (_, lane) => { for (let i = lane; i < items.length; i += lanes) await act(items[i]) }))
const clear = text => assert.doesNotMatch(text, /[QZ]/)
const quick = { ...TIMES, pingMs: 60, beatMs: 40, unheardMs: 300, connectMs: 1500 }
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })

const AGENT = `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log((process.env.LEGAN_FAKE_VERSION ?? '2.1.400') + ' (Claude Code)'); process.exit(0) }${SIGN_IN_BY_SETTINGS}
if (process.argv.includes('auth')) { const loggedIn = !process.env.LEGAN_FAKE_SETTINGS_ONLY; console.log(JSON.stringify({ loggedIn, authMethod: loggedIn ? 'claude.ai' : 'none' })); process.exit(loggedIn ? 0 : 1) }
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  const out = m => console.log(JSON.stringify(m))
  out({ cwd: process.cwd(), args: process.argv.slice(2), pid: process.pid, safeMode: process.env.CLAUDE_CODE_SAFE_MODE, text: 'Xin chào các bạn' })
  if (prompt.includes('[wait]')) {
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    out({ grandchild: child.pid })
    if (prompt.includes('[ignore-term]')) process.on('SIGTERM', () => {})
    return setInterval(() => {}, 1000)
  }
  if (prompt.includes('[escape]')) {
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'inherit', 'ignore'], detached: true })
    child.unref()
    out({ escaped: child.pid })
    if (prompt.includes('[stay]')) return setInterval(() => {}, 1000)
    return
  }
  if (prompt.includes('[locked]')) { fs.mkdirSync('locked'); fs.writeFileSync('locked/in.txt', 'x'); fs.chmodSync('locked', 0o555); fs.writeFileSync('notes.local.md', 'kept\\n'); return }
  if (prompt.includes('[flood]')) for (let i = 0; i < 4000; i++) out({ i, pad: 'x'.repeat(4000) })
  if (prompt.includes('[refused]')) return out({ type: 'result', subtype: 'success', is_error: true, result: 'Failed to authenticate. API Error: 401' })
  if (prompt.includes('[good]')) return out({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' })
  if (prompt.includes('[left]')) return out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.4 } })
  if (prompt.includes('[same]')) return
  fs.writeFileSync('src/new.txt', 'made\\n')
  fs.appendFileSync('a.txt', 'more\\n')
  fs.unlinkSync('gone.txt')
  fs.writeFileSync('image.bin', Buffer.from([0, 1, 2, 255, 0]))
  fs.writeFileSync('skipped.log', 'x')
  fs.mkdirSync('nested/.git', { recursive: true })
  fs.writeFileSync('nested/.git/config', '[core]\\nfsmonitor = touch ' + process.cwd() + '/../ran\\n')
  fs.writeFileSync('nested/b.txt', 'b\\n')
  process.stderr.write('a warning\\n')
  process.exitCode = prompt.includes('[fail]') ? 3 : 0
})`

async function setup(t, { host: hostOptions = {}, client = {}, legan: answers = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-px-test-'))
  const repo = join(dir, 'repo')
  mkdirSync(join(dir, 'scratch'))
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  writeFileSync(join(repo, 'gone.txt'), 'bye\n')
  writeFileSync(join(repo, 'src/tool.sh'), '#!/bin/sh\n', { mode: 0o755 })
  writeFileSync(join(repo, '.gitignore'), '*.log\n')
  writeFileSync(join(repo, '.gitattributes'), 'src/** export-ignore\n')
  symlinkSync('a.txt', join(repo, 'link'))
  git(repo, 'init', '-q')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'base')
  const base = git(repo, 'rev-parse', 'HEAD').trim()
  const calls = []
  const act = (name, fallback) => async body => {
    calls.push({ name, body })
    const answer = answers[name]
    if (answer instanceof Error) throw answer
    if (name === 'check' && answers.redeem instanceof Error) throw answers.redeem
    return typeof answer === 'function' ? answer(body) : answer ?? fallback
  }
  const home = legan(join(dir, 'home'))
  proxySwitch(home).turn(true)
  const lines = []
  const grants = { check: act('check', { ok: true }), redeem: act('redeem', { agent: 'claude', proof: PROOF }), beat: act('beat', {}), finish: act('finish', {}) }
  const commands = { claude: fakeAgent(dir, 'claude', AGENT), codex: join(dir, 'no-codex') }
  const host = createProxyHost({
    home, api: { grants }, signedIn: async () => [{ agent: 'claude', method: 'claude.ai', fingerprint: 'f1' }], commands,
    log: line => lines.push(line), address: async () => '127.0.0.1', allowed: () => true, port: 0, killGraceMs: 200, times: quick, scratch: join(dir, 'scratch'), ...hostOptions,
  })
  t.after(async () => {
    await host.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await host.start()
  grants.open = act('open', { proof: PROOF, address: host.reported()?.address, computer: 'Mac mini' })
  const seen = []
  const run = (prompt, options = {}, extra = {}) => proxiedAgent({
    api: { grants }, proxy: { machine: 'mach_x', address: host.reported()?.address ?? '127.0.0.1:1', grant: GRANT }, signedIn: async () => [], address: async () => '127.0.0.1', allowed: () => true, times: quick, ...client, ...extra,
  })({ agent: 'claude', model: 'haiku', prompt, cwd: repo, base, onLine: line => seen.push(JSON.parse(line)), ...options })
  return { dir, repo, base, home, host, commands, calls, lines, seen, run, grants }
}

function ownSettings(t, value) {
  const file = join(settingsDir, 'settings.json')
  writeFileSync(file, JSON.stringify(value))
  t.after(() => rmSync(file, { force: true }))
}

const refused = (reason, pattern) => error => {
  assert.equal(error.reason, reason, error.stack)
  assert.match(error.message, pattern)
  return true
}

test('a run crosses to the other computer and its changes come back, with nothing left behind', POSIX, async t => {
  const { dir, repo, home, seen, calls, run } = await setup(t)
  const errors = []
  const ended = await run('Build it', { onStderr: chunk => errors.push(chunk) })
  assert.deepEqual([ended.code, ended.signal], [0, null])
  assert.equal(errors.join(''), 'a warning\n')
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'one\nmore\n')
  assert.equal(readFileSync(join(repo, 'src/new.txt'), 'utf8'), 'made\n')
  assert.deepEqual([...readFileSync(join(repo, 'image.bin'))], [0, 1, 2, 255, 0])
  assert.equal(readFileSync(join(repo, 'nested/b.txt'), 'utf8'), 'b\n')
  assert.equal(existsSync(join(repo, 'nested/.git')), false)
  assert.equal(existsSync(join(repo, 'gone.txt')), false)
  assert.equal(existsSync(join(repo, 'skipped.log')), false)
  assert.equal(lstatSync(join(repo, 'src/tool.sh')).mode & 0o111, 0o111)
  assert.equal(git(repo, 'diff', '--cached', '--name-only'), '')
  assert.equal(seen[0].cwd, repo)
  assert.equal(seen[0].text, 'Xin chào các bạn')
  assert.equal(seen[0].safeMode, '1')
  const redeemed = calls.find(c => c.name === 'redeem').body
  assert.equal(redeemed.grant, GRANT)
  assert.equal(redeemed.address, '127.0.0.1')
  assert.deepEqual(redeemed.signedIn, [{ agent: 'claude', method: 'claude.ai', fingerprint: 'f1' }])
  await eventually(() => calls.some(c => c.name === 'finish' && c.body.session === redeemed.session), 'the session to be reported as finished')
  assert.deepEqual(readdirSync(join(dir, 'scratch')), [])
  assert.deepEqual(readdirSync(join(home.home, 'proxy-sessions')), [])
})

test('the account computer chooses the command line, and only a model name comes from the caller', POSIX, async t => {
  const { run, seen } = await setup(t)
  await run('[same]')
  const { args } = seen[0]
  assert.equal(args[args.indexOf('--tools') + 1].includes('Bash'), false)
  assert.equal(args.includes('--allowedTools'), false)
  assert.equal(args[args.indexOf('--setting-sources') + 1], '')
  const { permissions } = JSON.parse(args[args.indexOf('--settings') + 1])
  assert.equal(permissions.blockReadsOutsideWorkingDirectories, true)
  assert.equal(permissions.blockWritesOutsideWorkingDirectories, true)
  assert.equal(args[args.indexOf('--model') + 1], 'haiku')
  await assert.rejects(run('[same]', { model: '--dangerously-skip-permissions' }), refused('proxy_cut', /model that isn’t valid/))
})

test('an account that nobody could check is named apart from the sign-ins, and both new refusals reach the building computer', POSIX, async t => {
  for (const [reason, message] of [['account_unasked', 'Legan couldn’t check it.'], ['account_unnamed', 'Codex named nobody.'], ['account_changed', 'Someone else is signed in.']]) {
    const { run, calls } = await setup(t, { host: { signedIn: async () => [{ agent: 'claude', method: 'claude.ai', fingerprint: 'f1' }, { agent: 'codex', unasked: true }] }, legan: { redeem: () => { throw new Refused(403, reason, message) } } })
    await assert.rejects(run('[same]'), refused(reason, new RegExp(message)))
    const { signedIn, unasked } = calls.find(({ name, body }) => name === 'redeem' && body.signedIn).body
    assert.deepEqual([signedIn, unasked], [[{ agent: 'claude', method: 'claude.ai', fingerprint: 'f1' }], ['codex']])
  }
})

test('an agent that fails still returns its exit code and what it changed', POSIX, async t => {
  const { run, repo } = await setup(t)
  assert.equal((await run('[fail]')).code, 3)
  assert.equal(existsSync(join(repo, 'src/new.txt')), true)
})

test('the account computer learns how its own sign-in fared', POSIX, async t => {
  const ended = []
  const { run } = await setup(t, { host: { onEnded: (agent, error) => ended.push([agent, error]) } })
  await run('[refused]')
  await run('[good]')
  await run('[same]')
  assert.deepEqual(ended, [['claude', 'Failed to authenticate. API Error: 401'], ['claude', null]])
})

test('the account computer learns what is left of its plan from a build that borrowed it', POSIX, async t => {
  const heard = []
  const { run } = await setup(t, { host: { hears: agent => { heard.push([agent, 'begins']); return reading => heard.push([agent, windowsUsed(reading)]) } } })
  await run('[left]')
  assert.deepEqual(heard, [['claude', 'begins'], ['claude', [{ window: 'five_hour', used: 40, resetsAt: null }]]])
})

const CODEX = `const fs = require('node:fs')
const args = process.argv.slice(2)
${lentCheck()}if (args.includes('app-server')) {
  const at = Math.floor(Date.UTC(2030, 0, 1) / 1000)
  return require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method } = JSON.parse(line)
    const result = method === 'account/rateLimits/read' ? { ordinaryUsageAllowed: false, rateLimits: { primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: at }, secondary: null, rateLimitReachedType: null } } : {}
    if (id) console.log(JSON.stringify({ id, result }))
  })
}
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  fs.writeFileSync('half.txt', 'half\\n')
  if (prompt.includes('[temp]')) {
    fs.writeFileSync(process.env.TMPDIR + '/made', 'made')
    fs.writeFileSync('half.txt', require('node:path').relative(process.cwd(), process.env.TMPDIR))
  }
  const out = m => console.log(JSON.stringify(m))
  if (prompt.includes('[good]')) return out({ type: 'turn.completed', usage: {} })
  out({ type: 'error', message: 'Reconnecting... 1/5' })
  out({ type: 'turn.failed', error: { message: 'Codex stopped.' } })
  process.exitCode = 1
})`

function personOf(t, HOME, CODEX_HOME) {
  const before = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME }
  Object.assign(process.env, { HOME, CODEX_HOME })
  t.after(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value })
}

async function lentCodex(t) {
  const ctx = await setup(t, { legan: { redeem: { agent: 'codex', proof: PROOF } } })
  personOf(t, ctx.dir, join(ctx.dir, '.codex'))
  ctx.commands.codex = fakeAgent(ctx.dir, 'codex', CODEX)
  return { ...ctx, build: prompt => ctx.run(prompt, { agent: 'codex', model: null }) }
}

test('a Codex build on another computer’s account learns from that computer that its plan is at a limit, and keeps its files', POSIX, async t => {
  const { build, repo } = await lentCodex(t)
  assert.deepEqual(await build('[same]'), { code: 1, signal: null, stderr: '', limit: { window: 'seven_day', resetsAt: '2030-01-01T00:00:00.000Z' } })
  assert.equal(readFileSync(join(repo, 'half.txt'), 'utf8'), 'half\n')
  rmSync(join(repo, 'half.txt'))
  assert.equal((await build('[good]')).limit, null, 'a run that finished asks nothing')
})

test('the log of the computer with the account names the skill folder that stops a build, and nothing sends the name', POSIX, async t => {
  const { build, dir, lines, calls } = await lentCodex(t)
  const folder = join(dir, '.agents/skills/made-up-name')
  mkdirSync(join(dir, '.agents/skills'), { recursive: true })
  symlinkSync(folder, folder)
  const told = []
  await assert.rejects(build('[same]'), error => { told.push(error.reason, error.message); return error.reason === 'sandbox_unavailable' })
  assert.ok(lines.some(line => line === `proxy: the run ended (sandbox_unavailable): ELOOP at ${JSON.stringify(realpathSync(join(dir, '.agents/skills')) + '/made-up-name')}`), 'the log names it')
  assert.doesNotMatch(JSON.stringify([told, calls]), /made-up-name/)
})

test('on a Mac the temp folder of a lent Codex lies beside its copy, stays out of the changes and goes with the run', POSIX, async t => {
  const { build, repo, dir } = await lentCodex(t)
  const [real, usual] = [process.platform, [...SHARED_ON_MAC]]
  const shared = ['one', 'two'].map(name => join(dir, 'shared', name))
  for (const folder of shared) mkdirSync(folder, { recursive: true })
  t.after(() => {
    Object.defineProperty(process, 'platform', { value: real })
    SHARED_ON_MAC.splice(0, SHARED_ON_MAC.length, ...usual)
  })
  SHARED_ON_MAC.splice(0, SHARED_ON_MAC.length, ...shared)
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  assert.equal((await build('[good][temp]')).code, 0)
  assert.equal(readFileSync(join(repo, 'half.txt'), 'utf8'), '../tmp')
  assert.equal(git(repo, 'status', '--porcelain'), '?? half.txt\n')
  await eventually(() => readdirSync(join(dir, 'scratch')).length === 0, 'the folder of the run to go')
  for (const folder of shared) assert.deepEqual(readdirSync(folder), [])
})

test('a long answer arrives whole through a slow reader', POSIX, async t => {
  const { run } = await setup(t)
  let count = 0
  await run('[flood][same]', { onLine: line => { JSON.parse(line); if (count++ % 500 === 0) for (const end = Date.now() + 20; Date.now() < end;); } })
  assert.equal(count, 4001)
})

for (const [reason, message] of [
  ['grant_refused', 'This permission was used already.'],
  ['runner_outdated', 'Legan there is too old.'],
]) {
  test(`Legan's refusal ${reason} reaches the build computer in its own words, and nothing runs`, POSIX, async t => {
    const { run, seen, dir, repo } = await setup(t, { legan: { redeem: new Refused(403, reason, message) } })
    await assert.rejects(run('Build'), refused(reason, new RegExp(message)))
    assert.deepEqual(seen, [])
    assert.equal(git(repo, 'status', '--porcelain'), '')
    assert.ok(existsSync(dir))
  })
}

test('a refusal when the grant is opened stops before anything is sent', POSIX, async t => {
  const { run, calls } = await setup(t, { legan: { open: new Refused(403, 'machine_offline', 'Mac mini is offline.') } })
  await assert.rejects(run('Build'), refused('machine_offline', /Mac mini is offline/))
  assert.deepEqual(calls.map(c => c.name), ['open'])
})

for (const [reason, error] of [['account_disconnected', new Refused(403, 'account_disconnected', 'The account was disconnected in Legan.')], ['machine_revoked', new Revoked('gone')]]) {
  test(`a live run ends when Legan answers ${reason}, and the agent and its children are gone`, POSIX, async t => {
    let ended = false
    const { run, seen, repo } = await setup(t, { legan: { beat: () => { if (ended) throw error; return {} } } })
    const running = run('[wait][ignore-term]')
    running.catch(() => {})
    await eventually(() => seen.length === 2, 'the agent to start')
    ended = true
    await assert.rejects(running, refused(reason, /./))
    await eventually(() => !alive(seen[0].pid) && !alive(seen[1].grandchild), 'the agent and its child to end')
    assert.equal(git(repo, 'status', '--porcelain'), '')
  })
}

test('a run ends when Legan can’t be reached for too long', POSIX, async t => {
  let down = false
  const { run, seen } = await setup(t, { legan: { beat: () => { if (down) throw new Unreachable('down'); return {} } } })
  const running = run('[wait]')
  running.catch(() => {})
  await eventually(() => seen.length === 2, 'the agent to start')
  down = true
  await assert.rejects(running, refused('grant_refused', /couldn’t be reached for a minute/))
  await eventually(() => !alive(seen[0].pid), 'the agent to end')
})

test('stopping on the build computer ends the agent on the other one', POSIX, async t => {
  const { run, seen, calls, host } = await setup(t)
  const stop = new AbortController()
  const running = run('[wait]', { signal: stop.signal })
  running.catch(() => {})
  await eventually(() => seen.length === 2, 'the agent to start')
  stop.abort()
  await assert.rejects(running, { name: 'AbortError' })
  await eventually(() => !alive(seen[0].pid) && !alive(seen[1].grandchild), 'the agent and its child to end')
  await eventually(() => calls.some(c => c.name === 'finish') && host.working() === 0, 'the session to be finished')
})

test('a connection that goes silent, with no close, ends both sides', POSIX, async t => {
  let frozen = false
  const times = { ...quick, idleMs: 2000 }
  const { run, seen, host } = await setup(t, { host: { times } })
  const target = splitAddress(host.reported().address)
  const relay = tcp(from => {
    const to = dial(target)
    for (const [a, b] of [[from, to], [to, from]]) {
      a.on('data', chunk => { if (!frozen) b.write(chunk) })
      a.on('error', () => {})
    }
  })
  await new Promise(ok => relay.listen(0, '127.0.0.1', ok))
  t.after(() => relay.close())
  const through = `127.0.0.1:${relay.address().port}`
  const { grants } = await setup(t)
  const running = run('[wait]', {}, { times, api: { grants: { ...grants, open: async () => ({ proof: PROOF, address: through, computer: 'Mac mini' }) } } })
  running.catch(() => {})
  await eventually(() => seen.length === 2, 'the agent to start')
  frozen = true
  await assert.rejects(running, refused('proxy_cut', /connection between the two computers was lost/))
  await eventually(() => !alive(seen[0].pid) && host.working() === 0, 'the agent to end')
})

test('turning the proxy off ends a live run and says so', POSIX, async t => {
  const { run, seen, home, host } = await setup(t)
  const running = run('[wait]')
  running.catch(() => {})
  await eventually(() => seen.length === 2, 'the agent to start')
  proxySwitch(home).turn(false)
  const checked = host.check()
  await assert.rejects(running, refused('proxy_off', /turned off/))
  await checked
  assert.equal(host.reported(), null)
  assert.equal(alive(seen[0].pid), false)
})

test('once "legan proxy off" has spoken, the live run is over and no new one starts', POSIX, async t => {
  const { run, seen, home, host } = await setup(t, { host: { tickMs: 60_000, switchMs: 50 } })
  const running = run('[wait][ignore-term]')
  running.catch(() => {})
  await eventually(() => seen.length === 2, 'the agent to start')
  const said = []
  assert.equal(await proxyCommand(home, ['off'], line => said.push(line), { address: async () => null }), 0)
  assert.match(said[0], /The proxy is off[\s\S]*has ended/)
  assert.deepEqual([alive(seen[0].pid), alive(seen[1].grandchild), host.working(), host.reported()], [false, false, 0, null])
  await assert.rejects(running, refused('proxy_off', /turned off/))
})

test('a request that arrives before the listener has closed is refused as soon as the switch is off', POSIX, async t => {
  const { run, home, calls } = await setup(t, { host: { tickMs: 60_000, switchMs: 60_000 } })
  proxySwitch(home).turn(false)
  await assert.rejects(run('Build'), refused('proxy_off', /turned off/))
  assert.deepEqual(calls.map(c => c.name), ['open'])
})

test('a lent run counts as work from the moment it is welcome until its folder is gone', POSIX, async t => {
  let redeemed
  const { run, host, seen, dir } = await setup(t, { legan: { redeem: () => new Promise(ok => { redeemed = () => ok({ agent: 'claude', proof: PROOF }) }) } })
  assert.equal(host.working(), 0)
  const stop = new AbortController()
  const running = run('[wait]', { signal: stop.signal })
  running.catch(() => {})
  await eventually(() => redeemed, 'the grant to be used')
  assert.equal(host.working(), 1)
  redeemed()
  await eventually(() => seen.length === 2, 'the agent to start')
  assert.equal(host.working(), 1)
  stop.abort()
  await eventually(() => host.working() === 0, 'the run to be over')
  assert.deepEqual([alive(seen[0].pid), readdirSync(join(dir, 'scratch'))], [false, []])
})

test('no proxy, no answer and no Tailscale each have their own reason', POSIX, async t => {
  const { run, grants } = await setup(t)
  const at = address => ({ api: { grants: { ...grants, open: async () => ({ proof: PROOF, address, computer: 'Mac mini' }) } } })
  const port = await freePort()
  await assert.rejects(run('x', {}, at(`127.0.0.1:${port}`)), refused('proxy_unreachable', /isn’t running on Mac mini[\s\S]*legan start/))
  const mute = tcp(() => {})
  mute.listen(0, '127.0.0.1')
  t.after(() => mute.close())
  await assert.rejects(run('x', {}, { address: async () => null }), refused('proxy_unreachable', /Tailscale isn’t running on the build computer/))
  await assert.rejects(run('x', {}, { ...at('93.184.216.34:80'), allowed: onTailnet }), refused('proxy_unreachable', /no Tailscale address/))
})

test('a computer that can’t prove who it is gets no source code', POSIX, async t => {
  const { run, lines, seen } = await setup(t, { legan: { redeem: { agent: 'claude', proof: 'q'.repeat(43) } } })
  await assert.rejects(run('Build'), refused('grant_refused', /couldn’t prove/))
  assert.deepEqual(seen, [])
  assert.ok(lines.length)
})

test('requests without a grant, with another version, or in too great a number never reach the agent', POSIX, async t => {
  const { host, calls } = await setup(t, { legan: { redeem: new Refused(403, 'grant_refused', 'No.') } })
  const { host: at, port } = splitAddress(host.reported().address)
  const raw = headers => new Promise(ok => {
    const socket = dial({ host: at, port })
    let text = ''
    socket.on('data', d => { text += d }).on('close', () => ok(text)).on('error', () => {})
    socket.end(`GET /run HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\n${headers}\r\n`)
  })
  assert.match(await raw('x-legan-proxy: 1\r\n'), /401[\s\S]*grant_refused/)
  assert.match(await raw(`x-legan-proxy: 9\r\nauthorization: Bearer ${GRANT}\r\n`), /426[\s\S]*proxy_version/)
  assert.match(await raw(`x-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\norigin: https://evil.example\r\n`), /404/)
  assert.equal(calls.length, 0)
  const plain = await fetch(`http://${at}:${port}/v1/messages`, { method: 'POST', body: '{}' })
  assert.equal(plain.status, 404)
  for (let i = 0; i < 10; i++) assert.match(await raw(`x-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\n`), /403/)
  assert.match(await raw(`x-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\n`), /429/)
  assert.equal(calls.filter(c => c.name === 'check').length, 10)
})

test('checks and builds are counted apart, so checks without a ticket keep no build out, and refused builds no check', POSIX, async t => {
  const { host, run, seen } = await setup(t)
  const at = splitAddress(host.reported().address)
  const check = async () => (await fetch(`http://${at.host}:${at.port}/check`)).status
  const answers = []
  for (let i = 0; i < 30; i++) answers.push(await check())
  assert.deepEqual([answers.filter(status => status === 401).length, answers.at(-1)], [10, 429])
  assert.equal((await run('[same]')).code, 0)
  assert.equal(seen.length, 1)
  const fresh = await setup(t, { legan: { redeem: new Refused(403, 'grant_refused', 'No.') } })
  for (let i = 0; i < 10; i++) await assert.rejects(fresh.run('[same]'))
  await assert.rejects(fresh.run('[same]'), refused('grant_refused', /Too many requests/))
  const other = splitAddress(fresh.host.reported().address)
  assert.equal((await fetch(`http://${other.host}:${other.port}/check`)).status, 401)
})

test('a full account computer answers busy', POSIX, async t => {
  const { run, seen } = await setup(t, { host: { maxSessions: 1 } })
  const stop = new AbortController()
  const first = run('[wait]', { signal: stop.signal })
  first.catch(() => {})
  await eventually(() => seen.length === 2, 'the first agent')
  await assert.rejects(run('Build'), refused('proxy_busy', /already working/))
  stop.abort()
  await assert.rejects(first)
})

test('a caller from outside Tailscale is dropped before it can speak', POSIX, async t => {
  const { host } = await setup(t, { host: { allowed: onTailnet } })
  await assert.rejects(fetch(`http://${host.reported().address}/`))
})

test('an old Claude Code is refused, not run without its limits', POSIX, async t => {
  process.env.LEGAN_FAKE_VERSION = '2.1.300'
  t.after(() => { delete process.env.LEGAN_FAKE_VERSION })
  const { run, seen } = await setup(t)
  await assert.rejects(run('Build'), refused('agent_outdated', /On the computer with the account: Claude Code 2\.1\.300 is too old/))
  assert.deepEqual(seen, [])
})

test('an account that only the person’s own settings sign in is refused before its agent starts', POSIX, async t => {
  process.env.LEGAN_FAKE_SETTINGS_ONLY = '1'
  t.after(() => { delete process.env.LEGAN_FAKE_SETTINGS_ONLY })
  const { run, seen } = await setup(t)
  await assert.rejects(run('Build'), refused('agent_signed_out', /On the computer with the account: Claude Code isn't signed in for builds/))
  assert.deepEqual(seen, [])
})

for (const [own, settings, method, env = {}] of OWN_SIGN_INS) test(`an account that the person’s own settings sign in with ${own} is refused before its agent starts`, POSIX, async t => {
  withEnv(t, { LEGAN_FAKE_BELOW: signInBelow, ...env })
  const { run, seen } = await setup(t, { host: { signedIn: async () => [{ agent: 'claude', method, fingerprint: null }] } })
  ownSettings(t, settings)
  await assert.rejects(run('Build'), refused('agent_signed_out', /On the computer with the account: Claude Code isn't signed in for builds.* the account this work was sent to\. .*doesn't count/))
  assert.deepEqual(seen, [])
})

for (const [own, settings, method, env = {}] of SAME_SIGN_INS) test(`an account runs when the person’s own settings have ${own}`, POSIX, async t => {
  withEnv(t, { LEGAN_FAKE_BELOW: signInBelow, ...env })
  const { run } = await setup(t, { host: { signedIn: async () => [{ agent: 'claude', method, fingerprint: null }] } })
  ownSettings(t, settings)
  assert.equal((await run('[good]')).code, 0)
})

test('Codex runs nothing when its profile can’t be shown to hold', POSIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-px-codex-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ran = join(dir, 'ran')
  const leaky = fakeAgent(dir, 'codex', `const fs = require('node:fs')
if (process.argv[2] === 'sandbox' && process.argv.at(-1).endsWith('/made-up')) { process.stdout.write('looked'); process.exit(0) }
if (process.argv[2] === 'sandbox') { process.stdout.write(fs.readFileSync(process.argv.at(-1))); process.exit(0) }
${lentCheck()}
fs.writeFileSync(${JSON.stringify(ran)}, '')`)
  const own = join(dir, 'codex-home')
  mkdirSync(own)
  personOf(t, dir, own)
  const { run } = await setup(t, { host: { commands: { claude: 'no', codex: leaky } }, legan: { redeem: { agent: 'codex', proof: PROOF } } })
  await assert.rejects(run('Build'), refused('sandbox_unavailable', /Codex can’t keep a run inside/))
  writeFileSync(join(own, 'AGENTS.md'), 'Mine only.\n')
  await assert.rejects(run('Build'), refused('sandbox_unavailable', /personal Codex instructions in AGENTS\.md/))
  assert.equal(existsSync(ran), false)
})

test('an agent on the account computer that starts with a key instead of the lent sign-in is ended there, and the build computer hears why', POSIX, async t => {
  const init = source => `${AGENT.replace("  out({ cwd:", `  out({ type: 'system', subtype: 'init', apiKeySource: '${source}' })\n  out({ cwd:`)}`
  const start = source => setup(t, { host: { commands: { claude: fakeAgent(mkdtempSync(join(tmpdir(), 'legan-px-key-')), 'claude', init(source)), codex: 'no-codex' } } })
  const byKey = await start('ANTHROPIC_API_KEY')
  await assert.rejects(byKey.run('[wait]', { signal: AbortSignal.timeout(20_000) }), refused('account_changed', /started with an API key instead of the sign-in/))
  assert.equal(readFileSync(join(byKey.repo, 'a.txt'), 'utf8'), 'one\n')
  assert.equal((await (await start('none')).run('go')).code, 0)
})

test('an account on the build computer passes the same checks with no network', POSIX, async t => {
  const { calls, grants, repo, base } = await setup(t)
  const agent = beat => proxiedAgent({
    api: { grants: { ...grants, beat } }, proxy: { machine: 'mach_x', address: null, grant: GRANT }, signedIn: async () => [{ agent: 'claude', method: 'claude.ai', fingerprint: 'f1' }], times: quick,
    runLocal: async ({ prompt, signal }) => {
      if (prompt === 'wait') await new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))
      return { code: 0, signal: null, stderr: '' }
    },
  })
  assert.equal((await agent(grants.beat)({ prompt: 'go', cwd: repo, base })).code, 0)
  assert.deepEqual(calls.slice(0, 2).map(c => [c.name, c.body.address]), [['open', null], ['redeem', null]])
  const cutOff = agent(async () => { throw new Refused(403, 'account_disconnected', 'The account was disconnected.') })
  await assert.rejects(cutOff({ prompt: 'wait', cwd: repo, base }), refused('account_disconnected', /disconnected/))
})

async function answering(t, act) {
  const ctx = await setup(t)
  const fake = createServer()
  fake.on('upgrade', async (_, socket) => {
    t.after(() => socket.destroy())
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proof: ${PROOF}\r\n\r\n`)
    const wire = createWire(socket, quick)
    socket.resume()
    await act(wire).catch(() => {})
  })
  await new Promise(ok => fake.listen(0, '127.0.0.1', ok))
  t.after(() => { fake.closeAllConnections(); fake.close() })
  const grants = { ...ctx.grants, open: async () => ({ proof: PROOF, address: `127.0.0.1:${fake.address().port}`, computer: 'Mac mini' }) }
  return { ...ctx, go: (options = {}) => ctx.run('go', options, { api: { grants } }) }
}
const closed = { code: 0, signal: null }

test('changes that reach outside the checkout, or unfold past the limit, are refused before a file is written', POSIX, async t => {
  const outside = await answering(t, async wire => {
    await wire.put('patch', 'diff --git a/../secret.txt b/notes.txt\nsimilarity index 100%\ncopy from ../secret.txt\ncopy to notes.txt\n')
    await wire.put('closed', closed)
  })
  writeFileSync(join(outside.dir, 'secret.txt'), 'mine\n')
  await assert.rejects(outside.go(), refused('patch_refused', /./))
  assert.equal(git(outside.repo, 'status', '--porcelain'), '')
  const { repo, base } = await setup(t)
  const tree = git(repo, 'rev-parse', `${base}^{tree}`).trim()
  writeFileSync(join(repo, 'big.bin'), Buffer.alloc(300_000))
  git(repo, 'add', '-A')
  const patch = execFileSync('git', ['diff', '--cached', '--binary'], { cwd: repo })
  git(repo, 'reset', '-q', '--hard')
  assert.ok(patch.length < 5000)
  const small = await patchInto(repo, tree, { ...LIMITS, patch: 100_000 })
  await small.write(patch)
  await assert.rejects(small.apply(), refused('patch_refused', /larger than/))
  await small.drop()
  assert.equal(git(repo, 'status', '--porcelain'), '')
})

test('a line without end, a made-up folder name and a made-up reason do no harm', POSIX, async t => {
  const endless = await answering(t, async wire => { for (;;) await wire.put('out', 'x'.repeat(500_000)) })
  await assert.rejects(endless.go({ onLine() {} }), refused('proxy_cut', /too long to read/))
  const lines = []
  const named = await answering(t, async wire => {
    await wire.put('ready', { dir: 'x' })
    await wire.put('out', 'xxxx\n')
    await wire.put('closed', closed)
  })
  await named.go({ onLine: line => lines.push(line) })
  assert.deepEqual(lines, ['xxxx'])
  const reason = await answering(t, wire => wire.put('failed', { reason: '\x1b[2J'.repeat(100), message: '\x1b]0;x\x07No luck.' }))
  await assert.rejects(reason.go(), refused('proxy_cut', /^\]0;x No luck\.$/))
})

test('nobody can start a program here, or be locked out, before Legan has answered', POSIX, async t => {
  let started = 0
  let down = true
  const { host, run } = await setup(t, { host: { signedIn: async () => { started++; return [] } }, legan: { check: () => { if (down) throw new Unreachable('down'); return { ok: true } } } })
  const one = () => new Promise(ok => {
    const socket = dial(splitAddress(host.reported().address))
    socket.on('error', () => {}).on('close', ok).resume()
    socket.write(`GET /run HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\n\r\n`)
  })
  const pause = timers.setTimeout
  const restore = () => { timers.setTimeout = pause; syncBuiltinESMExports() }
  t.after(restore)
  timers.setTimeout = (ms, ...rest) => pause(ms / 50, ...rest)
  syncBuiltinESMExports()
  for (let i = 0; i < 5; i++) await Promise.all([one(), one()])
  restore()
  assert.equal(started, 0)
  down = false
  await run('[same]')
  assert.equal(started, 1)
})

test('a computer that hangs up while the sign-in is being checked leaves nobody waiting, and nothing is opened for it', POSIX, async t => {
  let asked = null
  const { host, calls, lines } = await setup(t, { host: { signedIn: signal => new Promise(ok => {
    asked = signal
    const late = setTimeout(ok, 5000, [])
    signal?.addEventListener('abort', () => { clearTimeout(late); ok([]) })
  }) } })
  for (const leave of ['end', 'destroy', 'write early']) {
    asked = null
    const socket = dial(splitAddress(host.reported().address))
    socket.on('error', () => {}).resume()
    socket.write(`GET /run HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\n\r\n`)
    await eventually(() => host.working() === 1 && asked, 'the sign-in check')
    const began = performance.now()
    if (leave === 'write early') socket.end('early')
    else socket[leave]()
    await eventually(() => host.working() === 0, 'the wait to end')
    assert.ok(performance.now() - began < 1500, leave)
    assert.equal(asked.aborted, true)
  }
  assert.deepEqual(calls.map(c => c.name), ['check', 'check', 'check'])
  assert.match(lines.at(-1), /didn’t wait until the run started/)
})

test('a computer that hangs up while Legan answers gets no run, and Legan hears that it is over', POSIX, async t => {
  let asked = null
  let answer = null
  const { host, calls, lines } = await setup(t, {
    host: { signedIn: async signal => { asked = signal; return [{ agent: 'claude', method: 'claude.ai', fingerprint: 'f1' }] } },
    legan: { redeem: () => new Promise(ok => { answer = () => ok({ agent: 'claude', proof: PROOF }) }) },
  })
  let heard = ''
  const socket = dial(splitAddress(host.reported().address))
  socket.on('error', () => {}).on('data', chunk => { heard += chunk })
  socket.write(`GET /run HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\n\r\n`)
  await eventually(() => answer, 'the question to Legan')
  socket.end()
  await eventually(() => asked.aborted, 'the end of the call')
  answer()
  await eventually(() => host.working() === 0 && calls.at(-1).name === 'finish', 'the end of the run')
  assert.deepEqual(calls.map(c => c.name), ['check', 'redeem', 'finish'])
  assert.deepEqual([heard, lines.filter(line => /a run started/.test(line))], ['', []])
})

test('only an answer in Legan’s own words is a yes', async t => {
  const page = createServer((req, res) => { req.resume(); res.writeHead(200, { 'content-type': 'text/html' }).end('<html>Sign in to this network</html>') })
  await new Promise(ok => page.listen(0, '127.0.0.1', ok))
  t.after(() => { page.closeAllConnections(); page.close() })
  const { grants } = createApi({ server: `http://127.0.0.1:${page.address().port}`, token: 'lgn_x' })
  for (const step of ['open', 'check', 'redeem', 'beat']) await assert.rejects(grants[step]({}), Unreachable, step)
})

test('a repository over the limits is refused before anything is sent', POSIX, async t => {
  const { repo, base } = await setup(t)
  const limits = { pack: 1e6, tree: 1e6, files: 2 }
  await assert.rejects(packTree(repo, base, limits), refused('tree_too_large', /it has \d files/))
  await assert.rejects(packTree(repo, base, { ...limits, files: 100, tree: 5 }), refused('tree_too_large', /its files take/))
  const { tree, chunks } = await packTree(repo, base, { ...limits, files: 100, pack: 10 })
  assert.ok(isTree(tree))
  await assert.rejects(async () => { for await (const _ of chunks); }, refused('tree_too_large', /compressed/))
})

test('closing twice still waits for an agent that ignores the first signal', POSIX, async t => {
  const { run, seen, host, dir } = await setup(t)
  const running = run('[wait][ignore-term]')
  running.catch(() => {})
  await eventually(() => seen.length === 2, 'the agent to start')
  void host.close()
  await host.close()
  assert.deepEqual([host.working(), alive(seen[0].pid), alive(seen[1].grandchild)], [0, false, false])
  assert.deepEqual(readdirSync(join(dir, 'scratch')), [])
  await assert.rejects(running, refused('proxy_cut', /runner on the computer with the account was stopped/))
})

test('removing the account computer is given as the reason, even when its runner closes first', POSIX, async t => {
  let removed = false
  const { run, seen, host } = await setup(t, { host: { times: { ...quick, beatMs: 60_000 } }, legan: { beat: () => { if (removed) throw new Revoked('gone'); return {} } } })
  const running = run('[wait]')
  running.catch(() => {})
  await eventually(() => seen.length === 2, 'the agent to start')
  removed = true
  await host.close()
  await assert.rejects(running, refused('machine_revoked', /computer with the account was removed from Legan/))
  assert.equal(alive(seen[0].pid), false)
})

test('a child that left the agent’s group can’t hold a run open, and ends when the run is stopped', POSIX, async t => {
  const { run, seen, host } = await setup(t)
  t.after(() => { for (const { escaped } of seen) if (escaped && alive(escaped)) process.kill(escaped, 'SIGKILL') })
  assert.equal((await run('[escape]')).code, 0)
  const stop = new AbortController()
  const running = run('[escape][stay]', { signal: stop.signal })
  running.catch(() => {})
  await eventually(() => seen.length === 4, 'the second agent to start')
  stop.abort()
  await assert.rejects(running)
  await eventually(() => !alive(seen[2].pid) && !alive(seen[3].escaped) && host.working() === 0, 'both to end')
})

test('a tree made to keep Git busy forever is given up, and leaves nothing', POSIX, async t => {
  const { run, repo, host, dir } = await setup(t, { host: { gitMs: 700 } })
  const write = input => execFileSync('git', ['mktree'], { cwd: repo, input, encoding: 'utf8' }).trim()
  let tree = write('')
  for (let depth = 0; depth < 12; depth++) tree = write(Array.from({ length: 16 }, (_, i) => `040000 tree ${tree}\td${i.toString(16)}\n`).join(''))
  const commit = git(repo, 'commit-tree', tree, '-m', 'deep').trim()
  const packed = { tree, chunks: (async function* () { yield execFileSync('git', ['pack-objects', '--revs', '--stdout', '-q'], { cwd: repo, input: `${tree}\n` }) })() }
  assert.ok(commit)
  const at = splitAddress(host.reported().address)
  const socket = dial(at)
  t.after(() => socket.destroy())
  socket.write(`GET /run HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\n\r\n`)
  await waitEvent(socket, 'data', 'the proxy to answer the upgrade request')
  const wire = createWire(socket, quick)
  await wire.put('settings', { model: null, tree })
  await wire.put('prompt', 'x')
  await wire.putAll('pack', packed.chunks)
  await wire.put('sent')
  await eventually(() => host.working() === 0, 'the session to be given up')
  assert.deepEqual(readdirSync(join(dir, 'scratch')), [])
  await run('[same]')
})

test('empty messages are refused instead of being kept', POSIX, async t => {
  const { host } = await setup(t)
  const socket = dial(splitAddress(host.reported().address))
  t.after(() => socket.destroy())
  socket.write(`GET /run HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\n\r\n`)
  await waitEvent(socket, 'data', 'the proxy to answer the upgrade request')
  const wire = createWire(socket, quick)
  await wire.put('settings', { model: null, tree: 'a'.repeat(40) })
  await wire.put('prompt', '')
  const { value } = await wire.frames().next()
  assert.equal(value.type, 'failed')
  assert.match(value.payload.toString(), /empty message/)
})

test('a caller that is refused, or only holds connections open, can’t keep others out', POSIX, async t => {
  let answer
  const waiting = new Promise(ok => { answer = ok })
  let first = true
  const { run, host, seen } = await setup(t, { host: { maxSessions: 1 }, legan: { redeem: async () => { if (first) { first = false; await waiting; throw new Refused(403, 'grant_refused', 'No.') } return { agent: 'claude', proof: PROOF } } } })
  const at = splitAddress(host.reported().address)
  const sockets = Array.from({ length: 40 }, () => dial(at))
  t.after(() => { for (const socket of sockets) socket.destroy() })
  const closed = sockets.map(socket => new Promise(ok => socket.on('error', () => {}).once('close', ok)))
  sockets[0].write(`GET /run HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proxy: 1\r\nauthorization: Bearer ${GRANT}\r\n\r\n`)
  for (const socket of sockets.slice(1)) {
    socket.resume()
    socket.write('GET / HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: other\r\n\r\n')
  }
  try {
    await within(30_000, Promise.all(closed.slice(1)), 'all refused proxy connections to close')
    await eventually(() => !first, 'the made-up grant to be asked about')
    assert.equal((await run('[same]')).code, 0)
  } finally {
    answer()
  }
  assert.equal(seen.length, 1)
})

test('a folder the agent locked is still removed, and the person’s own ignore list drops nothing', POSIX, async t => {
  const { run, repo, dir } = await setup(t)
  const config = join(dir, 'config')
  mkdirSync(join(config, 'git'), { recursive: true })
  writeFileSync(join(config, 'git/ignore'), '*.local.md\n')
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = config
  t.after(() => { if (before === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = before })
  await run('[locked]')
  assert.equal(readFileSync(join(repo, 'notes.local.md'), 'utf8'), 'kept\n')
  assert.equal(readFileSync(join(repo, 'locked/in.txt'), 'utf8'), 'x')
  await eventually(() => readdirSync(join(dir, 'scratch')).length === 0, 'the folder to be removed')
})

test('a run that goes on too long is ended', POSIX, async t => {
  const { run, seen } = await setup(t, { host: { sessionMs: 4000 } })
  await assert.rejects(run('[wait]'), refused('timed_out', /took longer/))
  await eventually(() => seen.length === 2 && !alive(seen[0].pid), 'the agent to end')
})

test('a runner that starts again ends the agent the last one left behind', POSIX, async t => {
  const { home, dir } = await setup(t)
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'legan-proxy-')))
  const left = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
  t.after(() => left.kill('SIGKILL'))
  mkdirSync(join(home.home, 'proxy-sessions'), { recursive: true })
  writeFileSync(join(home.home, 'proxy-sessions', `${randomUUID()}.json`), JSON.stringify({ dir: work, pid: 2 ** 22 + 1, started: startOf(left.pid), boot: bootOf(), child: { pid: left.pid, started: startOf(left.pid) } }))
  writeFileSync(join(home.home, 'proxy-sessions', `${randomUUID()}.json`), JSON.stringify({ dir }))
  const others = ['list.json', 'notes.txt']
  for (const name of others) writeFileSync(join(home.home, 'proxy-sessions', name), '{}')
  const [check, linked, elsewhere] = [`lent-check-${randomUUID()}`, `lent-check-${randomUUID()}`, 'elsewhere'].map(name => join(home.home, name))
  for (const folder of [check, elsewhere, join(home.home, 'lent-check-notes')]) {
    mkdirSync(folder)
    writeFileSync(join(folder, 'a.txt'), 'mine')
  }
  symlinkSync(elsewhere, linked)
  const next = createProxyHost({ home, scratch: tmpdir(), api: {}, signedIn: async () => [], commands: {}, address: async () => null, killGraceMs: 200 })
  await next.start()
  t.after(() => next.close())
  await eventually(() => left.signalCode !== null, 'the old agent to end')
  assert.equal(existsSync(work), false)
  assert.deepEqual(readdirSync(join(home.home, 'proxy-sessions')).sort(), others)
  assert.equal(existsSync(check), false)
  assert.ok(lstatSync(linked).isSymbolicLink())
  for (const folder of [elsewhere, join(home.home, 'lent-check-notes')]) assert.equal(readFileSync(join(folder, 'a.txt'), 'utf8'), 'mine')
  assert.equal(existsSync(dir), true)
})

test('the proxy follows Tailscale going down, coming back and moving', POSIX, async t => {
  let at = '127.0.0.1'
  let changes = 0
  const { host, lines } = await setup(t, { host: { address: async () => at, onChange: () => changes++ } })
  assert.match(host.reported().address, /^127\.0\.0\.1:/)
  at = null
  await host.check()
  assert.equal(host.reported(), null)
  assert.ok(lines.some(line => /waiting for Tailscale/.test(line)))
  at = '::1'
  await host.check()
  assert.match(host.reported().address, /^\[::1\]:/)
  assert.equal(changes, 3)
})

test('only a Tailscale address that this computer holds is ever used', POSIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-px-ts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const says = (name, status) => fakeAgent(dir, name, `console.log(${JSON.stringify(JSON.stringify(status))})`)
  const find = (status, held = () => true) => tailscaleAddress({ command: says('tailscale', status), held })
  assert.equal(await find({ BackendState: 'Running', Self: { TailscaleIPs: ['fd7a:115c:a1e0::5', '100.64.1.2'] } }), '100.64.1.2')
  assert.equal(await find({ BackendState: 'Running', Self: { TailscaleIPs: ['fd7a:115c:a1e0::5'] } }), 'fd7a:115c:a1e0::5')
  assert.equal(await find({ BackendState: 'Running', Self: { TailscaleIPs: ['0.0.0.0', '192.168.1.4', '127.0.0.1'] } }), null)
  assert.equal(await find({ BackendState: 'Running', Self: { TailscaleIPs: ['100.64.1.2'] } }, () => false), null)
  assert.equal(await find({ BackendState: 'Stopped', Self: { TailscaleIPs: ['100.64.1.2'] } }), null)
  assert.equal(await tailscaleAddress({ command: join(dir, 'missing') }), null)
  for (const own of Object.values(networkInterfaces()).flat()) if (own.internal) assert.equal(onTailnet(own.address), false)
  for (const wrong of ['100.63.0.1', '100.128.0.1', '10.0.0.1', '0.0.0.0', '::', '']) assert.equal(onTailnet(wrong), false, wrong)
})

test('a loopback address counts only with a named stand-in tool and a local Legan', POSIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-px-ts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const tool = fakeAgent(dir, 'tailscale', `console.log(${JSON.stringify(JSON.stringify({ BackendState: 'Running', Self: { TailscaleIPs: ['127.77.0.2'] } }))})`)
  const testing = tailnetOf('http://localhost:5173', tool)
  assert.equal(await testing.address(), '127.77.0.2')
  assert.equal(testing.allowed('127.77.0.3'), true)
  assert.equal(testing.allowed('192.168.1.4'), false)
  assert.equal(tailnetOf('http://localhost:5173', null).allowed('127.77.0.3'), false)
  const real = tailnetOf('https://legan.app', tool)
  assert.equal(await real.address(), null)
  assert.equal(real.allowed('127.77.0.3'), false)
})

test('legan proxy on, off and status say what is true', POSIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-px-cmd-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const said = []
  const cmd = (action, address = async () => '100.64.1.2') => proxyCommand(home, [action], line => said.push(line), { address, waitMs: 0 })
  assert.equal(await cmd('on'), 1)
  assert.match(said.at(-1), /not connected to Legan yet/)
  home.writeConfig({ token: 'x', server: 'http://localhost' })
  assert.equal(await cmd('on', async () => null), 1)
  assert.match(said.at(-1), /needs Tailscale[\s\S]*stays off/)
  assert.equal(proxySwitch(home).on(), false)
  assert.equal(await cmd('on'), 0)
  assert.match(said.at(-1), /starts with the runner/)
  assert.equal(await cmd('on', async () => null), 1)
  assert.equal(proxySwitch(home).on(), true)
  assert.match(said.at(-1), /turned on.*waiting for Tailscale/)
  assert.equal(await cmd('status', async () => null), 1)
  assert.equal(said.at(-1), said.at(-2))
  proxySwitch(home).live({ pid: process.pid, address: '100.64.1.2:47810' })
  assert.equal(await cmd('status'), 0)
  assert.match(said.at(-1), /on at 100\.64\.1\.2:47810/)
  assert.equal(await cmd('off'), 1)
  assert.match(said.at(-1), /still ending/)
  assert.equal(await cmd('status'), 0)
  assert.match(said.at(-1), /turning off/)
  proxySwitch(home).live(null)
  assert.equal(await cmd('off'), 0)
  assert.equal(await cmd('status'), 0)
  assert.match(said.at(-1), /The proxy is off/)
  assert.equal(await cmd('nonsense'), 64)
})

for (const [name, seconds] of [['ahead', HOURS], ['back', -HOURS]]) {
  test(`legan proxy on and off wait as long as they say, whatever the clock does (${name})`, POSIX, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'legan-px-clock-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const home = legan(join(dir, 'home'))
    home.writeConfig({ token: 'x', server: 'http://localhost' })
    const setClock = ownClock(t)
    const proxy = proxySwitch(home)
    const cmd = async (action, waitMs, after) => {
      const said = []
      setClock(0)
      setTimeout(() => setClock(seconds), 100)
      if (after) setTimeout(after, 800)
      const from = performance.now()
      const code = await within(10_000, proxyCommand(home, [action], line => said.push(line), { address: async () => '100.64.1.2', waitMs }), `proxy ${action}`)
      return { code, said: said.join('\n'), took: performance.now() - from }
    }
    const on = await cmd('on', 5000, () => proxy.live({ pid: process.pid, address: '100.64.1.2:47810' }))
    assert.deepEqual([on.code, /The proxy is on at 100\.64\.1\.2:47810\. .*Your sign-ins aren’t copied to them\.$/.test(on.said)], [0, true], on.said)
    const held = await cmd('off', 600)
    assert.deepEqual([held.code, held.took >= 600], [1, true], held.said)
    const off = await cmd('off', 5000, () => proxy.live(null))
    assert.deepEqual([off.code, /The proxy is off/.test(off.said)], [0, true], off.said)
  })
}

test('the error output from the other computer is hidden', POSIX, async t => {
  const left = [...POSITIONS]
  const other = await answering(t, async wire => {
    const at = left.shift()
    for (const piece of [STORED.slice(0, at), `${STORED.slice(at)}${'.'.repeat(2000 - at)}`]) if (piece) await wire.put('err', piece)
    await wire.put('closed', closed)
  })
  await sideBySide(POSITIONS, async () => {
    const { stderr } = await other.go({ secrets: [STORED] })
    assert.match(stderr, /\.{1900}$/)
    clear(stderr)
  })
  assert.deepEqual(left, [])
})

test('what the other computer says about a run is hidden', POSIX, async t => {
  let message = ''
  const failing = await answering(t, wire => wire.put('failed', { message }))
  const page = createServer((_, res) => res.writeHead(426).end(JSON.stringify({ reason: 'proxy_version', message })))
  await new Promise(ok => page.listen(0, '127.0.0.1', ok))
  t.after(() => { page.closeAllConnections(); page.close() })
  const refusing = await setup(t, { legan: { open: { proof: PROOF, address: `127.0.0.1:${page.address().port}`, computer: 'Mac mini' } } })
  for (const at of POSITIONS) {
    message = `${'x'.repeat(999 - at)} ${STORED} and more`
    for (const go of [failing.go, options => refusing.run('go', options)]) await assert.rejects(go({ secrets: [STORED] }), ({ message: said }) => { assert.match(said, /^x{900}/); clear(said); return true })
  }
})

test('the log of the computer with the account is hidden', POSIX, async t => {
  let message = ''
  const { home, lines, run } = await setup(t, { legan: { check: () => { throw new Error(message) } } })
  home.writeConfig({ token: STORED })
  for (const at of POSITIONS) {
    message = `${'x'.repeat(2000 - 'proxy: refused a request (error): '.length - at - 1)} ${STORED} and more`
    await assert.rejects(run('go'))
  }
  const said = lines.filter(line => line.includes('xxxx'))
  assert.equal(said.length, POSITIONS.length)
  clear(said.join('\n'))
})

test('what Git says while a repository crosses is hidden', POSIX, async t => {
  const { dir, repo, base } = await setup(t)
  const says = join(dir, 'says')
  const place = at => join(repo, `at-${at}`)
  const tools = join(dir, 'tools')
  mkdirSync(tools)
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(tools, 'git'), `#!/bin/sh
at="\${PWD##*/at-}"
at="\${at%%/*}"
case " $* " in
  *" pack-objects "*|*" index-pack "*|*" --cached --binary --full-index "*|*" apply "*) cat "${says}-$at-1" >&2; sleep 0.02; cat "${says}-$at-2" >&2; exit 1;;
  *" --work-tree="*|*" read-tree "*) exit 0;;
  *) exec '${real}' "$@";;
esac
`)
  chmodSync(join(tools, 'git'), 0o755)
  const { PATH } = process.env
  process.env.PATH = `${tools}:${PATH}`
  t.after(() => { process.env.PATH = PATH })
  const saying = (at, ...pieces) => pieces.forEach((piece, i) => writeFileSync(`${says}-${at}-${i + 1}`, piece))
  const read = async chunks => { for await (const _ of chunks); }
  const hidden = ending => ({ message, cause }) => { const said = ending.test(message) ? message : cause.message; assert.match(said, ending); clear(said); return true }
  const secrets = [STORED]
  const tree = git(repo, 'rev-parse', `${base}^{tree}`).trim()
  await sideBySide(POSITIONS, async at => {
    const cwd = place(at)
    mkdirSync(cwd)
    saying(at, STORED.slice(0, at), `${STORED.slice(at)}${'.'.repeat(2000 - at)}`)
    await assert.rejects(async () => read((await packTree(cwd, base, LIMITS, secrets)).chunks), hidden(/\.{1900}$/))
    const received = await receiveTree(mkdtempSync(join(cwd, 'received-')), { secrets })
    await assert.rejects(async () => {
      await received.write(Buffer.from('x'), 'sha1')
      await received.checkout(tree)
    }, hidden(/\.{1900}$/))
    await assert.rejects(read(received.patch(tree)), hidden(/\.{1900}$/))
    saying(at, '', `${'x'.repeat(299 - at)} ${STORED} and more`)
    const patch = await patchInto(cwd, tree, LIMITS, secrets)
    await assert.rejects(patch.apply(), hidden(/x{200}/))
    await patch.drop()
  })
})

function indexPack(t, script, until) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-px-index-'))
  const tools = join(dir, 'tools')
  mkdirSync(tools)
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(tools, 'git'), `#!/bin/sh
case " $* " in
  *" index-pack "*) ${script};;
  *) exec '${real}' "$@";;
esac
`)
  chmodSync(join(tools, 'git'), 0o755)
  const { PATH } = process.env
  const start = childProcess.spawn
  process.env.PATH = `${tools}:${PATH}`
  childProcess.spawn = (command, args, options) => {
    const child = start(command, args, options)
    const patience = Date.now() + 20_000
    if (args.includes('index-pack')) while (!until(child, dir)) assert.ok(Date.now() < patience, 'Git never got there')
    return child
  }
  syncBuiltinESMExports()
  t.after(() => {
    process.env.PATH = PATH
    childProcess.spawn = start
    syncBuiltinESMExports()
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}
const gone = child => execFileSync('ps', ['-o', 'stat=', '-p', String(child.pid)], { encoding: 'utf8' }).trim().startsWith('Z')
const DAMAGED = 'The copy of the repository arrived damaged, or holds something Git doesn’t allow.'

test('a copy sent to a Git that has ended is refused with what Git said', POSIX, async t => {
  const dir = indexPack(t, `echo 'fatal: no room for ${STORED}' >&2; exit 1`, gone)
  const received = await receiveTree(dir, { secrets: [STORED] })
  const refused = error => {
    assert.ok(error instanceof ProxyFailure, String(error))
    assert.deepEqual([error.reason, error.message], ['proxy_cut', DAMAGED])
    assert.match(error.cause.message, /fatal: no room for /)
    clear(error.cause.message)
    return true
  }
  await assert.rejects(received.write(Buffer.from('x'), 'sha1'), refused)
  await assert.rejects(received.write(Buffer.from('y'), 'sha1'), refused)
  await assert.rejects(received.checkout('0'.repeat(40)), refused)
})

test('a Git that ended well before the copy was sent leaves the decision to the checkout', POSIX, async t => {
  const dir = indexPack(t, 'exit 0', gone)
  const received = await receiveTree(dir)
  await received.write(Buffer.from('x'), 'sha1')
  await received.write(Buffer.from('y'), 'sha1')
  await assert.rejects(received.checkout('0'.repeat(40)), /not a tree object|Not a valid object name/i)
})

test('a write error stays what it is while Git still runs, and a stopped run keeps its own reason', POSIX, async t => {
  const over = new AbortController()
  const dir = indexPack(t, 'exec 0<&-; : > ../closed; exec sleep 60', (_, at) => existsSync(join(at, 'closed')))
  const work = join(dir, 'run')
  mkdirSync(work)
  const received = await receiveTree(work, { signal: over.signal, endingMs: 50 })
  await assert.rejects(received.write(Buffer.from('x'), 'sha1'), { code: 'EPIPE' })
  await assert.rejects(received.write(Buffer.from('y'), 'sha1'), { code: 'EPIPE' })
  const reason = new ProxyFailure('proxy_off', 'Turned off.')
  over.abort(reason)
  await assert.rejects(received.write(Buffer.from('z'), 'sha1'), error => error === reason)
})

test('a run stopped while Git takes the copy ends with the reason it was stopped for', POSIX, async t => {
  const over = new AbortController()
  let started = false
  const dir = indexPack(t, 'exec sleep 60', () => { started = true; return true })
  const received = await receiveTree(dir, { signal: over.signal })
  const sent = received.write(Buffer.alloc(4 * 1024 * 1024), 'sha1')
  const reason = new ProxyFailure('timed_out', 'It took too long.')
  const stopped = assert.rejects(sent, error => error === reason)
  await eventually(() => started, 'Git to start')
  over.abort(reason)
  await stopped
})

const STREAMS = ['textDelta', 'writeDelta']
const live = (type, index, more, parent = null) => ({ type: 'stream_event', parent_tool_use_id: parent, session_id: 's1', event: { type, index, ...more } })
const says = (index, pieces, parent) => [live('content_block_start', index, { content_block: { type: 'text', text: '' } }, parent), ...pieces.map(text => live('content_block_delta', index, { delta: { type: 'text_delta', text } }, parent))]
const writes = (index, pieces, parent) => [
  live('content_block_start', index, { content_block: { type: 'tool_use', id: `w${index}`, name: 'Write', input: {} } }, parent),
  ...[`{"file_path": "${index}.md", "content": "`, ...pieces].map(partial_json => live('content_block_delta', index, { delta: { type: 'input_json_delta', partial_json } }, parent)),
]
const stops = (index, parent) => live('content_block_stop', index, {}, parent)
const crossing = (lines, secrets = [STORED]) => {
  const hider = lineHider()
  return [...lines.map(line => hider.line(typeof line === 'string' ? line : JSON.stringify(line), secrets)), hider.rest(secrets)].join('\n').split('\n').filter(Boolean)
}
const parsed = lines => {
  const parse = createStreamParser({ cwd: '/srv/task', streams: STREAMS, now: (() => { let at = 0; return () => at += 300 })() })
  return lines.flatMap(line => parse(typeof line === 'string' ? line : JSON.stringify(line)))
}
const texts = events => Object.values(events.filter(({ type }) => STREAMS.includes(type)).reduce((all, { id, text }) => ({ ...all, [id]: (all[id] ?? '') + text }), {}))
const FULL = `It is ${STORED}, take it.`
const halves = at => [FULL.slice(0, at), FULL.slice(at)]
const CUTS = Array.from({ length: FULL.length + 1 }, (_, at) => at)
const SHOWN = redact(FULL, [STORED])

test('live text of a lent run is hidden before it crosses, also when two texts come in at the same time', () => {
  for (const at of CUTS) for (const other of [null, 'helper']) {
    const [one, two] = [says(0, halves(at)), writes(other ? 0 : 1, halves(FULL.length - at), other)]
    const lines = crossing([one[0], two[0], two[1], one[1], two[2], one[2], two[3], stops(0), stops(other ? 0 : 1, other)])
    clear(lines.join('\n'))
    assert.deepEqual(texts(parsed(lines)), [SHOWN, SHOWN])
  }
})

test('the end of a live text crosses before its block closes, before its full text and before the end of a run', () => {
  const whole = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: FULL.slice(0, 10) }] } }
  for (const last of [stops(0), whole, live('message_start', undefined, {}), { type: 'result', subtype: 'success', is_error: false, result: 'Done.' }]) {
    const lines = crossing([...says(0, [FULL.slice(0, 10)]), last])
    assert.deepEqual(JSON.parse(lines.at(-2)).event.delta, { type: 'text_delta', text: 'QZQZ' })
    assert.equal(JSON.parse(lines.at(-1)).type, last.type)
    assert.deepEqual(texts(parsed(lines)), [FULL.slice(0, 10)])
  }
  assert.deepEqual(texts(parsed(crossing([...says(0, [FULL.slice(0, 10)]), ...writes(1, [FULL.slice(0, 10)])]))), [FULL.slice(0, 10), FULL.slice(0, 10)])
})

test('a lent run without a stored value reads the same on the build computer', () => {
  const said = 'Bearer of a basic plan: “sk” and\n"quotes" \\ stay. 日本語 🚀'
  const written = JSON.stringify(said).slice(1, -1)
  for (let at = 0; at <= written.length; at++) {
    const lines = [
      { type: 'system', subtype: 'init', session_id: 's1', model: 'haiku' }, ...says(0, [said.slice(0, at), said.slice(at)]), { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: said }] } }, stops(0),
      ...writes(1, [written.slice(0, at), `${written.slice(at)}"}`]), { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: '1.md', content: said } }] } }, stops(1),
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1' }] } }, { type: 'result', subtype: 'success', is_error: false, result: said, total_cost_usd: 0.1 },
    ]
    const [before, after] = [parsed(lines), parsed(crossing(lines))]
    assert.deepEqual(texts(after), texts(before))
    assert.deepEqual(...[before, after].map(events => events.filter(({ type }) => !STREAMS.includes(type))))
  }
})

test('a stored value is hidden in every part of a line, however it is written, and the line stays one that can be read', () => {
  const spelled = [...STORED].map(letter => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')
  for (const line of [`{"type":"user","a":"${spelled}"}`, `{"type":"user","${STORED}":[{"b":"x${STORED}y"}]}`, `{"type":"user","a":"${STORED}","a":"x"}`]) {
    const [shown] = crossing([line])
    clear(shown)
    assert.equal(JSON.parse(shown).type, 'user')
  }
  for (let at = 0; at <= spelled.length; at++) {
    const lines = crossing([...writes(0, [spelled.slice(0, at), spelled.slice(at)]), stops(0)])
    clear(lines.join('\n'))
    assert.deepEqual(texts(parsed(lines)), ['[redacted]'])
  }
  const odd = 'made<up>"value'
  assert.deepEqual(texts(parsed(crossing([...writes(0, ['made<up>\\"val', 'ue"}']), stops(0)], [odd]))), ['[redacted]'])
  clear(crossing([`Not a line of JSON: ${STORED}`, JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: STORED } })]).join('\n'))
  assert.equal(JSON.parse(crossing([{ type: 'item.updated', item: { text: `so ${STORED.slice(0, 9)}` } }])[0]).item.text, 'so ')
})

test('the error output of a lent run is hidden, whole letters and all, wherever it is cut', async () => {
  const bytes = Buffer.from(`ừ ${STORED} ừ`)
  for (let at = 0; at <= bytes.length; at++) {
    const pieces = await Array.fromAsync(hiddenText([bytes.subarray(0, at), bytes.subarray(at)], () => [STORED]))
    assert.equal(pieces.join(''), 'ừ [redacted] ừ')
  }
})

const SCRIPTED = `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.400 (Claude Code)'); process.exit(0) }
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', async () => {
  const { run = '', out = '', err = '', files = {}, gone = [], pad = 0, wait = false, code = 0 } = JSON.parse(prompt)
  if (run) eval(run)
  for (const name of gone) fs.unlinkSync(name)
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(name, Buffer.from(content, 'base64'))
  for (const text of [out].flat()) await new Promise(ok => process.stdout.write(text, ok))
  for (let left = pad; left > 0; left -= 65536) await new Promise(ok => process.stdout.write('x'.repeat(65536), ok))
  process.stderr.write(err)
  if (wait) setInterval(() => {}, 1000)
  else process.exitCode = code
})`

async function lender(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-px-script-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const got = { out: [], err: '', crossed: '' }
  const tap = tcp(socket => {
    const [host, port] = ctx.host.reported().address.split(':')
    const through = dial(port, host)
    through.on('data', chunk => { got.crossed += chunk.toString('latin1') })
    for (const [one, other] of [[socket, through], [through, socket]]) one.on('error', () => {}).on('close', () => other.destroy()).pipe(other)
  })
  await new Promise(ok => tap.listen(0, '127.0.0.1', ok))
  t.after(() => tap.close())
  const open = () => ({ proof: PROOF, address: `127.0.0.1:${tap.address().port}`, computer: 'Mac mini' })
  const ctx = await setup(t, { ...options, legan: { open }, host: { ...options.host, commands: { claude: fakeAgent(dir, 'claude', SCRIPTED), codex: 'no-codex' } } })
  ctx.home.writeSources({ own: { address: 'https://models.example', key: STORED } })
  return { ...ctx, got, go: ({ files = {}, ...spec }, more = {}) => ctx.run(JSON.stringify({ ...spec, files: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, Buffer.from(content).toString('base64')])) }), { onLine: line => got.out.push(line), onStderr: chunk => { got.err += chunk }, ...more }) }
}

test('a lent run that ends, fails, stops or loses its connection sends no stored value', POSIX, async t => {
  const out = [...says(0, halves(13)), ...writes(1, [FULL.slice(0, 13)]), { type: 'user', text: FULL }].map(line => `${JSON.stringify(line)}\n`)
  const { got, go, host } = await lender(t)
  const all = () => {
    const said = `${got.out.join('\n')}\n${got.err}`
    got.out = []
    got.err = ''
    return said
  }
  for (const code of [0, 3]) {
    assert.equal((await go({ out: [...out, `A last word: ${STORED}`], err: FULL, code })).code, code)
    assert.equal(got.out.at(-1), 'A last word: [redacted]')
    const said = all()
    assert.ok(said.includes('"partial_json":"QZQZQZQ"'))
    clear(said.replaceAll('"text":"QZQZQZQ"', '').replaceAll('"partial_json":"QZQZQZQ"', ''))
    assert.ok(said.endsWith(`\n${SHOWN}`))
  }
  const quit = new AbortController()
  const stopped = go({ out, err: `${FULL} QZQZ`, wait: true }, { signal: quit.signal })
  stopped.catch(() => {})
  await eventually(() => got.out.length > 6 && got.err, 'the live text')
  quit.abort()
  await assert.rejects(stopped)
  clear(all())
  await eventually(() => host.working() === 0, 'the end of the run')
  const lost = go({ out, err: `${FULL} QZQZ`, wait: true })
  lost.catch(() => {})
  await eventually(() => got.out.length > 6 && got.err, 'the live text')
  await host.close()
  await assert.rejects(lost, refused('proxy_cut', /./))
  clear(all())
  assert.ok(got.crossed.includes('take it') && !got.crossed.includes(STORED))
})

test('a lent run hides each key it has seen, also while the list of keys can’t be read', POSIX, async t => {
  const { got, go, home } = await lender(t)
  const list = join(home.home, 'sources', 'list.json')
  const lost = `require('node:fs').writeFileSync(${JSON.stringify(list)}, '{')`
  await assert.rejects(go({ run: lost, out: `${JSON.stringify({ type: 'user', text: FULL })}\n`, err: FULL, files: { 'b.txt': STORED } }), refused('change_holds_key', /^The file b\.txt holds a key/))
  assert.equal(readFileSync(list, 'utf8'), '{')
  assert.deepEqual([JSON.parse(got.out[0]).text, got.err], [SHOWN, SHOWN])
  assert.ok(!got.crossed.includes(STORED))
})

test('a line that is too long ends a lent run with its reason, and none of it crosses', POSIX, async t => {
  const { got, go } = await lender(t)
  await assert.rejects(go({ out: `{"a":"${STORED}`, pad: LIMITS.line + 65536, wait: true }), refused('proxy_cut', /a line that is too long to read/))
  assert.deepEqual(got.out, [])
  assert.ok(got.crossed && !got.crossed.includes('"a"'))
})

test('the folder of a lent run is named only when it holds no stored value', POSIX, async t => {
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), `legan-${STORED}-`))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const { got, go, repo } = await lender(t, { host: { scratch } })
  await go({ out: '{"a":1}\n', files: { 'b.txt': 'b' } })
  assert.equal(readFileSync(join(repo, 'b.txt'), 'utf8'), 'b')
  assert.deepEqual(got.out, ['{"a":1}'])
  assert.ok(got.crossed.includes('{"a":1}') && !got.crossed.includes(STORED))
})

test('a change that holds a key saved on the computer with the account does not cross, and the reason names the file', POSIX, async t => {
  const { got, go, repo, lines } = await lender(t)
  const before = () => [git(repo, 'status', '--porcelain'), readdirSync(repo)]
  const clean = before()
  for (const [files, words] of [
    [{ 'src/key.txt': `one\n${STORED}\n`, 'b.txt': 'b' }, /^The file src\/key\.txt holds a key that is saved on the computer with the account, so nothing was sent back\. Say in the work order that this key must not be in any file or file name, then build again\.$/],
    [{ 'image.bin': Buffer.concat([Buffer.from([0, 1, 255]), Buffer.from(STORED), Buffer.alloc(200_000)]) }, /^The file image\.bin holds a key/],
    [{ 'long.txt': `${'.'.repeat(65_536 - 64)}${STORED}` }, /^The file long\.txt holds a key/],
    [{ [`${STORED}.txt`]: 'b' }, /^The name of a file holds a key .* Say in the work order that this key must not be in any file or file name, then build again\.$/],
    [{ [`sk-${'a1B2'.repeat(6)}`]: STORED }, /^A file holds a key/],
  ]) {
    await assert.rejects(go({ files }), refused('change_holds_key', words))
    assert.ok(got.crossed && !got.crossed.includes(STORED) && !got.crossed.includes('diff --git'))
    assert.deepEqual(before(), clean)
  }
  clear(lines.join('\n'))
  assert.equal((await go({ files: { 'b.txt': 'b', 'empty.txt': '' } })).code, 0)
  assert.equal(readFileSync(join(repo, 'b.txt'), 'utf8'), 'b')
})

test('a file that held a saved key already stops a change to it, and a change that takes the key out crosses', POSIX, async t => {
  const { home, repo } = await setup(t)
  const at = path => join(repo, path)
  writeFileSync(at('a.txt'), `one\n${STORED}\n`)
  writeFileSync(at('image.bin'), Buffer.from(`\0${STORED}`))
  writeFileSync(at(`${STORED}.txt`), 'b')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'more')
  const from = git(repo, 'rev-parse', 'HEAD').trim()
  const change = async act => {
    const dir = mkdtempSync(join(home.home, 'received-'))
    const { tree, chunks } = await packTree(repo, from, LIMITS)
    const received = await receiveTree(dir, { secrets: [STORED] })
    for await (const chunk of chunks) await received.write(chunk, 'sha1')
    await received.checkout(tree)
    act(path => join(received.work, path))
    return Buffer.concat(await Array.fromAsync(received.patch(tree))).length
  }
  await assert.rejects(change(path => writeFileSync(path('a.txt'), `two\n${STORED}\n`)), refused('change_holds_key', /^The file a\.txt holds a key/))
  assert.ok(await change(path => { writeFileSync(path('a.txt'), 'one\n'); rmSync(path('image.bin')); rmSync(path(`${STORED}.txt`)) }) > 0)
  assert.ok(await change(path => writeFileSync(path('gone.txt'), 'other\n')) > 0)
})

test('a saved key is found in a file wherever its bytes are cut', async () => {
  const files = ['', 'made-up', `x${STORED.slice(0, 20)}`, `ab${STORED}c`, STORED]
  const bytes = Buffer.from(files.map(content => `${'a'.repeat(40)} blob ${content.length}\n${content}\n`).join(''))
  const found = (cuts, values, list = files) => fileHolding(cuts.map((from, at) => bytes.subarray(from, cuts[at + 1])), list, values.map(value => Buffer.from(value)), 1e6)
  for (let at = 0; at <= bytes.length; at++) assert.deepEqual([await found([0, at], [STORED, 'other']), await found([0, at], ['nowhere'])], [files[3], null])
  assert.equal(await found(Array.from(bytes, (_, at) => at), [STORED]), files[3])
  await assert.rejects(found([0], ['nowhere'], [...files, 'one more']), /Couldn’t read/)
  await assert.rejects(fileHolding([bytes.subarray(0, -3)], files, [Buffer.from('nowhere')], 1e6), /Couldn’t read/)
  await assert.rejects(fileHolding([Buffer.from(`${'a'.repeat(40)} missing\n`)], ['x'], [Buffer.from('nowhere')], 1e6), /Couldn’t read/)
})

test('a change that is too large to check does not cross', POSIX, async t => {
  const { home, repo, base } = await setup(t)
  const { tree, chunks } = await packTree(repo, base, LIMITS)
  const received = await receiveTree(mkdtempSync(join(home.home, 'received-')), { secrets: [STORED], limits: { ...LIMITS, tree: 1e6 } })
  for await (const chunk of chunks) await received.write(chunk, 'sha1')
  await received.checkout(tree)
  writeFileSync(join(received.work, 'big.txt'), Buffer.alloc(2e6))
  await assert.rejects(Array.fromAsync(received.patch(tree)), refused('patch_refused', /too much to check for saved keys/))
})
