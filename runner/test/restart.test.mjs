import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test, { describe } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildInstall } from '../install/build.mjs'
import { legan } from '../home.mjs'
import { quotedByBash } from '../launcher.mjs'
import { errorLine, redact } from '../redact.mjs'
import { restarts, within } from '../restart.mjs'
import { createUpdater, goBack } from '../update.mjs'
import { HOURS, ownClock } from './clock.mjs'
import { calls } from './fake-agents.mjs'
import { alive, eventually, NO_TAILSCALE, pidIn, setup, WIDE } from './harness.mjs'
import { startMadeUp } from './installer.mjs'
import { ciOnly } from './real-processes.mjs'

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const POSIX = { skip: process.platform === 'win32' && 'uses links and signals of Linux and macOS' }
const BAD_AGENT = { toString: 1, valueOf: 1 }

const FAULT = String.raw`import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const every = globalThis.setInterval
globalThis.setInterval = function (...given) {
  const mark = join(process.env.LEGAN_HOME ?? '', 'made-up-fault')
  const fault = Object.assign(new Error('ELOOP: too many symbolic links encountered, stat ' + mark), { code: 'ELOOP' })
  Error.captureStackTrace(fault, globalThis.setInterval)
  if (/^ +at .*runner\.mjs:/.test(fault.stack.split('\n')[1])) {
    globalThis.setInterval = every
    writeFileSync(join(import.meta.dirname, 'options'), process.env.NODE_OPTIONS)
    const look = () => { if (existsSync(mark)) throw fault }
    look()
    every(look, 2000).unref()
  }
  return every(...given)
}`

function begin(t, ctx, command = 'service', env = {}, cli = CLI) {
  const faultFile = join(ctx.dir, 'fault.mjs')
  writeFileSync(faultFile, FAULT)
  const options = [process.env.NODE_OPTIONS, `--import=${pathToFileURL(faultFile)}`, env.NODE_OPTIONS].filter(Boolean).join(' ')
  const child = spawn(process.execPath, [cli, command], { env: { ...process.env, LEGAN_TAILSCALE: NO_TAILSCALE, CLAUDE_CONFIG_DIR: join(ctx.dir, 'own-settings'), LEGAN_HOME: ctx.home.home, LEGAN_CLAUDE: ctx.commands.claude, LEGAN_CODEX: ctx.commands.codex, LEGAN_GH: ctx.commands.gh, ...env, NODE_OPTIONS: options }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', text => { output += text })
  t.after(() => child.kill('SIGKILL'))
  return { child, output: () => output, exited: new Promise(ok => child.once('exit', (code, signal) => ok(signal ?? code))) }
}

const logOf = ctx => existsSync(ctx.home.log) ? readFileSync(ctx.home.log, 'utf8') : ''
const machine = ctx => ctx.backend.machines.get(ctx.config.machineId)
const polling = ctx => { const from = machine(ctx).polls; return eventually(() => machine(ctx).polls > from + 1, 'polls') }
const markOf = ctx => join(ctx.home.home, 'made-up-fault')
const breakIt = ctx => writeFileSync(markOf(ctx), '')
const repairIt = ctx => rmSync(markOf(ctx))
const failures = ctx => join(ctx.home.home, 'runner', 'failures')
const failedBefore = (ctx, count) => { mkdirSync(join(ctx.home.home, 'runner'), { recursive: true }); writeFileSync(failures(ctx), String(count)) }

const FAILS = text => text.replace('async run() {', "async run() {\n      throw new Error('made up for this test')")

function made(dist, version, change) {
  const { manifest } = buildInstall(dist, { version })
  if (!change) return
  const file = join(dist, 'runner', version, 'runner.mjs')
  const text = change(readFileSync(file, 'utf8'))
  assert.notEqual(text, readFileSync(file, 'utf8'))
  writeFileSync(file, text)
  const files = manifest.files.map(one => one.path === 'runner.mjs' ? { ...one, sha256: createHash('sha256').update(text).digest('hex') } : one)
  writeFileSync(join(dist, 'runner', 'manifest.json'), JSON.stringify({ ...manifest, files }))
}

async function installedWith(t, ctx, version, { asked = [], change } = {}) {
  const root = join(ctx.home.home, 'runner')
  mkdirSync(join(root, '0.0.1'), { recursive: true })
  symlinkSync(join(root, '0.0.1'), join(root, 'current'), 'junction')
  const dist = join(ctx.dir, 'dist')
  made(dist, version, change)
  const site = createServer((req, res) => {
    asked.push(req.url)
    try { res.end(readFileSync(join(dist, new URL(req.url, 'http://x').pathname))) } catch { res.writeHead(404).end() }
  })
  await new Promise(ok => site.listen(0, '127.0.0.1', ok))
  t.after(() => new Promise(ok => { site.close(ok); site.closeAllConnections() }))
  writeFileSync(join(ctx.home.home, 'downloads'), `http://127.0.0.1:${site.address().port}`)
  return () => realpathSync(join(root, 'current')).split(/[\\/]/).at(-1)
}

function startsOn(t, ctx, version) {
  const root = join(ctx.home.home, 'runner')
  made(join(ctx.dir, 'first'), version)
  cpSync(join(ctx.dir, 'first/runner', version), join(root, version), { recursive: true })
  unlinkSync(join(root, 'current'))
  symlinkSync(join(root, version), join(root, 'current'), 'junction')
  return () => begin(t, ctx, 'service', {}, join(root, 'current/cli.mjs'))
}

test('an error nobody caught ends the service with a failed exit and one line that names it, without a token, an address or a personal path', POSIX, async t => {
  const ctx = await setup(t)
  const run = begin(t, ctx)
  await polling(ctx)
  breakIt(ctx)
  assert.equal(await run.exited, 1)
  const lines = logOf(ctx).split('\n').filter(line => line.includes('stopped on an error'))
  assert.equal(lines.length, 1)
  assert.match(lines[0], /ELOOP.*\| at .*runner\.mjs:\d+:\d+/)
  for (const secret of [ctx.config.token, ctx.backend.url, ctx.dir, homedir()]) assert.ok(!lines[0].includes(secret), lines[0])
  repairIt(ctx)
  begin(t, ctx)
  await polling(ctx)
})

test('an error that names the key of an AI address is logged without that key', POSIX, async t => {
  const ctx = await setup(t)
  const key = 'made up key for this test'.replaceAll(' ', '-')
  ctx.home.writeSources({ 'source-1': { agent: 'claude', address: 'https://ai.example.com', key } })
  const throwing = `data:text/javascript,${encodeURIComponent(`process.on('SIGUSR2', () => { throw new Error('refused <${key}>') })`)}`
  const run = begin(t, ctx, 'service', { NODE_OPTIONS: `--import=${throwing}` })
  await polling(ctx)
  const options = readFileSync(join(ctx.dir, 'options'), 'utf8')
  for (const part of ['only-made-up.cjs', 'fault.mjs', throwing]) assert.ok(options.includes(part), `a started service has ${part.slice(0, 40)}`)
  run.child.kill('SIGUSR2')
  assert.equal(await run.exited, 1)
  assert.match(logOf(ctx), /stopped on an error.*refused <\[redacted\]>/)
  assert.ok(!logOf(ctx).includes(key))
})

test('an error in the loop ends the run with that error, and the service has nothing to call a success', async t => {
  const ctx = await setup(t, { backend: { newest: '9.0.0' } })
  const { ended } = ctx.start({ onNewest: () => { throw new Error('the hint broke') } })
  await assert.rejects(ended, /the hint broke/)
})

test('a service that can’t even write its log ends with a failed exit, and says why on its error output', POSIX, async t => {
  const ctx = await setup(t)
  mkdirSync(ctx.home.log)
  const run = begin(t, ctx)
  await polling(ctx)
  breakIt(ctx)
  assert.equal(await run.exited, 1)
  assert.match(run.output(), /stopped on an error.*ELOOP/)
})

test('a command that can’t be followed is logged, its work is given up, and the rest of the answer and the next poll go on', async t => {
  const ctx = await setup(t)
  const { runner, lines } = ctx.start()
  await polling(ctx)
  const bad = ctx.backend.queueRun({ prompt: 'x', folder: 'bad-1', agent: BAD_AGENT })
  const good = ctx.backend.queueRun({ prompt: 'write a note', folder: 'good-1' })
  await ctx.backend.settled(good.id)
  assert.equal(good.status, 'done')
  await ctx.backend.settled(bad.id)
  assert.equal(bad.status, 'failed')
  await eventually(() => !runner.runs.has(bad.id), 'the bad work to be let go')
  assert.deepEqual(runner.busy(), [])
  assert.equal(lines.filter(line => line.startsWith('Couldn\'t follow a command from the server: TypeError')).length, 1)
  await polling(ctx)
})

test('work that was running when the service stopped on an error is ended, reported once, and not started again', POSIX, async t => {
  const ctx = await setup(t)
  const run = begin(t, ctx)
  const work = ctx.backend.queueRun({ prompt: '[wait]', folder: 'crash-1' })
  await ctx.backend.until(() => ctx.backend.events(work.id).some(event => event.type === 'started'), WIDE, 'the work to start')
  const [{ pid }] = calls(ctx.dir)
  breakIt(ctx)
  assert.equal(await run.exited, 1)
  await eventually(() => !alive(pid), 'the agent to end')
  repairIt(ctx)
  begin(t, ctx)
  await ctx.backend.settled(work.id)
  assert.deepEqual(ctx.backend.events(work.id).filter(event => event.type === 'failed').map(event => event.reason), ['runner_restarted'])
  assert.equal(calls(ctx.dir).length, 1)
})

test('a config that is damaged is a failed exit, and a computer that was never connected ends quietly', async t => {
  const ctx = await setup(t)
  const file = join(ctx.home.home, 'runner.json')
  for (const damaged of ['', '{', '{}', 'null']) {
    writeFileSync(file, damaged)
    rmSync(failures(ctx), { force: true })
    assert.equal(await begin(t, ctx).exited, 1, JSON.stringify(damaged))
  }
  rmSync(file)
  assert.equal(await begin(t, ctx).exited, 0)
})

test('a runner that keeps failing waits longer each time, and a stop ends that wait at once', POSIX, async t => {
  const ctx = await setup(t)
  breakIt(ctx)
  failedBefore(ctx, 5)
  const run = begin(t, ctx)
  await eventually(() => logOf(ctx).includes('waits 300 seconds'), 'the wait')
  const asked = performance.now()
  run.child.kill('SIGTERM')
  assert.equal(await run.exited, 130)
  assert.ok(performance.now() - asked < 5000)
})

test('a runner that fails at every start still takes a newer version, without waiting for the pause', POSIX, async t => {
  const ctx = await setup(t)
  const current = await installedWith(t, ctx, '99.0.0')
  breakIt(ctx)
  failedBefore(ctx, 5)
  assert.equal(await begin(t, ctx).exited, 75)
  assert.equal(current(), '99.0.0')
})

test('a switch that fails on a working runner is logged once, the old version goes on, and the next regular check tries again', POSIX, async t => {
  const ctx = await setup(t)
  const current = await installedWith(t, ctx, '99.0.0')
  const obstacle = join(ctx.home.home, 'runner', `current.${process.pid}.tmp`)
  mkdirSync(obstacle)
  const lines = []
  let closed = 0
  let hints = 0
  const updater = createUpdater({ home: ctx.home, config: ctx.config, version: '0.0.1', log: line => lines.push(line), firstMs: 1, everyMs: 1500, idleMs: 5, later: () => { hints++ } })
  updater.watch({ busy: () => [], close: async () => { closed++ } })
  const failed = () => lines.filter(line => line.startsWith("Couldn't switch to Legan runner 99.0.0.")).length
  await eventually(failed, 'the failed switch')
  updater.hear('99.0.0')
  await new Promise(ok => setTimeout(ok, 100))
  assert.deepEqual([failed(), closed, hints, updater.switched(), current()], [1, 0, 0, false, '0.0.1'])
  rmSync(obstacle, { recursive: true })
  await eventually(() => closed, 'the next check')
  assert.deepEqual([closed, updater.switched(), current()], [1, true, '99.0.0'])
})

test('a wait for something that never ends has an end', async () => {
  assert.equal(await within(new Promise(() => {}), 20), undefined)
  assert.equal(await within(Promise.resolve(true), 60_000), true)
})

describe('ends and starts that take their real time', { concurrency: 4 }, () => {
  test('a service that stops on an error has ended an agent that does not listen, and what it started, before it leaves', POSIX, async t => {
    const ctx = await setup(t)
    const run = begin(t, ctx)
    const work = ctx.backend.queueRun({ prompt: '[leaves] [wait] [ignore-term]', folder: 'crash-2' })
    await ctx.backend.until(() => ctx.backend.events(work.id).some(event => event.type === 'started'), WIDE, 'the work to start')
    const pids = [calls(ctx.dir)[0].pid, pidIn(join(ctx.home.tasks, 'crash-2', 'left.pid'))]
    t.after(() => { for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL') })
    assert.deepEqual(pids.map(alive), [true, true])
    breakIt(ctx)
    assert.equal(await run.exited, 1)
    assert.deepEqual(pids.map(alive), [false, false])
  })

  test('a switch that fails while the runner comes back is logged, and the end is still a failed exit after the pause', POSIX, async t => {
    const ctx = await setup(t)
    const current = await installedWith(t, ctx, '99.0.0')
    breakIt(ctx)
    failedBefore(ctx, 1)
    const run = begin(t, ctx)
    mkdirSync(join(ctx.home.home, 'runner', `current.${run.child.pid}.tmp`))
    assert.equal(await run.exited, 1)
    assert.equal(current(), '0.0.1')
    assert.match(logOf(ctx), /waits 10 seconds[^]*Couldn't switch to the newer version: .*current/)
  })

  test('a runner that finds another one at work leaves the version and the record of stops alone, and waits a minute each time', POSIX, async t => {
    const ctx = await setup(t)
    const asked = []
    const current = await installedWith(t, ctx, '99.0.0', { asked })
    ctx.start()
    await polling(ctx)
    const record = ' {"count": 5, "to": "0.0.2", "from": "0.0.1", "tries": 2, "skip": "0.0.3"}\n'
    failedBefore(ctx, record)
    for (const time of [1, 2, 3, 4]) {
      const run = begin(t, ctx)
      await eventually(() => logOf(ctx).split('waits 60 seconds').length > time, 'the wait')
      if (time === 4) await new Promise(ok => setTimeout(ok, 12_000))
      assert.deepEqual([current(), asked, readFileSync(failures(ctx), 'utf8')], ['0.0.1', [], record])
      assert.equal(run.child.exitCode, null)
      run.child.kill('SIGTERM')
      assert.equal(await run.exited, 130)
    }
    assert.equal(logOf(ctx).match(/ waits /g).length, 4)
    await polling(ctx)
  })

  test('a version that keeps stopping gives way to the last one that worked well, not to the one between them, and a newer one is still taken', POSIX, async t => {
    const ctx = await setup(t)
    const current = await installedWith(t, ctx, '98.0.0')
    const service = startsOn(t, ctx, '97.0.0')
    const next = async () => [await service().exited, current()]
    const publish = (version, change) => made(join(ctx.dir, 'dist'), version, change)
    const ends = [await next()]
    publish('99.0.0', FAILS)
    for (let i = 0; i < 4; i++) ends.push(await next())
    publish('99.0.1')
    ends.push(await next())
    assert.deepEqual(ends, [[75, '98.0.0'], [75, '99.0.0'], [1, '99.0.0'], [1, '99.0.0'], [75, '97.0.0'], [75, '99.0.1']])
  })

  test('a version that keeps stopping before it worked well gives way to the one before it, and is not taken again', POSIX, async t => {
    const ctx = await setup(t)
    const asked = []
    const current = await installedWith(t, ctx, '99.0.0', { asked, change: FAILS })
    const service = startsOn(t, ctx, '98.0.0')
    const ends = []
    for (let i = 0; i < 4; i++) ends.push([await service().exited, current()])
    assert.deepEqual(ends, [[75, '99.0.0'], [1, '99.0.0'], [1, '99.0.0'], [75, '98.0.0']])
    assert.equal(logOf(ctx).match(/goes back to 98\.0\.0 until a newer version is out/g).length, 1)
    asked.length = 0
    const run = service()
    await polling(ctx)
    await eventually(() => asked.length, 'the next check', WIDE)
    await polling(ctx)
    assert.deepEqual([asked, current()], [['/runner/manifest.json'], '98.0.0'])
    assert.deepEqual([machine(ctx).version, machine(ctx).notTaken], ['98.0.0', { version: '99.0.0', why: 'went_back' }])
    run.child.kill('SIGTERM')
    assert.equal(await run.exited, 130)
  })

  test('after an update the old process ends, also when a child of an agent command stays behind', POSIX, async t => {
    const ctx = await setup(t)
    const current = await installedWith(t, ctx, '99.0.0')
    const left = join(ctx.dir, 'left.pid')
    const codex = join(ctx.dir, 'codex-that-leaves')
    writeFileSync(codex, `#!/bin/sh\ncase "$*" in --version) echo codex 0.150.0;; login*) echo Logged in using ChatGPT;; *app-server) (trap "" TERM HUP; echo $$ > ${left}; exec sleep 600) & wait;; *) exit 1;; esac\n`, { mode: 0o755 })
    const run = begin(t, ctx, 'service', { LEGAN_CODEX: codex })
    assert.equal(await run.exited, 75)
    assert.equal(current(), '99.0.0')
  })

  test('a service goes on as the same process when the list of repositories becomes a link to itself, and says so once', POSIX, async t => {
    const ctx = await setup(t)
    ctx.home.writeRepos([])
    const run = begin(t, ctx)
    await polling(ctx)
    const said = text => logOf(ctx).split('\n').filter(line => line.includes(text)).length
    const held = () => readFileSync(join(ctx.home.home, 'runner.lock'), 'utf8')
    assert.equal(held(), String(run.child.pid))
    rmSync(ctx.home.repos)
    symlinkSync('repos.json', ctx.home.repos)
    await eventually(() => said("Couldn't read the repositories on this computer"), 'the line about the list')
    await sleep(7000)
    await polling(ctx)
    assert.deepEqual([run.child.exitCode, run.child.signalCode, held()], [null, null, String(run.child.pid)])
    assert.deepEqual([said("Couldn't read the repositories on this computer"), said('starting.'), said('stopped on an error'), existsSync(failures(ctx))], [1, 1, 0, false])
  })

  test('the background way on starts the runner again after an error', POSIX, async t => {
    const ctx = await setup(t)
    breakIt(ctx)
    const run = begin(t, ctx, 'background')
    await eventually(() => logOf(ctx).includes('The runner ended (exit 1)'), 'the first end')
    repairIt(ctx)
    await polling(ctx)
    run.child.kill('SIGTERM')
    assert.equal(await run.exited, 0)
  })
})

test('a runner that dies in the middle of a switch, with no link left, starts again on the version that ran last', async t => {
  const ctx = await setup(t)
  const root = join(ctx.home.home, 'runner')
  const link = join(root, 'current')
  const unlink = process.platform === 'win32' ? rmdirSync : unlinkSync
  const pid = () => Number(readFileSync(join(ctx.home.home, 'runner.lock'), 'utf8'))
  const current = () => realpathSync(link).split(/[\\/]/).at(-1)
  const dies = async () => {
    const was = pid()
    process.kill(was, 'SIGKILL')
    await eventually(() => !alive(was), 'the runner to die')
  }
  const { version } = buildInstall(join(ctx.dir, 'dist'))
  for (const name of ['0.0.1', '0.0.2']) cpSync(join(ctx.dir, 'dist/runner', version), join(root, name), { recursive: true })
  mkdirSync(join(root, '0.0.3'))
  symlinkSync(join(root, '0.0.1'), link, 'junction')
  const run = begin(t, ctx, 'background', {}, join(link, 'cli.mjs'))
  try {
    await polling(ctx)
    unlink(link)
    symlinkSync(join(root, '0.0.2'), link, 'junction')
    await dies()
    await polling(ctx)
    symlinkSync(join(root, '0.0.3'), join(root, `current.${pid()}.tmp`), 'junction')
    unlink(link)
    await dies()
    await polling(ctx)
    assert.equal(current(), '0.0.2')
    assert.equal(logOf(ctx).match(/The link to the version in use was missing/g).length, 1)
  } finally {
    run.child.kill('SIGKILL')
    if (alive(pid())) await dies()
  }
})

test('the pause grows to five minutes, starts over after the runner worked well, and never vanishes when it can’t be counted', async t => {
  const ctx = await setup(t)
  const { failed, forgetOnce } = restarts(ctx.home)
  const seconds = () => failed().waitMs / 1000
  assert.deepEqual(Array.from({ length: 8 }, seconds), [0, 10, 30, 60, 120, 300, 300, 300])
  let well = 9
  forgetOnce({ wellFor: () => well }, { wellMs: 10, everyMs: 5 })
  await new Promise(ok => setTimeout(ok, 50))
  assert.equal(seconds(), 300)
  well = 10
  await eventually(() => !existsSync(failures(ctx)), 'the count to be forgotten')
  assert.equal(seconds(), 0)
  writeFileSync(failures(ctx), 'x')
  assert.equal(seconds(), 0)
  rmSync(join(ctx.home.home, 'runner'), { recursive: true })
  writeFileSync(join(ctx.home.home, 'runner'), '')
  assert.deepEqual([seconds(), seconds()], [60, 60])
})

test('a version that keeps stopping stays when the one before it is no longer there, and says so once', POSIX, async t => {
  const ctx = await setup(t)
  const current = await installedWith(t, ctx, '99.0.0', { change: FAILS })
  const root = join(ctx.home.home, 'runner')
  cpSync(join(ctx.dir, 'dist/runner/99.0.0'), join(root, '99.0.0'), { recursive: true })
  unlinkSync(join(root, 'current'))
  symlinkSync(join(root, '99.0.0'), join(root, 'current'), 'junction')
  const records = restarts(ctx.home, '99.0.0')
  for (const tries of [2, 3]) {
    writeFileSync(failures(ctx), JSON.stringify({ ...JSON.parse(existsSync(failures(ctx)) ? readFileSync(failures(ctx), 'utf8') : '{"to":"99.0.0","from":"98.0.0"}'), count: 0, tries }))
    assert.equal(await begin(t, ctx, 'service', {}, join(root, 'current/cli.mjs')).exited, 1)
    assert.equal(current(), '99.0.0')
  }
  assert.equal(logOf(ctx).match(/98\.0\.0 is no longer on this computer/g).length, 1)
  assert.equal(records.failed().back, null)
})

test('“legan uninstall” removes nothing and names the install command when an earlier version took over again and gives no answer', ciOnly(POSIX), async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-went-back-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = (...names) => join(dir, ...names)
  const [home, tools, temp, calls] = [at('home', '.legan'), at('tools'), at('temp'), at('calls')]
  for (const folder of [join(home, 'bin'), join(home, 'node/bin'), join(home, 'tasks'), tools, temp]) mkdirSync(folder, { recursive: true })
  symlinkSync(process.execPath, join(home, 'node/bin/node'))
  for (const version of ['98.0.0', '99.0.0']) {
    made(at('dist'), version)
    cpSync(at('dist/runner', version), join(home, 'runner', version), { recursive: true })
  }
  const before = join(home, 'runner/98.0.0')
  const lines = readFileSync(join(before, 'cli.mjs'), 'utf8').split('\n')
  const kept = lines.filter(line => !line.includes("command === 'uninstaller'"))
  assert.equal(kept.length, lines.length - 1)
  writeFileSync(join(before, 'cli.mjs'), kept.join('\n'))
  rmSync(join(before, 'uninstaller.mjs'))
  symlinkSync(join(home, 'runner/99.0.0'), join(home, 'runner/current'))
  for (const [name, text] of [['runner.json', '{}'], ['tasks/letter.txt', 'mine'], ['runner/failures', '{"count":3,"tries":3,"to":"99.0.0","from":"98.0.0"}']]) writeFileSync(join(home, name), text)
  const says = name => `#!/bin/bash\necho "${name} $*" >>'${calls}'\nexit 1\n`
  for (const name of ['systemctl', 'launchctl', 'loginctl']) writeFileSync(join(tools, name), says(name), { mode: 0o755 })
  writeFileSync(join(home, 'bin/legan-setup'), says('legan-setup'), { mode: 0o700 })
  writeFileSync(join(home, 'bin/legan'), `#!/usr/bin/env bash
export LEGAN_HOME=${quotedByBash(home)[0]}
case "\${1:-}" in
  uninstall) exec bash "$LEGAN_HOME/bin/legan-setup" --uninstall ;;
  restart) exec bash "$LEGAN_HOME/bin/legan-setup" --restart ;;
esac
exec "$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" "$@"
`, { mode: 0o700 })
  const said = []
  const { renewLauncher } = await import(pathToFileURL(join(home, 'runner/99.0.0/launcher.mjs')).href)
  await renewLauncher({ home }, line => said.push(line))
  assert.deepEqual(said, ['bin/legan is up to date.'])
  assert.equal(goBack({ home: legan(home), version: '99.0.0', to: '98.0.0', log: line => said.push(line) }), true)
  assert.equal(realpathSync(join(home, 'runner/current')), realpathSync(before))
  const files = () => readdirSync(home, { recursive: true, withFileTypes: true }).map(entry => join(entry.parentPath, entry.name)).sort().map(path => {
    const { mode, size, mtimeMs } = lstatSync(path)
    return [path, mode, size, mtimeMs]
  })
  const there = files()
  const { status, stdout, stderr } = startMadeUp(dir, [join(home, 'bin/legan'), 'uninstall'], { PATH: `${tools}:/usr/bin:/bin`, HOME: at('home'), LEGAN_HOME: home, TMPDIR: temp })
  assert.deepEqual([status, stdout], [1, ''])
  assert.match(stderr, /Nothing was removed\. Run the install command from Legan \(Router\) again, then run this command again\.\n$/)
  assert.deepEqual(files(), there)
  assert.equal(existsSync(calls), false)
})

test('only the stops of the version that was switched to count against it, until it worked well', async t => {
  const ctx = await setup(t)
  const at = version => restarts(ctx.home, version)
  failedBefore(ctx, 4)
  assert.equal(at('1.0.0').failed().count, 5)
  at('1.0.0').switched('1.1.0')
  assert.equal(at('1.0.0').failed().back, null)
  assert.deepEqual([1, 2].map(() => at('1.1.0').failed().back), [null, null])
  at('1.1.0').switched('1.2.0')
  assert.deepEqual([1, 2, 3].map(() => at('1.2.0').failed().back), [null, null, '1.0.0'])
  at('1.2.0').skip()
  at('1.0.0').forgetOnce({ wellFor: () => 10 }, { wellMs: 10, everyMs: 5 })
  await eventually(() => at('1.0.0').failed().count === 1, 'the count to be forgotten')
  assert.equal(at('1.0.0').skipped(), '1.2.0')
  at('1.0.0').switched('1.3.0')
  at('1.3.0').forgetOnce({ wellFor: () => 10 }, { wellMs: 10, everyMs: 5 })
  await eventually(() => !existsSync(failures(ctx)), 'the trial time to end')
  assert.deepEqual([1, 2, 3, 4].map(() => at('1.3.0').failed().back), [null, null, null, null])
})

test('the runner counts how long its polls went well, from the first good one after a failure', async t => {
  const ctx = await setup(t, { backend: { newest: '9.0.0' } })
  let now = 0
  let answered = 0
  const { runner } = ctx.start({ steady: () => now, onNewest: () => { answered++ } })
  const noted = () => { const from = answered; return eventually(() => answered > from, 'an answer that the runner has noted') }
  assert.equal(runner.wellFor(), 0)
  await noted()
  now = 5000
  assert.equal(runner.wellFor(), 5000)
  ctx.backend.pollModes.push({ status: 502 })
  await eventually(() => runner.wellFor() === 0, 'the count to start over')
  await noted()
  now = 8000
  assert.equal(runner.wellFor(), 3000)
})

test('a line about an error keeps its name and the runner’s own files, and nothing private', () => {
  const home = ['', 'srv', 'me', '.legan'].join(sep)
  const line = message => errorLine({ stack: message }, { secrets: ['device-secret'], home })
  for (const [said, shown] of [
    ["Error: EACCES: permission denied, open '/srv/My Work/plan.txt'", "Error: EACCES: permission denied, open '[path]'"],
    [`Error: ${home}${sep}runner.json is not readable JSON.`, 'Error: runner.json is not readable JSON.'],
    [`Error: x\n    at read (${homedir()}/a b/c.mjs:1:2)\n    at node:internal/process/task_queues:104:5`, 'Error: x | at read ([path]) | at node:internal/process/task_queues:104:5'],
    ['Error: connect ECONNREFUSED 192.168.1.20:4000', 'Error: connect ECONNREFUSED [address]'],
    ['Error: connect ECONNREFUSED fd7a:115c:a1e0::12:4000', 'Error: connect ECONNREFUSED [address]'],
    ['Error: getaddrinfo ENOTFOUND hub.example', 'Error: getaddrinfo ENOTFOUND [address]'],
    ['Error: https://hub.example/x?key=1 said no to lan@example.com', 'Error: [address] said no to [address]'],
    ['Error: device-secret', 'Error: [redacted]'],
    ['TypeError: C:\\Users\\Lan\\notes.txt is gone', 'TypeError: [path] is gone'],
  ]) assert.equal(line(said), shown)
  assert.match(errorLine(new Error('mine')), /^Error: mine \| at .*test/)
  assert.match(errorLine(BAD_AGENT), /without a message/)
})

test('a very long error is one short line within a moment, and the cut leaves no half path, address or token', () => {
  const long = [n => 'a'.repeat(n), n => 'a.'.repeat(n / 2), n => 'a:'.repeat(n / 2), n => 'a@'.repeat(n / 2), n => '1:'.repeat(n / 2), n => "'/a ".repeat(n / 4), n => '('.repeat(n), n => ' '.repeat(n), n => 'eyJ-'.repeat(n / 4)]
  const dotted = 'a.'.repeat(100_000)
  const started = performance.now()
  for (const make of long) {
    assert.ok(errorLine({ stack: `Error: ${make(200_000)}` }).length <= 2000)
  }
  assert.equal(redact(dotted), dotted)
  assert.ok(performance.now() - started < 10_000)
  for (const said of ["open '/srv/Lan Pham/My Work/plan.txt'", '(/srv/Lan Pham/My Work/plan.txt:1:2)', '/srv/Lan/plan.txt', 'https://hub.example/Lan/x', 'lan.pham@example.com', 'getaddrinfo ENOTFOUND hub.example', 'connect 192.168.1.20:4000', 'device-secret']) {
    for (let into = 0; into <= said.length; into++) {
      const line = errorLine({ stack: `Error: x${'\n'.repeat(4000 - 8 - into)}${said} and more ${'y '.repeat(500)}` }, { secrets: ['device-secret'] })
      assert.match(line, /^Error: x \| .*…$/)
      assert.doesNotMatch(line, /Lan|srv|Work|Pham|hub|lan|example|192|168|device|secret/, `${said} cut after ${into}`)
    }
  }
})

test('the ten good minutes of a new version are measured with a clock that does not jump', async t => {
  const ctx = await setup(t, { backend: { newest: '9.0.0' } })
  const setClock = ownClock(t)
  let answered = 0
  let later = 0
  const { runner } = ctx.start({ clock: () => Date.now(), steady: () => performance.now() + later, onNewest: () => { answered++ } })
  await eventually(() => answered > 0, 'the first good poll')
  restarts(ctx.home, '1.0.0').switched('1.1.0')
  restarts(ctx.home, '1.1.0').forgetOnce(runner, { everyMs: 5 })
  setClock(HOURS)
  const from = answered
  await eventually(() => answered > from + 1, 'the polls after the jump')
  await sleep(50)
  assert.ok(runner.wellFor() < 10 * 60 * 1000)
  assert.equal(existsSync(failures(ctx)), true, 'the new version is still on trial')
  later = 10 * 60 * 1000
  await eventually(() => !existsSync(failures(ctx)), 'the trial time to end')
})
