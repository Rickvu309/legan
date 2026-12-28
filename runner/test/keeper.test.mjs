import assert from 'node:assert/strict'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import test, { describe } from 'node:test'
import { capture, runCheck } from '../checks.mjs'
import { bootOf, endLeft, markOf, startOf } from '../family.mjs'
import { drained, keep } from '../launch.mjs'
import { HOURS, ownClock, within } from './clock.mjs'
import { SAY_PID, WIDE, alive, eventually, keepersLoad, likeMac, pidsIn } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Windows ends the whole tree by itself' }
const LAUNCH = new URL('../launch.mjs', import.meta.url).href
const FAMILY = new URL('../family.mjs', import.meta.url).href
const LINUX = { skip: process.platform !== 'linux' && 'The way of a Mac is tried here on Linux' }
const WAIT = 'setInterval(() => {}, 1000)'
const AWAY = `require('node:child_process').spawn(process.execPath, ['-e', '${WAIT}'], { detached: true, stdio: 'ignore' })`

function kept(t, code, options) {
  let said = ''
  let record = null
  const run = keep({ file: process.execPath, args: ['-e', SAY_PID + code], cwd: process.cwd(), env: process.env, onKept: value => { record = value }, ...options })
  run.child.stdout.on('data', data => { said += data })
  const pids = () => pidsIn(said)
  t.after(() => { for (const pid of pids()) if (alive(pid)) process.kill(pid, 'SIGKILL') })
  return { ...run, pids, record: () => record }
}

function other(t) {
  const child = spawn(process.execPath, ['-e', WAIT], { detached: true, stdio: 'ignore' })
  t.after(() => child.kill('SIGKILL'))
  return child
}

test('everything a command started has ended when its end is reported', UNIX, async t => {
  const run = kept(t, `const one = ${AWAY}; sayPid(one.pid); setTimeout(() => process.exit(3), 400)`)
  const { code, left } = await drained(run)
  assert.deepEqual([code, left, run.pids().map(alive)], [3, 0, [false]])
})

test('a stop gives the command its own signal first, and ends the rest when it does not listen', UNIX, async t => {
  const polite = kept(t, `process.on('SIGINT', () => process.exit(7)); sayPid(${AWAY}.pid); ${WAIT}`, { stopSignal: 'SIGINT', graceMs: 5000 })
  await eventually(() => polite.pids().length, 'the first command')
  polite.stop()
  assert.deepEqual([(await within(WIDE, polite.ended, 'the end of the first command')).code, polite.pids().map(alive)], [7, [false]])
  const deaf = kept(t, `process.on('SIGINT', () => {}); sayPid(process.pid); sayPid(${AWAY}.pid); ${WAIT}`, { stopSignal: 'SIGINT', graceMs: 200 })
  await eventually(() => deaf.pids().length === 2, 'the second command')
  deaf.stop()
  const { code, signal } = await within(WIDE, deaf.ended, 'the end of the second command')
  assert.deepEqual([code, signal, deaf.pids().map(alive)], [null, 'SIGKILL', [false, false]])
})

for (const [name, end] of [['the runner is killed', runner => runner.kill('SIGKILL')], ['the runner leaves before a stop is done', runner => runner.stdin.end()]]) {
  test(`a run ends with everything it started when ${name}`, UNIX, async t => {
    const code = `${SAY_PID} process.on('SIGTERM', () => {}); sayPid(process.pid); sayPid(${AWAY}.pid); ${WAIT}`
    const runner = spawn(process.execPath, ['--input-type=module', '-e', `
      import { keep } from ${JSON.stringify(LAUNCH)}
      const run = keep({ file: process.execPath, args: ['-e', ${JSON.stringify(code)}], cwd: process.cwd(), env: process.env, stopSignal: 'SIGTERM', graceMs: 3000 })
      run.child.stdout.pipe(process.stdout)
      process.stdin.resume().once('end', () => { run.stop(); setTimeout(() => process.exit(), 100) })
    `], { stdio: ['pipe', 'pipe', 'inherit'] })
    t.after(() => runner.kill('SIGKILL'))
    const ended = new Promise(ok => { runner.once('exit', ok) })
    let said = ''
    runner.stdout.on('data', data => { said += data })
    await eventually(() => said.split('\n').length === 3, 'the run', undefined, { during: ended })
    const pids = pidsIn(said)
    t.after(() => { for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL') })
    end(runner)
    await within(WIDE, ended, 'the end of the runner')
    assert.deepEqual(pids.map(alive), [true, true], 'the runner did not wait')
    await eventually(() => !pids.some(alive), 'both to end')
  })
}

const OPEN = '#!/bin/sh\nshift 2\nexec "$@"\n'

function opened(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-helped-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'open'), OPEN, { mode: 0o755 })
  return { dir, command: said => ({ file: join(dir, 'open'), args: ['-p', 'made-up', '/bin/sh', '-c', said], cwd: dir, env: { PATH: process.env.PATH }, helped: true }) }
}

test('a command in a sandbox keeps its words and its code, and its end is unsure without a proved helper', UNIX, async t => {
  const { command } = opened(t)
  const words = []
  const run = keep(command('echo said; exit 7'))
  run.child.stdout.on('data', data => { words.push(String(data)) })
  const { code, left } = await within(WIDE, drained(run), 'the end of the command')
  assert.deepEqual([code, left, words.join('')], [7, 1, 'said\n'])
})

test('the last record of a command in a sandbox holds how its end went', UNIX, async t => {
  const { dir, command } = opened(t)
  const records = []
  await within(WIDE, runCheck(command('true'), { log: join(dir, 'log'), timeout: WIDE, signal: new AbortController().signal, clean: text => text, onKept: one => records.push(one) }), 'the check')
  assert.deepEqual(records.map(one => [one.helped, one.left]), [[true, undefined], [true, 1]])
})

test('a keeper whose runner is gone leaves a receipt, which counts once', UNIX, async t => {
  const { dir, command } = opened(t)
  const receipts = join(dir, 'ends')
  const runner = spawn(process.execPath, ['--input-type=module', '-e', `
    import { keep } from ${JSON.stringify(LAUNCH)}
    keep({ ...${JSON.stringify(command('sleep 30'))}, receipts: ${JSON.stringify(receipts)}, onKept: one => console.log(JSON.stringify(one)) })
  `], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => runner.kill('SIGKILL'))
  const ended = new Promise(ok => { runner.once('exit', ok) })
  let said = ''
  runner.stdout.on('data', data => { said += data })
  await eventually(() => said.endsWith('\n'), 'the record', undefined, { during: ended })
  const record = JSON.parse(said)
  assert.equal(record.receipt, join(receipts, record.mark))
  runner.kill('SIGKILL')
  await eventually(() => existsSync(record.receipt), 'the receipt')
  assert.deepEqual(JSON.parse(readFileSync(record.receipt, 'utf8')), { mark: record.mark, left: 1 })
  writeFileSync(record.receipt, JSON.stringify({ mark: record.mark, left: 0 }))
  assert.equal(await endLeft(record, 200), 0)
  assert.equal(existsSync(record.receipt), false)
  assert.equal(await endLeft(record, 200), 1)
})

test('a command in a sandbox whose keeper is gone may have left something, unless the computer started again', UNIX, async () => {
  const gone = { pid: 2 ** 22 + 1, started: 'long ago', mark: randomUUID(), child: null }
  assert.equal(await endLeft({ ...gone, boot: bootOf(), helped: true }, 200), 1)
  assert.equal(await endLeft({ ...gone, boot: bootOf(), helped: false }, 200), 0)
  assert.equal(await endLeft({ ...gone, boot: 'another start', helped: true }, 200), 0)
  assert.equal(await endLeft({ ...gone, boot: bootOf(), helped: true, left: 0 }, 200), 0)
  assert.equal(await endLeft({ ...gone, boot: bootOf(), helped: true, left: 2 }, 200), 2)
})

test('a run whose keeper was killed is ended by the runner', UNIX, async t => {
  const run = kept(t, `sayPid(process.pid); sayPid(${AWAY}.pid); ${WAIT}`)
  await eventually(() => run.record() && run.pids().length === 2, 'the run')
  process.kill(run.record().pid, 'SIGKILL')
  assert.equal((await within(WIDE, run.ended, 'the end of the run')).signal, 'SIGKILL')
  assert.deepEqual(run.pids().map(alive), [false, false])
})

test('a stop that comes just after the keeper has gone does no harm, and the run still ends', UNIX, async t => {
  const run = kept(t, `sayPid(process.pid); sayPid(${AWAY}.pid); ${WAIT}`)
  await eventually(() => run.record() && run.pids().length === 2, 'the run')
  process.kill(run.record().pid, 'SIGKILL')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
  run.stop()
  assert.equal((await Promise.race([run.ended, sleep(15000, { signal: 'NEVER ENDED' }, { ref: false })])).signal, 'SIGKILL')
  assert.deepEqual(run.pids().map(alive), [false, false])
})

test('what an earlier runner left is ended, and a process that has its number now stays alive', UNIX, async t => {
  const left = other(t)
  const mine = { pid: left.pid, started: startOf(left.pid) }
  await endLeft({ pid: 2 ** 22 + 1, started: mine.started, boot: bootOf(), child: mine }, 200)
  await eventually(() => left.signalCode === 'SIGKILL', 'the old process to end')
  const later = other(t)
  const now = startOf(later.pid)
  const before = now.replace(/.$/, last => last === '0' ? '1' : '0')
  await endLeft({ pid: later.pid, started: before, boot: bootOf(), child: { pid: later.pid, started: before } }, 200)
  assert.equal(alive(later.pid), true)
  assert.equal(later.exitCode ?? later.signalCode, null)
})

test('what an earlier runner left has its whole time to end, also when the clock jumps ahead', UNIX, async t => {
  const setClock = ownClock(t)
  const code = `process.on('SIGTERM', () => setTimeout(() => process.exit(7), 800)); process.stdout.write('x'); ${WAIT}`
  const keeper = spawn(process.execPath, ['-e', code], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
  t.after(() => keeper.kill('SIGKILL'))
  const ended = once(keeper, 'exit')
  await once(keeper.stdout, 'data')
  const record = { pid: keeper.pid, started: startOf(keeper.pid), boot: bootOf() }
  const jump = setTimeout(() => setClock(HOURS), 200)
  t.after(() => clearTimeout(jump))
  assert.equal(await within(WIDE, endLeft(record, 0), 'the wait'), 0)
  assert.deepEqual(await ended, [7, null])
})

async function leaderless(t, mark) {
  const code = `${SAY_PID} const more = env => { const one = require('node:child_process').spawn(process.execPath, ['-e', '${WAIT}'], { stdio: 'ignore', env: { ...process.env, ...env } }); one.unref(); sayPid(one.pid) }; more({}); more(${JSON.stringify(markOf(mark))}); process.stdin.once('data', () => process.exit())`
  const leader = spawn(process.execPath, ['-e', code], { detached: true, stdio: ['pipe', 'pipe', 'inherit'] })
  let said = ''
  t.after(() => leader.kill('SIGKILL'))
  const ended = new Promise(ok => { leader.once('exit', ok) })
  leader.stdout.on('data', data => { said += data })
  await eventually(() => said.split('\n').length === 3, 'both', undefined, { during: ended })
  const [stranger, ours] = pidsIn(said)
  t.after(() => { for (const pid of [stranger, ours]) if (alive(pid)) process.kill(pid, 'SIGKILL') })
  const child = { pid: leader.pid, started: startOf(leader.pid) }
  leader.stdin.end('x')
  await within(WIDE, ended, 'the end of the first process of the group')
  return { child, stranger, ours }
}

test('a group that lost its first process counts only for processes with the mark of the run', UNIX, async t => {
  const mark = randomUUID()
  const { child, stranger, ours } = await leaderless(t, mark)
  const gone = { pid: 2 ** 22 + 1, started: child.started, boot: bootOf(), mark, child }
  assert.equal(await endLeft(gone, 200), 0)
  assert.deepEqual([stranger, ours].map(alive), [true, false])
})

test('a process that ends while an earlier runner’s work is being ended does no harm', UNIX, async t => {
  const keeper = other(t)
  const real = process.kill.bind(process)
  t.mock.method(process, 'kill', (pid, name) => {
    if (pid !== keeper.pid || name !== 'SIGTERM') return real(pid, name)
    real(pid, 'SIGKILL')
    throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
  })
  assert.equal(await endLeft({ pid: keeper.pid, started: startOf(keeper.pid), boot: bootOf(), mark: randomUUID() }, 200), 0)
  assert.equal(alive(keeper.pid), false)
})

const PYTHON = { skip: LINUX.skip || (!{ x64: 60, arm64: 93 }[process.arch] || spawnSync('python3', ['--version']).status !== 0) && 'Needs Python' }

test('a program whose first thread has ended is ended with its run', PYTHON, async t => {
  const code = `import ctypes,threading,time\nthreading.Thread(target=time.sleep, args=(60,)).start()\nctypes.CDLL(None).syscall(${{ x64: 60, arm64: 93 }[process.arch]}, 0)\n`
  const run = kept(t, `const one = require('node:child_process').spawn('python3', ['-c', ${JSON.stringify(code)}], { detached: true, stdio: 'ignore' }); sayPid(one.pid); setTimeout(() => process.exit(), 1500)`)
  const { left } = await drained(run)
  const [pid] = run.pids()
  assert.equal(left, 0)
  assert.equal(alive(pid), false)
})

test('a stop ends a run whose keeper does not answer', UNIX, async t => {
  const run = kept(t, `sayPid(process.pid); sayPid(${AWAY}.pid); ${WAIT}`, { endingMs: 500 })
  await eventually(() => run.record() && run.pids().length === 2, 'the run')
  process.kill(run.record().pid, 'SIGSTOP')
  t.after(() => { try { process.kill(run.record().pid, 'SIGKILL') } catch {} })
  run.stop()
  assert.equal((await Promise.race([run.ended, sleep(8000, { signal: 'NEVER ENDED' }, { ref: false })])).signal, 'SIGKILL')
  assert.deepEqual(run.pids().map(alive), [false, false])
})

function keptWith(t, { hook }, ...codes) {
  const node = process.execPath
  keepersLoad(t, hook)
  try {
    return codes.map(code => kept(t, code))
  } finally {
    process.execPath = node
  }
}

test('a run whose keeper has gone before it said anything is ended by the runner', UNIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-quiet-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [hook, begun] = ['hook.mjs', 'begun'].map(name => join(dir, name))
  writeFileSync(hook, `
    import { existsSync } from 'node:fs'
    import { Socket } from 'node:net'
    const pause = new Int32Array(new SharedArrayBuffer(4))
    Socket.prototype.write = () => {
      for (let turn = 0; turn < 1000 && !existsSync(${JSON.stringify(begun)}); turn++) Atomics.wait(pause, 0, 0, 20)
      process.kill(process.pid, 'SIGKILL')
    }
  `)
  const [run] = keptWith(t, { hook }, `sayPid(process.pid); require('node:fs').writeFileSync(${JSON.stringify(begun)}, ''); ${WAIT}`)
  assert.equal((await within(WIDE, drained(run), 'the end of the run')).signal, 'SIGKILL')
  assert.equal(run.record(), null)
  assert.deepEqual(run.pids().map(alive), [false])
})

const LEAVES = `sayPid(${AWAY}.pid); setTimeout(() => process.exit(), 1300)`

test('on a Mac a list of processes that fails for a while is asked again', LINUX, async t => {
  const mac = likeMac(t, { fails: true })
  keepersLoad(t, mac.hook)
  const run = kept(t, LEAVES)
  await eventually(mac.ends, 'the first try at the end')
  mac.breaks(false)
  const { code, left, signal } = await drained(run)
  assert.deepEqual([code, signal, left, run.pids().map(alive)], [0, null, 0, [false]])
})

const macEnds = (mac, record) => new Promise((ok, no) => {
  const code = `import { endLeft } from ${JSON.stringify(FAMILY)}\nprocess.stdout.write(String(await endLeft(${JSON.stringify(record)}, 200)))`
  execFile(process.execPath, ['--import', mac.hook, '--input-type=module', '-e', code], (error, stdout) => error ? no(error) : ok(Number(stdout)))
})

test('on a Mac what an earlier runner left counts by number only since the same start of the computer', LINUX, async t => {
  const mark = randomUUID()
  const mac = likeMac(t)
  const record = (pid, boot) => ({ pid: 2 ** 22 + 1, started: mac.start(pid), boot, mark, child: { pid, started: mac.start(pid) } })
  const [same, unknown] = [other(t), other(t)]
  assert.equal(await macEnds(mac, record(same.pid, 'A-1')), 0)
  await eventually(() => same.signalCode === 'SIGKILL', 'the old process to end')
  assert.equal(await macEnds(mac, record(unknown.pid)), 0)
  mac.restarted()
  assert.equal(await macEnds(mac, record(unknown.pid, 'A-1')), 0)
  assert.equal(alive(unknown.pid), true)
  const { child, stranger, ours } = await leaderless(t, mark)
  assert.equal(await macEnds(mac, { ...record(unknown.pid), child: { ...child, started: mac.start(stranger) } }), 0)
  assert.deepEqual([stranger, ours].map(alive), [true, false])
})

test('on a Mac a group that lost its first process counts only for processes with the mark of the run', LINUX, async t => {
  const mark = randomUUID()
  const { child, stranger, ours } = await leaderless(t, mark)
  const mac = likeMac(t)
  const started = mac.start(stranger)
  assert.equal(await macEnds(mac, { pid: 2 ** 22 + 1, started, boot: 'A-1', mark, child: { ...child, started } }), 0)
  assert.deepEqual([stranger, ours].map(alive), [true, false])
})

describe('on a Mac, slow and missing lists of processes', { concurrency: 3 }, () => {
  test('on a Mac a slow list of processes delays the end of a run, and changes nothing about it', LINUX, async t => {
    const mac = likeMac(t, { slowMs: 2600 })
    const [run] = keptWith(t, mac, LEAVES)
    const { code, left, signal } = await drained(run)
    assert.deepEqual([code, signal, left, run.pids().map(alive)], [0, null, 0, [false]])
    assert.ok(mac.looks() && mac.ends(), 'the keeper asked the stand-in')
  })

  test('on a Mac a list of processes that never comes ends the run, and says that something may be left', LINUX, async t => {
    const mac = likeMac(t, { fails: true })
    const [done, stopped] = keptWith(t, mac, `setTimeout(() => process.exit(), 1300)`, `sayPid(process.pid); ${WAIT}`)
    await eventually(() => stopped.pids().length, 'the run to stop')
    stopped.stop()
    const [one, two] = await Promise.all([drained(done), drained(stopped)])
    assert.deepEqual([one.code, one.left, two.signal, two.left, stopped.pids().map(alive)], [0, 1, 'SIGKILL', 1, [false]])
  })

  test('on a Mac a runner that starts again goes on when the list of processes fails', LINUX, async t => {
    const left = other(t)
    const mac = likeMac(t, { fails: true })
    const started = mac.start(left.pid)
    assert.equal(await macEnds(mac, { pid: 2 ** 22 + 1, started, boot: 'A-1', mark: randomUUID(), child: { pid: left.pid, started } }), 1)
  })
})

test('a Mac says since when it is on', { skip: process.platform !== 'darwin' && 'Only on a Mac' }, () => {
  assert.match(bootOf(), /^[0-9A-F-]{36}$/i)
})

test('a command never gets a way to its keeper, and one that can not start says why', UNIX, async () => {
  const missing = keep({ file: '/no/such/command', args: [], cwd: process.cwd(), env: process.env })
  assert.match((await drained(missing)).error, /ENOENT/)
  const code = `try { require('node:fs').writeSync(3, 'x'); process.stdout.write('open') } catch { process.stdout.write('closed') }`
  const { stdout } = await capture({ file: process.execPath, args: ['-e', code], cwd: process.cwd(), env: process.env }, { timeout: 20000, signal: new AbortController().signal })
  assert.equal(stdout, 'closed')
})

test('a step of the runner ends at its limit or a stop with everything it started, also what holds its output', UNIX, async () => {
  const step = (code, options) => capture({ file: process.execPath, args: ['-e', SAY_PID + code], cwd: process.cwd(), env: process.env }, { timeout: 20000, signal: new AbortController().signal, ...options })
  const holds = `const one = require('node:child_process').spawn(process.execPath, ['-e', '${WAIT}'], { detached: true, stdio: 'inherit' }); sayPid(one.pid)`
  const done = await step(`${holds}; one.unref(); setTimeout(() => process.exit(), 100)`)
  assert.deepEqual([done.ok, done.timedOut, pidsIn(done.stdout).map(alive)], [true, false, [false]])
  const slow = await step(holds, { timeout: 1500 })
  assert.deepEqual([slow.ok, slow.timedOut, pidsIn(slow.stdout).map(alive)], [false, true, [false]])
  const stopped = await step(holds, { signal: AbortSignal.timeout(1500) })
  assert.deepEqual([stopped.ok, stopped.timedOut, pidsIn(stopped.stdout).map(alive)], [false, false, [false]])
  assert.deepEqual(await step(`process.stderr.write('no'); process.stdout.write('é'.repeat(9)); process.exitCode = 3`), { ok: false, timedOut: false, stdout: 'é'.repeat(9), stderr: 'no' })
  const long = await step(`setInterval(() => process.stderr.write('x'.repeat(1 << 20)), 1)`)
  assert.deepEqual([long.ok, long.timedOut, long.stderr], [false, false, ''])
})
