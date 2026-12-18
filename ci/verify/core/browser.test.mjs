import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startChrome, stopChrome } from './browser.mjs'

const HELPER = `
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const dir = process.env.PROFILE
const parent = Number(process.env.PARENT)
const alive = () => { try { process.kill(parent, 0); return true } catch { return false } }
let until = Infinity
for (let n = 0; Date.now() < until; n++) {
  if (until === Infinity && !alive()) until = Date.now() + 300
  mkdirSync(join(dir, 'Default', 'Cache'), { recursive: true })
  writeFileSync(join(dir, 'Default', 'Cache', 'f' + (n % 40)), 'x')
}
`

const FAKE_CHROME = `#!${process.execPath}
const { spawn } = require('node:child_process')
const profile = process.argv.find(a => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length)
spawn(process.execPath, ['-e', ${JSON.stringify(HELPER)}], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PROFILE: profile, PARENT: String(process.pid) } })
setTimeout(() => process.stderr.write('DevTools listening on ws://127.0.0.1:9/devtools/browser/fake\\n'), 100)
setInterval(() => {}, 1000)
`

test('closing waits for every Chrome helper to stop writing before it removes the profile', { skip: process.platform === 'win32' }, async t => {
  const bin = mkdtempSync(join(tmpdir(), 'verify-fake-chrome-'))
  const fake = join(bin, 'chrome.cjs')
  writeFileSync(fake, FAKE_CHROME)
  chmodSync(fake, 0o755)
  const before = process.env.CHROME
  process.env.CHROME = fake
  t.after(() => {
    if (before === undefined) delete process.env.CHROME
    else process.env.CHROME = before
    rmSync(bin, { recursive: true, force: true })
  })
  for (let round = 0; round < 3; round++) {
    const chrome = startChrome({ width: 800, height: 600 })
    await chrome.endpoint
    await stopChrome(chrome)
    assert.equal(existsSync(chrome.profile), false, `round ${round}: the profile is gone once closing returns`)
    await new Promise(resolve => setTimeout(resolve, 400))
    assert.equal(existsSync(chrome.profile), false, `round ${round}: nothing wrote the profile back after closing returned`)
  }
})
