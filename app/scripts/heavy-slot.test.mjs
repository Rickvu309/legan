import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { REFUSED } from './heavy-slot.mjs'

const script = join(import.meta.dirname, 'heavy-slot.mjs')
const sleeper = `process.stdout.write('held\\n'); setInterval(() => {}, 1000)`

function slotDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'heavy-slot-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function envFor(dir, extra = {}) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'CI' && name !== 'LEGAN_HEAVY_HELD'))
  return { ...inherited, LEGAN_HEAVY_DIR: dir, LEGAN_HEAVY_SLOTS: '1', LEGAN_HEAVY_WAIT: '0', ...extra }
}

const runNow = (env, label, ...command) => spawnSync(process.execPath, [script, label, '--', ...command], { env, encoding: 'utf8' })

function holdSlot(t, env, label) {
  const child = spawn(process.execPath, [script, label, '--', process.execPath, '-e', sleeper], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = new Promise(resolve => child.once('exit', resolve))
  t.after(() => child.kill('SIGKILL'))
  const held = new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => String(chunk).includes('held') && resolve())
    child.once('exit', code => reject(new Error(`holder exited with ${code}`)))
  })
  return { child, held, exited, stop: () => { child.kill('SIGTERM'); return exited } }
}

const slots = dir => readdirSync(dir).filter(name => name.startsWith('slot-'))

test('holders on this machine never exceed the capacity, and a signal releases the slot', async t => {
  const dir = slotDir(t)
  const env = envFor(dir, { LEGAN_HEAVY_SLOTS: '2' })
  const first = holdSlot(t, env, 'first check')
  const second = holdSlot(t, env, 'second check')
  await Promise.all([first.held, second.held])
  assert.equal(slots(dir).length, 2)
  const third = runNow(env, 'third check', process.execPath, '-e', 'console.log("ran")')
  assert.equal(third.status, REFUSED)
  assert.doesNotMatch(third.stdout, /ran/)
  await first.stop()
  assert.equal(slots(dir).length, 1)
  const fourth = runNow(env, 'fourth check', process.execPath, '-e', 'console.log("ran")')
  assert.equal(fourth.status, 0, fourth.stderr)
  assert.match(fourth.stdout, /ran/)
  await second.stop()
  assert.deepEqual(slots(dir), [])
})

test('a slot whose process is gone is reclaimed', t => {
  const dir = slotDir(t)
  const gone = spawnSync(process.execPath, ['-e', '']).pid
  writeFileSync(join(dir, 'slot-0.json'), JSON.stringify({ pid: gone, label: 'crashed check', cwd: dir, start: Date.now() }))
  const run = runNow(envFor(dir), 'next check', process.execPath, '-e', 'console.log("ran")')
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /ran/)
  assert.deepEqual(slots(dir), [])
})

test('a check started by a slot holder runs in its parent\'s slot', t => {
  const dir = slotDir(t)
  const inner = [script, 'inner check', '--', process.execPath, '-e', 'console.log("inner ran")']
  const run = runNow(envFor(dir), 'outer check', process.execPath, ...inner)
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /inner ran/)
})

test('a full machine names the holders and refuses with the way to send the check to CI', async t => {
  const dir = slotDir(t)
  const env = envFor(dir)
  const holder = holdSlot(t, env, 'npm run test:stories')
  await holder.held
  const run = runNow(env, 'check-ui.mjs', process.execPath, '-e', '')
  assert.equal(run.status, REFUSED)
  assert.match(run.stderr, /all 1 on this machine are busy \(npm run test:stories in \S+ for \d+s\)/)
  assert.match(run.stderr, /Refused: "check-ui\.mjs" needs a heavy-check slot/)
  assert.match(run.stderr, /node ci\/dev\.mjs land --title "type\(scope\): subject" --body-file <file>/)
  assert.match(run.stderr, /node ci\/dev\.mjs land --status --wait/)
  await holder.stop()
})

test('a waiting check starts once a slot frees', async t => {
  const dir = slotDir(t)
  const env = envFor(dir)
  const holder = holdSlot(t, env, 'first check')
  await holder.held
  const waiter = spawn(process.execPath, [script, 'second check', '--', process.execPath, '-e', 'console.log("ran")'], {
    env: { ...env, LEGAN_HEAVY_WAIT: '600' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  waiter.stdout.on('data', chunk => { out += chunk })
  const waiting = new Promise(resolve => waiter.stderr.on('data', chunk => /waiting up to 10m00s/.test(chunk) && resolve()))
  const exited = new Promise(resolve => waiter.once('exit', resolve))
  await waiting
  await holder.stop()
  assert.equal(await exited, 0)
  assert.match(out, /ran/)
})

test('CI skips the slots', t => {
  const dir = slotDir(t)
  const env = envFor(dir, { CI: 'true', LEGAN_HEAVY_DIR: join(dir, 'unused') })
  const run = runNow(env, 'ci check', process.execPath, '-e', 'console.log("ran")')
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(readdirSync(dir), [])
})
