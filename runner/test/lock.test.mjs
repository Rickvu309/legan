import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import processes, { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { createRunner } from '../runner.mjs'
import { firstOutput } from './hub-provider.mjs'
import { REMOVE } from './remove.mjs'

const HOME = new URL('../home.mjs', import.meta.url).href

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-lock-test-'))
  t.after(() => rmSync(dir, REMOVE))
  return { dir, home: legan(dir), lock: join(dir, 'runner.lock') }
}

async function other(t, script = '') {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `${script}; console.log('ready'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  await firstOutput(child, 'the other program to announce its start')
  return child
}

const WINDOWS_WAITS_MS = 9500
const TRIES = 3

function lockOnceAnswered(home) {
  const began = performance.now()
  for (let tries = 1; ; tries++) {
    const asked = performance.now()
    const holder = home.lock()
    const late = process.platform === 'win32' && holder !== null && performance.now() - asked >= WINDOWS_WAITS_MS
    if (!late) return { holder }
    if (tries === TRIES) return { late: `Windows didn’t say in time when the other program started: asked ${TRIES} times, ${Math.round((performance.now() - began) / 1000)} seconds in all` }
  }
}

const locking = dir => `import { legan } from ${JSON.stringify(HOME)}; const held = legan(${JSON.stringify(dir)}).lock(); if (held) throw new Error('held by ' + held)`

async function reused(t) {
  const { dir, home, lock } = place(t)
  execFileSync(process.execPath, ['--input-type=module', '-e', locking(dir)])
  const left = readFileSync(lock, 'utf8')
  const { pid } = await other(t)
  for (const name of readdirSync(dir)) writeFileSync(join(dir, name), readFileSync(join(dir, name), 'utf8').replace(left, String(pid)))
  assert.equal(readFileSync(lock, 'utf8'), String(pid))
  return { dir, home, lock, pid }
}

test('a lock left by a runner that is gone does not stop the start when another program now has its number', async t => {
  const { dir, home, lock, pid } = await reused(t)
  if (process.platform === 'win32') {
    const saved = Number(readFileSync(join(dir, 'runner.lock.started'), 'utf8').split(' ')[1])
    const query = t.mock.method(processes, 'spawnSync', (file, args) => {
      assert.match(file, /powershell\.exe$/i)
      assert.ok(args.at(-1).includes(`ProcessId=${pid}'`))
      return { status: 0, stdout: String(saved + 1000) }
    })
    syncBuiltinESMExports()
    t.after(() => { query.mock.restore(); syncBuiltinESMExports() })
  }
  assert.equal(home.lock(), null)
  assert.equal(readFileSync(lock, 'utf8'), String(process.pid), 'the installer reads the number alone')
  home.unlock()
  assert.deepEqual(readdirSync(dir), [])
})

test('Windows reports when the program that took the old runner number started', { skip: process.platform !== 'win32' }, async t => {
  const { home } = await reused(t)
  const { holder, late } = lockOnceAnswered(home)
  if (late) return t.skip(late)
  assert.equal(holder, null)
  home.unlock()
})

test('a runner that is working keeps its lock, also one whose lock says only its number', async t => {
  const { dir, home, lock } = place(t)
  const { pid } = await other(t, locking(dir))
  assert.equal(home.lock(), pid)
  for (const name of readdirSync(dir)) if (join(dir, name) !== lock) rmSync(join(dir, name))
  assert.equal(home.lock(), pid)
  home.unlock()
  assert.ok(existsSync(lock), 'only its own runner removes it')
})

test('a lock counts as held when Windows can’t say when its holder started', { skip: process.platform !== 'win32' && 'Only Windows asks another program' }, async t => {
  const { dir, home, pid } = await reused(t)
  const root = process.env.SystemRoot
  t.after(() => { process.env.SystemRoot = root })
  process.env.SystemRoot = dir
  assert.equal(home.lock(), pid)
})

for (const { name, record = pid => `${pid} 1000`, answer, sure, asked = 1 } of [
  { name: 'another runner is working when Windows confirms its start', answer: { status: 0, stdout: '900\r\n' }, sure: true },
  { name: 'Legan couldn’t tell when Windows gives no answer in time', answer: { status: null, stdout: '' }, sure: false },
  { name: 'Legan couldn’t tell when the answer of Windows is empty', answer: { status: 0, stdout: '' }, sure: false },
  { name: 'Legan couldn’t tell when the answer of Windows is no time', answer: { status: 0, stdout: '-62135596800000' }, sure: false },
  { name: 'another runner is working when its lock says only its number', record: () => null, sure: true, asked: 0 },
  { name: 'another runner is working when the saved start is empty', record: pid => `${pid} `, answer: { status: 0, stdout: '900' }, sure: true, asked: 0 },
  { name: 'another runner is working when the saved start is no time', record: pid => `${pid} soon`, answer: { status: null, stdout: '' }, sure: true, asked: 0 },
]) {
  test('on Windows a start says that ' + name, async t => {
    const { dir, lock } = place(t)
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    const { legan: windowsHome } = await import('../home.mjs?windows').finally(() => Object.defineProperty(process, 'platform', platform))
    const home = windowsHome(dir)
    const pid = process.pid + 1
    const saved = record(pid)
    writeFileSync(lock, String(pid))
    if (saved !== null) writeFileSync(lock + '.started', saved)
    t.mock.method(process, 'kill', () => true)
    const query = t.mock.method(processes, 'spawnSync', () => answer)
    syncBuiltinESMExports()
    t.after(() => { query.mock.restore(); syncBuiltinESMExports() })
    if (!asked) assert.equal(home.lock(), pid)
    const runner = createRunner({ home, api: { origin: 'http://localhost' } })
    const message = sure
      ? `Another runner (process ${pid}) is already working from ${dir}.`
      : `Legan couldn’t tell if another runner (process ${pid}) is already working on this computer. Try again.`
    await assert.rejects(runner.run(), { message })
    assert.equal(query.mock.callCount(), asked)
    for (const { arguments: [file, args, options] } of query.mock.calls) {
      assert.match(file, /powershell\.exe$/i)
      assert.ok(args.at(-1).includes(`ProcessId=${pid}'`))
      assert.equal(options.timeout, 10000)
    }
    assert.equal(home.lock(), pid)
    assert.equal(readFileSync(lock, 'utf8'), String(pid))
    assert.equal(existsSync(lock + '.started') ? readFileSync(lock + '.started', 'utf8') : null, saved)
  })
}
