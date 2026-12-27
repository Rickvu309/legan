import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import test from 'node:test'
import { alive, legan } from '../home.mjs'
import { proxySwitch } from '../proxy-switch.mjs'
import { repo } from '../repos.mjs'
import { SLOW_BUILD } from './builder.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { fakeGitHub } from './fake-github.mjs'
import { repository } from './git-fixture.mjs'
import { eventually, hasPid, pair, pidIn, setup, WIDE } from './harness.mjs'
import { offerUpdate } from './offered.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Legan builds on Linux and macOS' }
const PERSON = { loggedIn: true, authMethod: 'claude.ai', email: 'tuan@kestrel.example', subscriptionType: 'max' }
const agentAt = (pid, person = PERSON) => `
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log(${JSON.stringify(JSON.stringify(person))}); process.exit(0) }
const fs = require('node:fs')
const out = m => console.log(JSON.stringify(m))
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  fs.writeFileSync(${JSON.stringify(pid)}, String(process.pid))
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' })
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.7 } })
  if (prompt.includes('[wait]')) return setInterval(() => {}, 1000)
  const go = prompt.split('[until ')[1]?.split(']')[0]
  while (go && !fs.existsSync(go) && process.kill(${process.pid}, 0)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
  if (prompt.includes('[refused]')) return out({ type: 'result', subtype: 'success', is_error: true, result: 'Failed to authenticate. API Error: 401 OAuth token has expired.' })
  fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n')
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Fixed sum.' })
})`
const network = { allowed: () => true, address: async () => '127.0.0.1' }
const sandbox = { problem: async () => null, contained: (command, { folder, env }) => ({ file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...process.env, ...env } }) }

async function place(t, options = {}) {
  const ctx = await setup(t, { network, sandbox, ...options })
  const pid = join(ctx.dir, 'agent.pid')
  const claude = fakeAgent(ctx.dir, 'worker', agentAt(pid))
  const source = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', source.folder, '--check', 'grep "a + b" src/sum.js'], () => {}), 0)
  const order = (prompt, proxy) => ctx.backend.queueRun({
    target: ctx.config.machineId, folder: 'wo-1', prompt, model: 'haiku',
    work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: source.key, from: null, account: 'acc_1', proxy },
  })
  const last = async (run, ms) => {
    await ctx.backend.settled(run.id, ms)
    return ctx.backend.events(run.id).at(-1)
  }
  const machine = (id = ctx.config.machineId) => ctx.backend.machines.get(id)
  const steps = () => ctx.backend.grants.asked.map(({ step }) => step)
  return { ...ctx, ...source, pid, claude, order, last, machine, steps }
}

const PROOF = 'p'.repeat(43)
const allow = ({ step, signedIn }) => step === 'open' ? { proof: PROOF, address: null, computer: 'This one' } : step === 'redeem' && signedIn ? { run: 'run_1', agent: 'claude', proof: PROOF } : { ok: true }

async function twoComputers(t, own) {
  const b = await place(t)
  const home = legan(join(b.dir, 'account-home'))
  const { machineId } = await pair(b.backend, home)
  proxySwitch(home).turn(true)
  const { createApi } = await import('../api.mjs')
  const lender = b.start({ home, api: createApi(home.readConfig()), commands: { claude: b.claude, codex: join(b.dir, 'none') } })
  await b.backend.until(() => b.machine(machineId).proxy, 30000, 'the proxy address')
  b.start({ commands: { claude: own ? fakeAgent(b.dir, 'own', agentAt(b.pid, own)) : join(b.dir, 'none'), codex: join(b.dir, 'none') } })
  b.backend.grants.answer = asked => asked.step === 'open' ? { proof: PROOF, address: b.machine(machineId).proxy.address, computer: 'Mac mini' } : allow(asked)
  const proxy = { machine: machineId, address: b.machine(machineId).proxy.address, grant: `lgg_${'a'.repeat(43)}` }
  return { ...b, lender, lenderHome: home, accountMachine: () => b.machine(machineId), proxy }
}

test('a caller that hangs up ends the sign-in checks of both programs on the computer with the account', UNIX, async t => {
  const b = await setup(t, { network })
  const stuck = join(b.dir, 'stuck')
  const pidOf = name => join(b.dir, `${name}.checks`)
  const program = (name, version, question) => fakeAgent(b.dir, name, `
if (process.argv.includes('--version')) { console.log('${version}'); process.exit(0) }
if (!process.argv.includes('${question}')) process.exit(1)
const fs = require('node:fs')
if (!fs.existsSync(${JSON.stringify(stuck)})) process.exit(1)
fs.writeFileSync(${JSON.stringify(b.dir)} + '/${name}.checks', String(process.pid))
setInterval(() => {}, 1000)`)
  proxySwitch(b.home).turn(true)
  const { lines } = b.start({ commands: { claude: program('claude', '2.1.347 (Claude Code)', 'auth'), codex: program('codex', 'codex-cli 0.177.3', 'login') } })
  const { proxy } = await b.backend.until(() => b.backend.machines.get(b.config.machineId)?.proxy && b.backend.machines.get(b.config.machineId), WIDE, 'the proxy address')
  b.backend.grants.answer = allow
  writeFileSync(stuck, '')
  const { hostname, port } = new URL(`http://${proxy.address}`)
  const socket = connect(Number(port), hostname)
  t.after(() => socket.destroy())
  socket.on('error', () => {}).resume()
  socket.write(`GET /run HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proxy: 1\r\nauthorization: Bearer lgg_${'a'.repeat(43)}\r\n\r\n`)
  const pids = []
  for (const name of ['claude', 'codex']) {
    await eventually(() => hasPid(pidOf(name)), `the sign-in check of ${name}`)
    pids.push(pidIn(pidOf(name)))
  }
  const began = performance.now()
  socket.end()
  await eventually(() => lines.some(line => /didn’t wait until the run started/.test(line)), 'the end of the call')
  assert.ok(performance.now() - began < 5000, 'no check runs to its own limit')
  await eventually(() => pids.every(pid => !alive(pid)), 'both programs to end')
  assert.deepEqual(b.backend.grants.asked.map(({ step }) => step), ['redeem'])
})

test('a delivery needs no agent here, shows its steps, and ends with the pull request', UNIX, async t => {
  const ctx = await setup(t, { network })
  const hub = fakeGitHub(t)
  ctx.home.writeRepos([hub.repo])
  ctx.start({ commands: { claude: join(ctx.dir, 'none'), codex: join(ctx.dir, 'none'), gh: hub.gh } })
  const send = async work => {
    const run = ctx.backend.queueRun({ agent: null, prompt: null, folder: 'wo-1', work: { ...hub.work, ...work } })
    await ctx.backend.settled(run.id)
    return ctx.backend.events(run.id)
  }
  const events = await send()
  const done = events.at(-1)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(done.pullRequest.url, 'https://github.com/Acme/app/pull/1')
  assert.equal(hub.remote(`refs/heads/${hub.branch}`), hub.head)
  assert.deepEqual(events.filter(e => e.type === 'step').map(e => e.label), ['Checking the repository', `Pushing ${hub.branch}`, 'Opening the pull request'])
  assert.deepEqual(events.filter(e => e.type === 'stepDone').map(e => e.ok), [true, true, true])
  assert.equal((await send({ repository: 'github.com/acme/other' })).at(-1).reason, 'repo_missing')
})

test('a build with the account on this computer runs only after Legan allows it, and reports a refused sign-in', UNIX, async t => {
  const b = await place(t)
  b.start({ commands: { claude: b.claude, codex: join(b.dir, 'none') } })
  await b.backend.until(() => b.machine().accounts?.length, 30000, 'the account')
  assert.deepEqual([b.machine().proxy, b.machine().runsCommands], [null, true])
  b.backend.grants.answer = allow
  const here = { machine: b.config.machineId, address: null, grant: `lgg_${'a'.repeat(43)}` }
  const done = await b.last(b.order('Fix it', here), SLOW_BUILD)
  assert.equal(done.type, 'done', JSON.stringify(done))
  const { signedIn } = b.backend.grants.asked.find(({ step }) => step === 'redeem')
  assert.deepEqual(signedIn.map(({ agent, method }) => [agent, method]), [['claude', 'claude.ai']])
  assert.ok(!JSON.stringify(b.backend.grants.asked).includes('tuan@'))
  await b.backend.until(() => b.steps().includes('finish'), 30000, 'the end of the session')

  const refused = await b.last(b.order('[refused]', here), SLOW_BUILD)
  assert.equal(refused.reason, 'account_expired')
  assert.match(refused.error, /legan account login claude/)
  await b.backend.until(() => Date.parse(b.machine().accounts[0]?.expiresAt) <= Date.now(), 30000, 'the expiry in the poll')

  writeFileSync(b.pid, '')
  b.backend.grants.refuse.redeem = ['account_disconnected', 'This account is no longer connected.']
  const denied = await b.last(b.order('Fix it', here), SLOW_BUILD)
  assert.deepEqual([denied.reason, denied.error], ['account_disconnected', 'This account is no longer connected.'])
  assert.equal(readFileSync(b.pid, 'utf8'), '', 'the agent never started')
})

test('a computer with no agent builds with the account on another one, and its own checks judge the result', UNIX, async t => {
  const b = await twoComputers(t)
  const done = await b.last(b.order('Fix it', b.proxy))
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.deepEqual(done.evidence.files.map(({ path }) => path), ['src/sum.js'])
  assert.equal(done.evidence.checks[0].status, 'passed')

  const refused = await b.last(b.order('[refused]', b.proxy))
  assert.equal(refused.reason, 'account_expired')
  assert.match(refused.error, /on the computer with the account/)
  await b.backend.until(() => Date.parse(b.accountMachine().accounts[0]?.expiresAt) <= Date.now(), 30000, 'the expiry on the account computer')
})

test('a build on a borrowed account changes nothing about the account of the computer that builds', UNIX, async t => {
  const b = await twoComputers(t, { loggedIn: true, authMethod: 'claude.ai', email: 'mai@kestrel.example', subscriptionType: 'pro' })
  await b.backend.until(() => b.machine().accounts?.length, 30000, 'the account of the computer that builds')
  const [own] = b.machine().accounts
  assert.equal((await b.last(b.order('Fix it', b.proxy))).type, 'done')
  assert.equal((await b.last(b.order('[refused]', b.proxy))).reason, 'account_expired')
  await b.backend.until(() => b.accountMachine().left[0]?.used === 70 && Date.parse(b.accountMachine().accounts[0]?.expiresAt) <= Date.now(), 30000, 'both on the account computer')
  const { polls } = b.machine()
  await b.backend.until(() => b.machine().polls > polls + 1, 30000, 'more polls')
  assert.deepEqual([b.machine().accounts, b.machine().left], [[own], []])
})

test('a stop here, and a revoked account computer, each end the agent over there', UNIX, async t => {
  const b = await twoComputers(t)
  const started = async () => {
    await eventually(() => hasPid(b.pid), 'the agent on the other computer')
    return pidIn(b.pid)
  }
  const stopped = b.order('[wait]', b.proxy)
  const first = await started()
  assert.deepEqual(b.lender.runner.busy(), ['1 using an account here from another computer'])
  b.backend.askStop(stopped.id)
  assert.equal((await b.last(stopped)).type, 'stopped')
  await eventually(() => !alive(first), 'the agent to end')
  await eventually(() => b.lender.runner.busy().length === 0, 'the session to end')

  writeFileSync(b.pid, '')
  const cut = b.order('[wait]', b.proxy)
  const second = await started()
  b.accountMachine().revoked = true
  const failed = await b.last(cut)
  assert.equal(failed.type, 'failed', JSON.stringify(failed))
  assert.equal(failed.reason, 'machine_revoked', JSON.stringify(failed))
  await eventually(() => !alive(second), 'the agent to end')
})

test('an update waits for a delivery and goes ahead right after it', UNIX, async t => {
  const ctx = await setup(t, { network })
  const hub = fakeGitHub(t)
  ctx.home.writeRepos([hub.repo])
  const go = join(ctx.dir, 'go')
  const gh = fakeAgent(ctx.dir, 'slow-gh', `const fs = require('node:fs')
while (!fs.existsSync(${JSON.stringify(go)}) && process.kill(${process.pid}, 0)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
process.exit(require('node:child_process').spawnSync(${JSON.stringify(hub.gh)}, process.argv.slice(2), { stdio: 'inherit' }).status)`)
  const { runner } = ctx.start({ commands: { claude: join(ctx.dir, 'none'), codex: join(ctx.dir, 'none'), gh } })
  const run = ctx.backend.queueRun({ agent: null, prompt: null, folder: 'wo-1', work: hub.work })
  await ctx.backend.until(() => ctx.backend.events(run.id).length, 30000, 'the delivery')
  const update = await offerUpdate(t, { ...ctx, runner })
  assert.ok(await update.waitsFor(/\(running\)/))
  writeFileSync(go, '')
  await update.switched()
  ctx.start()
  await ctx.backend.settled(run.id)
  assert.equal(ctx.backend.events(run.id).at(-1).pullRequest.number, 1, 'the result arrives, from this runner or the next')
})

test('an update of the computer with the account waits for the build that uses it, and goes ahead right after', UNIX, async t => {
  const b = await twoComputers(t)
  const go = join(b.dir, 'go')
  const run = b.order(`[until ${go}]`, b.proxy)
  await eventually(() => hasPid(b.pid), 'the agent on the other computer')
  assert.equal(b.lender.runner.runs.size, 0, 'it has no run of its own')
  const update = await offerUpdate(t, { dir: b.dir, home: b.lenderHome, config: b.lenderHome.readConfig(), runner: b.lender.runner })
  assert.ok(await update.waitsFor(/using an account here/))
  writeFileSync(go, '')
  assert.equal((await b.last(run)).type, 'done')
  await update.switched()
})
