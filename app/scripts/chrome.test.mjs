import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromeStopper, withDeadline } from './chrome.mjs'

const HELPER = `
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const dir = process.env.PROFILE
const parent = Number(process.env.PARENT)
const alive = () => { try { process.kill(parent, 0); return true } catch { return false } }
let until = Infinity
for (let n = 0; Date.now() < until; n++) {
  if (until === Infinity && !alive()) until = Date.now() + 300
  try {
    mkdirSync(join(dir, 'Default', 'Cache'), { recursive: true })
    writeFileSync(join(dir, 'Default', 'Cache', 'f' + (n % 40)), 'x')
  } catch {}
}
`

const FAKE_CHROME = `
const { spawn } = require('node:child_process')
spawn(process.execPath, ['-e', ${JSON.stringify(HELPER)}], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PARENT: String(process.pid) } })
setTimeout(() => process.stderr.write('DevTools listening on ws://127.0.0.1:9/devtools/browser/fake\\n'), 100)
setInterval(() => {}, 1000)
`

function fakeChrome(profile) {
  const child = spawn(process.execPath, ['-e', FAKE_CHROME], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, PROFILE: profile } })
  const stop = chromeStopper(child, profile)
  const listening = new Promise(resolve => child.stderr.on('data', chunk => /DevTools listening/.test(chunk) && resolve()))
  return { stop, listening }
}

test('stop waits for every Chrome helper to stop writing before it removes the profile', { skip: process.platform === 'win32' }, async () => {
  for (let round = 0; round < 3; round++) {
    const profile = mkdtempSync(join(tmpdir(), 'chrome-stop-test-'))
    const chrome = fakeChrome(profile)
    await chrome.listening
    await chrome.stop()
    assert.equal(existsSync(profile), false, `round ${round}: the profile is gone once stop returns`)
    await new Promise(resolve => setTimeout(resolve, 400))
    assert.equal(existsSync(profile), false, `round ${round}: nothing wrote the profile back after stop returned`)
  }
})

test('stop throws when the profile cannot be removed', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
  const profile = mkdtempSync(join(tmpdir(), 'chrome-stop-test-'))
  const locked = join(profile, 'locked')
  mkdirSync(locked)
  writeFileSync(join(locked, 'f'), 'x')
  chmodSync(locked, 0o500)
  t.after(() => {
    chmodSync(locked, 0o700)
    rmSync(profile, { recursive: true, force: true })
  })
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'pipe'] })
  await assert.rejects(chromeStopper(child, profile)(), error => error.code === 'EACCES' || error.code === 'ENOTEMPTY')
})

test('a browser response releases its deadline on both success and failure', async t => {
  const scheduled = t.mock.method(globalThis, 'setTimeout')
  const cleared = t.mock.method(globalThis, 'clearTimeout')
  assert.equal(await withDeadline(Promise.resolve(42), 45000), 42)
  const failure = new Error('navigation failed')
  await assert.rejects(withDeadline(Promise.reject(failure), 20000, 'late'), error => error === failure)
  const timers = scheduled.mock.calls.map(call => call.result)
  assert.equal(timers.length, 2)
  assert.deepEqual(cleared.mock.calls.map(call => call.arguments[0]), timers)
})

test('a pending browser command still waits for its soft or hard deadline', async () => {
  const pending = new Promise(() => {})
  assert.equal(await withDeadline(pending, 1), undefined)
  await assert.rejects(withDeadline(pending, 1, 'no paint'), { message: 'no paint' })
})
