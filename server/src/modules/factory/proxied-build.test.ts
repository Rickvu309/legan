import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import type { AgentAccount, Blueprint, CheckTry, Requirement, WorkAttempt, WorkDelivery, WorkOrder, WorkSpec } from '../../../../shared/index.ts'
import { type AccountId, type MachineId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines, type MachinesHandle } from '../machines/index.ts'
import { runs, type RunView, type RunsHandle } from '../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { factory } from './index.ts'
import { markOf } from './revisions.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const REMOTE = 'https://github.com/acme/app.git'
const KEY = 'github.com/acme/app'

const CLAUDE = `const fs = require('node:fs')
const path = require('node:path')
if (process.argv.includes('--version')) { console.log('2.1.400 (Claude Code)'); process.exit(0) }
const who = path.join(__dirname, 'signed-in.json')
if (process.argv.includes('auth')) { const status = fs.readFileSync(who, 'utf8'); console.log(status); process.exit(JSON.parse(status).loggedIn ? 0 : 1) }
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  const isFirst = prompt.includes('HALFWAY') && !fs.existsSync('src/half.js')
  if (isFirst) fs.writeFileSync('src/half.js', 'export const half = 1\\n')
  fs.writeFileSync(path.join(__dirname, 'pid'), String(process.pid))
  const out = m => console.log(JSON.stringify(m))
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' })
  if (isFirst || prompt.includes('[wait]')) return setInterval(() => {}, 1000)
  if (prompt.startsWith('[plan]')) return out({ type: 'result', subtype: 'success', is_error: false, result: '\`\`\`legan\\n' + prompt.slice(6) + '\\n\`\`\`', total_cost_usd: 0.001 })
  fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n')
  for (const [, from, to] of prompt.matchAll(/^\\[move\\] (.+) -> (.+)$/gm)) fs.renameSync(from, to)
  out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text: 'Fixing the sum.' }] } })
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Fixed the sum.', total_cost_usd: 0.001 })
})`

const SANDBOX = `const args = process.argv.slice(2)
const shell = args.indexOf('/bin/sh')
if (shell < 0) process.exit(0)
const { status } = require('node:child_process').spawnSync(args[shell], args.slice(shell + 1), { cwd: args[args.lastIndexOf('--chdir', shell) + 1], stdio: 'inherit', env: { ...process.env, TMPDIR: args[args.lastIndexOf('/tmp', shell) - 1] } })
process.exit(status ?? 1)`

function program(file: string, script: string) {
  writeFileSync(file, `#!${process.execPath}\n${script}`)
  chmodSync(file, 0o755)
  return file
}

async function until<T>(check: () => Promise<T | null | undefined | false> | T | null | undefined | false, label: string, output: () => string, ms = 30_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 100))) {
    const found = await check()
    if (found) return found
  }
  throw new Error(`Timed out waiting for ${label}\n${output()}`)
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const git = (cwd: string, env: Record<string, string>, ...args: string[]) => execFileSync('git', args, { cwd, env: { PATH: process.env['PATH'] ?? '', ...env }, encoding: 'utf8' }).trim()

function repository(dir: string, home: string, more: Record<string, string>) {
  const [folder, bare] = [join(dir, 'app'), join(dir, 'app.git')]
  const env = { HOME: home }
  mkdirSync(join(folder, 'src'), { recursive: true })
  writeFileSync(join(home, '.gitconfig'), `[user]\n\tname = Tuấn Đỗ\n\temail = tuan@kestrel.example\n[init]\n\tdefaultBranch = main\n[url "${bare}"]\n\tinsteadOf = ${REMOTE}\n`)
  writeFileSync(join(folder, 'src/sum.js'), 'export const sum = (a, b) => a - b\n')
  for (const [name, text] of Object.entries(more)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  git(dir, env, 'init', '-q', '--bare', bare)
  git(folder, env, 'init', '-q')
  git(folder, env, 'add', '-A')
  git(folder, env, 'commit', '-qm', 'First')
  git(folder, env, 'remote', 'add', 'origin', REMOTE)
  git(folder, env, 'push', '-q', '-u', 'origin', 'main')
  git(folder, env, 'remote', 'set-head', 'origin', 'main')
  return folder
}

type Sent = { type: string; plan?: unknown[]; result?: { command: string } }

async function setup(t: TestContext, onTheWay: { change?: (event: Sent) => Sent; online?: boolean } = {}, { more = {}, checks = ['grep "a + b" src/sum.js'] }: { more?: Record<string, string>; checks?: string[] } = {}) {
  let handles: { computers: MachinesHandle; runner: RunsHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      use(factory)
      handles = { computers: use(machines), runner: use(runs), records: use(workspace) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory, probe], { loopbackProxies: true, start: new Date() })
  const ticking = setInterval(() => platform.clock.advance(100), 100)
  const fetch = async (request: Request) => {
    if (!onTheWay.change || !request.url.endsWith('/events')) return app.fetch(request)
    const { events = [], ...rest } = (await request.json()) as { events?: Sent[] }
    return app.fetch(new Request(request.url, { method: 'POST', headers: { authorization: request.headers.get('authorization') ?? '', 'content-type': 'application/json' }, body: JSON.stringify({ ...rest, events: events.map(onTheWay.change) }) }))
  }
  const server = serve({ fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-two-computers-'))
  const children: Array<ReturnType<typeof spawn>> = []
  let output = ''
  t.after(async () => {
    clearInterval(ticking)
    for (const child of children) child.kill('SIGKILL')
    await platform.close()
    if ('closeAllConnections' in server) server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  if (!handles) throw new Error('the modules did not start')
  const { computers, runner, records } = handles
  const owner = await testSignIn(app, platform)
  platform.mayBuild(owner.accountId)
  const switched = await app.request('/api/sync/mutations', { method: 'POST', headers: { ...owner.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mutations: [{ mutationId: 'switch', collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled: true } } } } }] }) })
  assert.equal(switched.status, 200)

  function computer(name: string, address: string, claude: string | null) {
    const root = join(dir, name)
    mkdirSync(join(root, 'tmp'), { recursive: true })
    mkdirSync(join(root, 'bin'))
    for (const tool of ['bwrap', 'socat']) program(join(root, 'bin', tool), SANDBOX)
    const tailscale = program(join(root, 'tailscale'), `const fs = require('node:fs')\nif (fs.existsSync(${JSON.stringify(join(root, 'tailscale-down'))})) process.exit(1)\nconsole.log(${JSON.stringify(JSON.stringify({ BackendState: 'Running', Self: { TailscaleIPs: [address] } }))})`)
    const env = { PATH: `${join(root, 'bin')}:${process.env['PATH'] ?? ''}`, HOME: root, TMPDIR: join(root, 'tmp'), LEGAN_HOME: join(root, 'home'), LEGAN_TAILSCALE: tailscale, LEGAN_GH: join(root, 'no-gh'), LEGAN_CLAUDE: claude ?? join(root, 'no-claude'), LEGAN_CODEX: join(root, 'no-codex'), LEGAN_GROK: join(root, 'no-grok') }
    const start = (...args: string[]) => {
      const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      children.push(child)
      let said = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk; output += `[${name}] ${chunk}` })
      return { child, said: () => said, exited: new Promise<number | null>(resolve => child.on('close', resolve)) }
    }
    const cli = async (...args: string[]) => {
      const { said, exited } = start(...args)
      assert.equal(await exited, 0, said())
      return said()
    }
    return { name, root, env, start, cli }
  }

  const tools = join(dir, 'account-tools')
  mkdirSync(tools)
  const signedIn = (status: object) => writeFileSync(join(tools, 'signed-in.json'), JSON.stringify(status))
  const person = { loggedIn: true, authMethod: 'claude.ai', email: 'minh.tran@example.com', orgId: 'org-1', subscriptionType: 'max' }
  signedIn(person)
  const laptop = computer('laptop', '127.77.0.2', null)
  const mac = computer('mac', '127.77.0.3', program(join(tools, 'claude'), CLAUDE))
  const folder = repository(dir, laptop.root, more)
  const machineOf: Record<string, MachineId> = {}
  const pair = async (one: typeof laptop) => {
    const { code } = await computers.createPairingCode(owner.accountId)
    await one.cli('pair', code, '--server', url, '--name', one.name)
    machineOf[one.name] = (JSON.parse(readFileSync(join(one.env.LEGAN_HOME, 'runner.json'), 'utf8')) as { machineId: MachineId }).machineId
  }
  for (const one of [laptop, mac]) await pair(one)
  await laptop.cli('repo', 'add', folder, ...checks.flatMap(check => [onTheWay.online ? '--online-check' : '--check', check]))
  const macRunner = mac.start('start')
  const laptopRunner = laptop.start('start')
  const id = (name: string) => machineOf[name] as MachineId
  const get = (name: string) => computers.get(owner.accountId, id(name))
  await until(async () => (await get('laptop'))?.repos?.length, 'the laptop to report its repository', () => output)
  assert.match(await mac.cli('proxy', 'on'), /The proxy is on at 127\.77\.0\.3:\d+/)
  await until(async () => (await get('mac'))?.proxy, 'the proxy to be reported', () => output)
  const accountsOf = async (accountId: AccountId) => (await records.snapshot(accountId)).records.filter(r => r.collection === 'agentAccounts').map(r => ({ ...(r.data as Omit<AgentAccount, 'id'>), id: r.id }))
  const found = await until(async () => (await accountsOf(owner.accountId)).find(a => a.machine === id('mac')), 'the account to be found', () => output)
  const connect = async () => {
    const connected = await app.request(`/api/machines/${id('mac')}/accounts`, { method: 'POST', headers: { ...owner.headers, 'content-type': 'application/json' }, body: JSON.stringify({ agent: found.agent, method: found.method, label: found.label, person: found.person }) })
    assert.equal(connected.status, 200)
  }
  await connect()
  let attempt = 0
  const build = async (prompt: string): Promise<RunView> => {
    attempt++
    const [account] = await computers.signIns(platform.db, owner.accountId, id('mac'))
    assert.ok(account)
    const work: WorkSpec = { action: 'build', order: 'wor_1', key: 'WO-1', attempt, title: 'Fix the sum', repository: KEY, from: null, account: found.id, proxy: null }
    return runner.start(owner.accountId, { startedBy: owner.accountId, sessionId: 'wo-wor_1', requestId: `attempt-${attempt}`, title: 'WO-1 Fix the sum', message: `Attempt ${attempt}`, prompt, pick: { source: `${account.id}/${account.version}`, model: 'haiku', machine: id('laptop') }, machineId: id('laptop'), work })
  }
  const now = (run: RunView) => runner.get(owner.accountId, run.id)
  const ended = (run: RunView) => until(async () => { const view = await now(run); return view && ['done', 'failed', 'stopped'].includes(view.state) ? view : null }, 'the run to end', () => output)
  const agentStarted = async () => {
    rmSync(join(tools, 'pid'), { force: true })
    return Number(await until(() => existsSync(join(tools, 'pid')) && readFileSync(join(tools, 'pid'), 'utf8'), 'the agent to start', () => output))
  }
  const agentGone = (pid: number) => until(() => !alive(pid), 'the agent to end', () => output)
  return { app, platform, owner, records, computers, runner, laptop, laptopRunner, pair, mac, macRunner, folder, id, get, build, ended, agentStarted, agentGone, signedIn, person, connect, account: found.id, output: () => output }
}

const POSIX = { skip: process.platform === 'win32', timeout: 150_000 }

test('a computer without Claude Code builds a work order with the account on another computer', POSIX, async t => {
  const s = await setup(t)
  const done = await s.ended(await s.build('Fix the sum.'))
  assert.equal(done.state, 'done', `${done.error}\n${s.output()}`)
  const evidence = done.evidence
  assert.ok(evidence)
  assert.deepEqual(evidence.files, [{ path: 'src/sum.js', change: 'modified', added: 1, removed: 1 }])
  assert.deepEqual(evidence.checks.map(({ command, status, exitCode }) => ({ command, status, exitCode })), [{ command: 'grep "a + b" src/sum.js', status: 'passed', exitCode: 0 }])
  assert.equal(git(s.folder, { HOME: s.laptop.root }, 'show', `${evidence.branch}:src/sum.js`), 'export const sum = (a, b) => a + b')
  assert.equal(git(s.folder, { HOME: s.laptop.root }, 'status', '--porcelain'), '')
  assert.deepEqual(readdirSync(join(s.mac.root, 'tmp')), [])
  assert.equal(existsSync(join(s.mac.root, 'home/work')) && readdirSync(join(s.mac.root, 'home/work')).length > 0, false)
  assert.equal(s.output().includes('lgg_'), false)
})

test('a renamed file is kept at its new name in every list of the result, with its old name beside it', POSIX, async t => {
  const s = await setup(t, {}, { more: { 'test/old.sh': 'grep -q sum src/sum.js\n', 'verify.sh': 'grep -q "a + b" src/sum.js\n' }, checks: ['sh check.sh', 'sh "my verify.sh"'] })
  const done = await s.ended(await s.build('[move] test/old.sh -> check.sh\n[move] verify.sh -> my verify.sh'))
  assert.equal(done.state, 'done', `${done.error}\n${s.output()}`)
  const evidence = done.evidence
  assert.ok(evidence)
  assert.deepEqual(evidence.files, [
    { path: 'check.sh', from: 'test/old.sh', change: 'renamed', added: 0, removed: 0 },
    { path: 'my verify.sh', from: 'verify.sh', change: 'renamed', added: 0, removed: 0 },
    { path: 'src/sum.js', change: 'modified', added: 1, removed: 1 },
  ])
  assert.deepEqual(evidence.touched, [{ path: 'check.sh', how: 'decides' }, { path: 'my verify.sh', how: 'decides' }, { path: 'test/old.sh', how: 'deleted' }])
  assert.deepEqual(evidence.checks.map(({ status, reason }) => [status, reason]), [
    ['passed', 'The agent changed check.sh (renamed from test/old.sh), which this check runs.'],
    ['passed', 'The agent changed my verify.sh (renamed from verify.sh), which this check runs.'],
  ])
})

test('a run that is stopped, or loses its account or a computer, ends on both sides and says why', POSIX, async t => {
  const s = await setup(t)
  const stopped = await s.build('[wait]')
  let pid = await s.agentStarted()
  await s.runner.stop(s.owner.accountId, stopped.id)
  assert.equal((await s.ended(stopped)).state, 'stopped')
  await s.agentGone(pid)

  s.signedIn({ ...s.person, email: 'lan.pham@example.com' })
  const swapped = await s.ended(await s.build('Fix the sum.'))
  assert.deepEqual([swapped.state, swapped.reason], ['failed', 'account_changed'], swapped.error ?? '')
  assert.match(swapped.error ?? '', /Someone else is signed in to Claude Code on mac/)
  s.signedIn(s.person)

  const cutOff = await s.build('[wait]')
  pid = await s.agentStarted()
  const disconnected = await s.app.request(`/api/machines/${s.id('mac')}/accounts/${s.account}`, { method: 'DELETE', headers: s.owner.headers })
  assert.equal(disconnected.status, 204)
  const lost = await s.ended(cutOff)
  assert.deepEqual([lost.state, lost.reason], ['failed', 'account_disconnected'], lost.error ?? '')
  await s.agentGone(pid)

  await assert.rejects(s.build('Fix the sum.'), { code: 'cannot_start', message: /Claude Code on “mac” is disconnected/ })

  await s.connect()
  const orphaned = await s.build('[wait]')
  pid = await s.agentStarted()
  const removed = await s.app.request(`/api/machines/${s.id('mac')}`, { method: 'DELETE', headers: s.owner.headers })
  assert.equal(removed.status, 204)
  const gone = await s.ended(orphaned)
  assert.deepEqual([gone.state, gone.reason], ['failed', 'machine_revoked'], gone.error ?? '')
  await s.agentGone(pid)
})

test('a proxy that is off, or a computer that vanishes, fails with its own reason and never falls back', POSIX, async t => {
  const s = await setup(t)
  const held = await s.build('[wait]')
  const pid = await s.agentStarted()
  s.macRunner.child.kill('SIGKILL')
  const vanished = await s.ended(held)
  assert.deepEqual([vanished.state, vanished.reason], ['failed', 'proxy_cut'], vanished.error ?? '')
  const again = s.mac.start('start')
  await s.agentGone(pid)
  await until(async () => /proxy: on/.test(again.said()), 'the proxy to come back', s.output)
  assert.match(await s.mac.cli('proxy', 'off'), /The proxy is off/)
  await until(async () => !(await s.get('mac'))?.proxy, 'the proxy to be gone', s.output)
  await assert.rejects(s.build('Fix the sum.'), { code: 'cannot_start', message: /Run \S*legan proxy on there/ })
})

test('a computer without Claude Code tries the checks on the newest commit of the remote’s default branch, and the result is kept with both', POSIX, async t => {
  const s = await setup(t)
  const env = { HOME: s.laptop.root }
  git(s.folder, env, 'switch', '-qc', 'own-work')
  git(s.folder, env, 'commit', '-q', '--allow-empty', '-m', 'Second')
  git(s.folder, env, 'push', '-q', 'origin', 'own-work:release/next')
  git(`${s.folder}.git`, env, 'symbolic-ref', 'HEAD', 'refs/heads/release/next')
  const pressed = await s.app.request('/api/factory/checks', { method: 'POST', headers: { ...s.owner.headers, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: 't1', machine: s.id('laptop'), repository: KEY }) })
  assert.equal(pressed.status, 200, await pressed.clone().text())
  const { tried } = await pressed.json() as { tried: CheckTry }
  const kept = await until(async () => {
    await s.platform.outbox.drain()
    const found = await s.records.get(s.owner.accountId, 'checkTries', tried.id)
    return found?.data?.state !== 'running' && found?.data
  }, 'the result', s.output)
  assert.deepEqual([kept.state, kept.error, kept.install], ['done', null, null], s.output())
  assert.deepEqual([kept.branch, kept.commit], ['release/next', git(s.folder, env, 'rev-parse', 'own-work')])
  assert.deepEqual(kept.checks.map(({ command, status, exitCode }) => [command, status, exitCode]), [['grep "a + b" src/sum.js', 'failed', 1]])
})

async function ordered(s: Awaited<ReturnType<typeof setup>>, text = 'Add the two numbers.') {
  const { headers } = s.owner
  const post = async <T>(path: string, payload: object): Promise<T> => {
    const response = await s.app.request(`/api/${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(payload) })
    assert.equal(response.status, 200, `${path} ${await response.clone().text()}`)
    return await response.json() as T
  }
  const project = 'sums'
  await post('sync/mutations', { mutations: [{ mutationId: 'project', collection: 'projects', id: project, op: 'put', data: { id: project, name: 'Sums' } }] })
  const spec = { project, title: 'Fix the sum', body: [{ id: 'b1', type: 'p', text }] }
  const criteria = [{ id: 'c1', text: 'One plus two equals three.' }]
  const { requirement } = await post<{ requirement: Requirement }>('factory/requirements', { ...spec, requestId: 'r1', criteria })
  const { blueprint } = await post<{ blueprint: Blueprint }>('factory/blueprints', { ...spec, requestId: 'b1', requirements: [requirement.id] })
  await post(`factory/blueprints/${blueprint.id}/approve`, { requestId: 'approve', marks: { [blueprint.id]: markOf(blueprint), [requirement.id]: markOf(requirement) } })
  const { workOrder } = await post<{ workOrder: WorkOrder }>('factory/work-orders', { ...spec, requestId: 'w1', blueprint: blueprint.id, criteria, outOfScope: 'Other operations.', repository: KEY })
  const path = `factory/work-orders/${workOrder.id}`
  await post(`${path}/ready`, { requestId: 'ready' })
  return { post, order: workOrder.id, path }
}

async function linkedAgain(t: TestContext) {
  const s = await setup(t, { online: true })
  const { accountId } = s.owner
  const { post, path } = await ordered(s)
  const machine = s.id('laptop')
  const [account] = await s.computers.signIns(s.platform.db, accountId, s.id('mac'))
  assert.ok(account)
  const { attempt } = await post<{ attempt: WorkAttempt }>(`${path}/attempts`, { requestId: 'build', pick: { machine, source: `${account.id}/${account.version}`, model: 'haiku' } })
  const read = async () => {
    await s.platform.outbox.drain()
    return (await s.records.get(accountId, 'workAttempts', attempt.id))?.data
  }
  const built = await until(async () => {
    const one = await read()
    return one && ['done', 'failed', 'stopped'].includes(one.state) && one
  }, 'the build', s.output)
  assert.equal(built.state, 'done', built.error ?? s.output())
  assert.equal(built.target.machine, machine)
  assert.ok(built.evidence)
  const { head, branch, checks } = built.evidence
  assert.ok(head)
  assert.deepEqual(checks.map(check => [check.online, check.status]), [[true, 'not_run']])
  s.laptopRunner.child.kill('SIGTERM')
  await s.laptopRunner.exited
  await s.pair(s.laptop)
  assert.notEqual(s.id('laptop'), machine)
  const env = { HOME: s.laptop.root }
  for (const ref of [`refs/heads/${branch}`, `refs/${branch}`]) assert.equal(git(s.folder, env, 'rev-parse', ref), head)
  assert.equal(git(s.folder, env, 'show', `${head}:src/sum.js`), 'export const sum = (a, b) => a + b')
  s.laptop.start('start')
  await until(async () => (await s.get('laptop'))?.repos?.some(repo => repo.key === KEY), 'the repository after linking again', s.output)
  t.diagnostic(`The new entry reports the repository and both Git refs still hold ${head}.`)
  return { s, post, read, attempt, branch, head, env }
}

test('a build that works moves to another computer, and the agent there goes on from the files the first one had written', POSIX, async t => {
  const s = await setup(t)
  const { accountId } = s.owner
  const env = { HOME: s.mac.root }
  writeFileSync(join(s.mac.root, '.gitconfig'), readFileSync(join(s.laptop.root, '.gitconfig')))
  const own = join(s.mac.root, 'app')
  git(s.mac.root, env, 'clone', '-q', REMOTE, own)
  await s.mac.cli('repo', 'add', own, '--check', 'grep "a + b" src/sum.js')
  await until(async () => (await s.get('mac'))?.repos?.length, 'the mac to report its repository', s.output)
  const { post, order, path } = await ordered(s, 'Add the two numbers. HALFWAY')
  const [account] = await s.computers.signIns(s.platform.db, accountId, s.id('mac'))
  assert.ok(account)
  const pick = { source: `${account.id}/${account.version}`, model: 'haiku' }
  const read = async (n: number) => {
    await s.platform.outbox.drain()
    return (await s.records.get(accountId, 'workAttempts', `${order}:${n}`))?.data
  }
  await post(`${path}/attempts`, { requestId: 'build', pick: { ...pick, machine: s.id('mac') } })
  const pid = await s.agentStarted()
  await until(async () => (await read(1))?.state === 'running', 'the first attempt to run', s.output)
  await post(`factory/attempts/${order}:1/move`, { requestId: 'move', pick: { ...pick, machine: s.id('laptop') } })
  await s.agentGone(pid)
  const built = await until(async () => {
    const one = await read(2)
    return one && ['done', 'failed', 'stopped'].includes(one.state) && one
  }, 'the second attempt', s.output, 60_000)
  const { unfinished } = (await read(1))!
  assert.equal(unfinished && 'files' in unfinished ? unfinished.files : null, 1, JSON.stringify(unfinished))
  assert.equal(built.state, 'done', built.error ?? s.output())
  assert.deepEqual([built.target.machine, built.builtOn?.unfinished, (await read(1))?.moving?.state], [s.id('laptop'), true, 'moved'])
  assert.deepEqual(built.evidence?.files.map(({ path: file }) => file), ['src/half.js', 'src/sum.js'])
  assert.deepEqual(built.evidence?.checks.map(({ status }) => status), ['passed'])
  assert.equal(git(s.folder, { HOME: s.laptop.root }, 'show', `${built.evidence?.branch}:src/half.js`), 'export const half = 1')
})

test('a stopped build that used an account on another computer keeps its files, and “Go on” starts from them', POSIX, async t => {
  const s = await setup(t)
  const { accountId } = s.owner
  const { post, order, path } = await ordered(s, 'Add the two numbers. HALFWAY')
  const [account] = await s.computers.signIns(s.platform.db, accountId, s.id('mac'))
  assert.ok(account)
  const pick = { source: `${account.id}/${account.version}`, model: 'haiku', machine: s.id('laptop') }
  const read = async (n: number) => {
    await s.platform.outbox.drain()
    return (await s.records.get(accountId, 'workAttempts', `${order}:${n}`))?.data
  }
  const { attempt } = await post<{ attempt: WorkAttempt }>(`${path}/attempts`, { requestId: 'build', pick })
  const pid = await s.agentStarted()
  await until(async () => (await read(1))?.state === 'running', 'the first attempt to run', s.output)
  await s.runner.stop(accountId, attempt.run as RunView['id'])
  await until(async () => (await read(1))?.state === 'stopped', 'the page to say that it stopped', s.output, 5_000)
  await s.agentGone(pid)
  const left = await until(async () => (await read(1))?.unfinished, 'the files to come back', s.output)
  assert.equal('files' in left ? left.files : null, 1, JSON.stringify(left))
  await post(`${path}/attempts`, { requestId: 'go-on', pick, from: 'unfinished' })
  const built = await until(async () => {
    const one = await read(2)
    return one && ['done', 'failed', 'stopped'].includes(one.state) && one
  }, 'the second attempt', s.output, 60_000)
  assert.equal(built.state, 'done', built.error ?? s.output())
  assert.deepEqual([built.builtOn?.unfinished, built.evidence?.files.map(({ path: file }) => file)], [true, ['src/half.js', 'src/sum.js']])
})

test('online checks use the built commit after the same computer is linked again', POSIX, async t => {
  const { s, post, read, attempt, head } = await linkedAgain(t)
  await post(`factory/attempts/${attempt.id}/checks`, { requestId: 'again' })
  const checked = await until(async () => {
    const one = await read()
    return one?.press && one.press.state !== 'running' && one
  }, 'the online checks', s.output)
  assert.equal(checked.press?.state, 'done', checked.press?.error ?? s.output())
  assert.equal(checked.evidence?.head, head)
  assert.deepEqual(checked.evidence?.checks.map(check => [check.online, check.status]), [[true, 'passed']])
})

test('delivery asks for another build when the branch is gone after the same computer is linked again', POSIX, async t => {
  const { s, post, attempt, branch, head, env } = await linkedAgain(t)
  const path = `factory/attempts/${attempt.id}`
  await post(`${path}/review`, { requestId: 'accept', after: null, decision: 'accepted', changesShown: true, acceptUnproved: true, criteria: [{ id: 'c1', verdict: 'met' }] })
  git(s.folder, env, 'update-ref', '-d', `refs/heads/${branch}`, head)
  assert.equal(git(s.folder, env, 'rev-parse', `refs/${branch}`), head)
  const { delivery } = await post<{ delivery: WorkDelivery }>(`${path}/deliver`, { requestId: 'deliver' })
  const ended = await until(async () => {
    await s.platform.outbox.drain()
    const one = (await s.records.get(s.owner.accountId, 'workDeliveries', delivery.id))?.data
    return one?.endedAt ? one : null
  }, 'the delivery to end', s.output)
  assert.deepEqual([ended.state, ended.reason, ended.error], ['failed', 'commit_missing', `The accepted commit ${head.slice(0, 7)} is no longer in acme/app on this computer. Build the work order again to deliver it.`])
})

test('a plan or a result that Legan can not take ends the test at once with a reason, runs nothing more, and the next test works', POSIX, async t => {
  const onTheWay: { change?: (event: Sent) => Sent } = {}
  const s = await setup(t, onTheWay)
  const env = { HOME: s.laptop.root }
  writeFileSync(join(s.mac.root, '.gitconfig'), readFileSync(join(s.laptop.root, '.gitconfig')))
  await s.mac.cli('repo', 'add', s.folder)
  await until(async () => (await s.get('mac'))?.repos?.length, 'the mac to report its repository', s.output)
  const commit = git(s.folder, env, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'The attempt')
  git(s.folder, env, 'branch', 'legan/wo-1-attempt-1', commit)
  const [account] = await s.computers.signIns(s.platform.db, s.owner.accountId, s.id('mac'))
  assert.ok(account)
  let n = 0
  const tested = async (change?: (event: Sent) => Sent) => {
    n++
    const [first, second] = ['first', 'second'].map(name => join(s.mac.root, `${name}-${n}`))
    if (change) onTheWay.change = change
    else delete onTheWay.change
    const commands = [`touch ${first}`, `sleep 2; touch ${second}`].map((command, i) => ({ n: i + 1, command, expected: 'It holds.' }))
    const asked = Date.now()
    const run = await s.runner.start(s.owner.accountId, {
      startedBy: s.owner.accountId, sessionId: 'test-trn_1', requestId: `test-${n}`, message: 'Test attempt 1', prompt: `[plan]${JSON.stringify({ commands })}`, pick: { source: `${account.id}/${account.version}`, model: 'haiku', machine: s.id('mac') }, machineId: s.id('mac'),
      work: { action: 'test', order: 'wor_1', key: 'WO-1', attempt: 1, testRun: 'trn_1', repository: KEY, commit, cases: ['c1', 'c2'], account: s.account, proxy: null },
    })
    const end = await s.ended(run)
    const took = Date.now() - asked
    await new Promise(resolve => setTimeout(resolve, 3500))
    return { state: end.state, reason: end.reason, says: end.error, plan: end.tests?.plan.length ?? null, ran: end.tests?.ran.length ?? null, files: [first, second].map(file => existsSync(String(file))), quick: took < 30_000 }
  }
  const says = 'The computer finished, but Legan couldn’t read what it reported, so this doesn’t count as done. Update Legan on that computer, then try again.'
  assert.deepEqual(await tested(event => (event.plan ? { ...event, plan: event.plan.slice(1) } : event)), { state: 'failed', reason: 'report_unreadable', says, plan: null, ran: null, files: [false, false], quick: true }, s.output())
  assert.deepEqual(await tested(event => (event.result ? { ...event, result: { ...event.result, command: 'true' } } : event)), { state: 'failed', reason: 'report_unreadable', says, plan: 2, ran: 0, files: [true, false], quick: true }, s.output())
  assert.deepEqual(await tested(), { state: 'done', reason: null, says: null, plan: 2, ran: 2, files: [true, true], quick: true }, s.output())
})

test('a GitHub read from the real runner keeps emoji, Persian and examples of markup through the server', POSIX, async t => {
  const s = await setup(t)
  const body = '👨‍👩‍👧‍👦 می‌روم ❤️ `<!--example-->` and <!-- unfinished'
  const issue = { kind: 'Issue', number: 7, state: 'OPEN', url: `https://${KEY}/issues/7`, title: body, body, author: { login: 'dev' }, comments: { totalCount: 1, nodes: [{ body }] } }
  const data = { repository: { nameWithOwner: 'acme/app', hasIssuesEnabled: true, issueOrPullRequest: issue } }
  program(s.laptop.env.LEGAN_GH, `if (process.argv[3] !== 'graphql') process.exit(1)
console.log(${JSON.stringify(JSON.stringify({ data }))})`)
  const account = s.owner.accountId
  const run = await s.runner.start(account, { startedBy: account, sessionId: 'issue', requestId: 'read', message: 'Read GitHub issues', machineId: s.id('laptop'), work: { action: 'issues', repository: KEY, order: null, key: null, attempt: null, query: 7 } })
  const ended = await s.ended(run)
  assert.equal(ended.state, 'done', ended.error ?? s.output())
  const result = (await s.runner.issueRead(account, account, run.id))?.result
  assert.ok(result && 'issue' in result)
  const kept = result.issue
  assert.deepEqual([kept.title, kept.text, kept.comments[0]?.text], [body, body, body])
})
