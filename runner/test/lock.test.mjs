import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { REMOVE } from './remove.mjs'

const HOME = new URL('../home.mjs', import.meta.url).href

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-lock-test-'))
  t.after(() => rmSync(dir, REMOVE))
  return { dir, home: legan(dir), lock: join(dir, 'runner.lock') }
}

function other(t, script = '') {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `${script}; console.log('ready'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => child.kill('SIGKILL'))
  return new Promise(ok => child.stdout.once('data', () => ok(child)))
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

test('a lock left by a runner that is gone does not stop the start when another program now has its number', async t => {
  const { dir, home, lock } = place(t)
  execFileSync(process.execPath, ['--input-type=module', '-e', locking(dir)])
  const left = readFileSync(lock, 'utf8')
  const { pid } = await other(t)
  for (const name of readdirSync(dir)) writeFileSync(join(dir, name), readFileSync(join(dir, name), 'utf8').replace(left, String(pid)))
  assert.equal(readFileSync(lock, 'utf8'), String(pid))
  const { holder, late } = lockOnceAnswered(home)
  if (late) return t.skip(late)
  assert.equal(holder, null)
  assert.equal(readFileSync(lock, 'utf8'), String(process.pid), 'the installer reads the number alone')
  home.unlock()
  assert.deepEqual(readdirSync(dir), [])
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
  const { dir, home, lock } = place(t)
  execFileSync(process.execPath, ['--input-type=module', '-e', locking(dir)])
  const left = readFileSync(lock, 'utf8')
  const { pid } = await other(t)
  for (const name of readdirSync(dir)) writeFileSync(join(dir, name), readFileSync(join(dir, name), 'utf8').replace(left, String(pid)))
  const root = process.env.SystemRoot
  t.after(() => { process.env.SystemRoot = root })
  process.env.SystemRoot = dir
  assert.equal(home.lock(), pid)
})
