import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { endLeft, startOf } from '../family.mjs'
import { alive } from '../home.mjs'
import { drained, keep } from '../launch.mjs'
import { eventually } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Windows ends the whole tree by itself' }
const LAUNCH = new URL('../launch.mjs', import.meta.url).href
const WAIT = 'setInterval(() => {}, 1000)'
const AWAY = `require('node:child_process').spawn(process.execPath, ['-e', '${WAIT}'], { detached: true, stdio: 'ignore' })`

function kept(t, code, options) {
  let said = ''
  let record = null
  const run = keep({ file: process.execPath, args: ['-e', code], cwd: process.cwd(), env: process.env, onKept: value => { record = value }, ...options })
  run.child.stdout.on('data', data => { said += data })
  const pids = () => said.trim().split('\n').filter(Boolean).map(Number)
  t.after(() => { for (const pid of pids()) if (pid && alive(pid)) process.kill(pid, 'SIGKILL') })
  return { ...run, pids, record: () => record }
}

function other(t) {
  const child = spawn(process.execPath, ['-e', WAIT], { detached: true, stdio: 'ignore' })
  t.after(() => child.kill('SIGKILL'))
  return child
}

test('everything a command started has ended when its end is reported', UNIX, async t => {
  const run = kept(t, `const one = ${AWAY}; console.log(one.pid); setTimeout(() => process.exit(3), 400)`)
  const { code, left } = await drained(run)
  assert.deepEqual([code, left, run.pids().map(alive)], [3, 0, [false]])
})

test('a stop gives the command its own signal first, and ends the rest when it does not listen', UNIX, async t => {
  const polite = kept(t, `process.on('SIGINT', () => process.exit(7)); console.log(${AWAY}.pid); ${WAIT}`, { stopSignal: 'SIGINT', graceMs: 5000 })
  await eventually(() => polite.pids().length, 'the first command')
  polite.stop()
  assert.deepEqual([(await polite.ended).code, polite.pids().map(alive)], [7, [false]])
  const deaf = kept(t, `process.on('SIGINT', () => {}); console.log(process.pid); console.log(${AWAY}.pid); ${WAIT}`, { stopSignal: 'SIGINT', graceMs: 200 })
  await eventually(() => deaf.pids().length === 2, 'the second command')
  deaf.stop()
  const { code, signal } = await deaf.ended
  assert.deepEqual([code, signal, deaf.pids().map(alive)], [null, 'SIGKILL', [false, false]])
})

for (const [name, end] of [['the runner is killed', runner => runner.kill('SIGKILL')], ['the runner leaves before a stop is done', runner => runner.stdin.end()]]) {
  test(`a run ends with everything it started when ${name}`, UNIX, async t => {
    const code = `process.on('SIGTERM', () => {}); console.log(process.pid); console.log(${AWAY}.pid); ${WAIT}`
    const runner = spawn(process.execPath, ['--input-type=module', '-e', `
      import { keep } from ${JSON.stringify(LAUNCH)}
      const run = keep({ file: process.execPath, args: ['-e', ${JSON.stringify(code)}], cwd: process.cwd(), env: process.env, stopSignal: 'SIGTERM', graceMs: 1000 })
      run.child.stdout.pipe(process.stdout)
      process.stdin.resume().once('end', () => { run.stop(); setTimeout(() => process.exit(), 100) })
    `], { stdio: ['pipe', 'pipe', 'inherit'] })
    const ended = new Promise(ok => { runner.once('exit', ok) })
    let said = ''
    runner.stdout.on('data', data => { said += data })
    await eventually(() => said.split('\n').length === 3, 'the run')
    const pids = said.trim().split('\n').map(Number)
    t.after(() => { for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL') })
    end(runner)
    await ended
    assert.deepEqual(pids.map(alive), [true, true], 'the runner did not wait')
    await eventually(() => !pids.some(alive), 'both to end')
  })
}

test('a run whose keeper was killed is ended by the runner', UNIX, async t => {
  const run = kept(t, `console.log(process.pid); console.log(${AWAY}.pid); ${WAIT}`)
  await eventually(() => run.record() && run.pids().length === 2, 'the run')
  process.kill(run.record().pid, 'SIGKILL')
  assert.equal((await run.ended).signal, 'SIGKILL')
  assert.deepEqual(run.pids().map(alive), [false, false])
})

test('a stop that comes just after the keeper has gone does no harm, and the run still ends', UNIX, async t => {
  const run = kept(t, `console.log(process.pid); console.log(${AWAY}.pid); ${WAIT}`)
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
  await endLeft({ pid: 2 ** 22 + 1, started: mine.started, child: mine }, 200)
  await eventually(() => left.signalCode === 'SIGKILL', 'the old process to end')
  const later = other(t)
  const now = startOf(later.pid)
  const before = now.replace(/.$/, last => last === '0' ? '1' : '0')
  await endLeft({ pid: later.pid, started: before, child: { pid: later.pid, started: before } }, 200)
  assert.equal(alive(later.pid), true)
  assert.equal(later.exitCode ?? later.signalCode, null)
})

test('a command never gets a way to its keeper, and one that can not start says why', UNIX, async t => {
  const missing = keep({ file: '/no/such/command', args: [], cwd: process.cwd(), env: process.env })
  assert.match((await drained(missing)).error, /ENOENT/)
  const run = kept(t, `try { require('node:fs').writeSync(3, 'x'); console.log(1) } catch { console.log(0) }`)
  await drained(run)
  assert.deepEqual(run.pids(), [0])
})
