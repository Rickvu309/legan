import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { launch, resolveCommand, startKept } from '../launch.mjs'
import { within } from './clock.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { WIDE, alive, eventually, hasPid, pidIn } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const WINDOWS = process.platform === 'win32'
const ECHO = `let input = ''
process.stdin.on('data', d => input += d).on('end', () => process.stdout.write(JSON.stringify({ args: process.argv.slice(2), input })))
`
const TRICKY = ['a b', '"quoted"', '& echo pwned', '%PATH%', '^caret', 'a|b', '!x!', '>out.txt']

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan launch test '))
  t.after(() => rmSync(dir, REMOVE))
  return dir
}

async function output(launched, input) {
  let out = ''
  launched.child.stdout.on('data', d => { out += d })
  launched.child.stdin.end(input)
  const [code] = await within(WIDE, once(launched.child, 'close'), 'the end of the agent').finally(() => launched.child.kill('SIGKILL'))
  assert.equal(code, 0)
  return JSON.parse(out)
}

test('an agent in a folder with spaces gets its arguments exactly, and the request goes in on stdin, never through a shell', async t => {
  const dir = folder(t)
  const agent = fakeAgent(dir, 'agent', ECHO)
  const input = 'Summarize "the brief" & del /q * | echo %USERNAME% ^ !x!'
  const launched = launch(agent, TRICKY, { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
  assert.deepEqual(await output(launched, input), { args: TRICKY, input })
})

test('an npm shim that points at a native program starts that program directly', { skip: !WINDOWS }, async t => {
  const dir = folder(t)
  const real = join(dir, 'node_modules', 'agent pkg', 'bin', 'agent.exe')
  mkdirSync(join(real, '..'), { recursive: true })
  copyFileSync(process.execPath, real)
  writeFileSync(join(dir, 'agent.cmd'), '@ECHO off\r\n"%dp0%\\node_modules\\agent pkg\\bin\\agent.exe"   %*\r\n')
  const script = join(dir, 'echo.js')
  writeFileSync(script, ECHO)
  assert.deepEqual(resolveCommand(join(dir, 'agent')), { file: real, prefix: [], identity: real })
  const launched = launch(join(dir, 'agent'), [script, ...TRICKY], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
  assert.deepEqual(await output(launched, 'hello'), { args: TRICKY, input: 'hello' })
})

test('a native agent in the user\'s .local\\bin is found even when it is not on PATH', { skip: !WINDOWS }, t => {
  const dir = folder(t)
  const bin = join(dir, '.local', 'bin')
  mkdirSync(bin, { recursive: true })
  copyFileSync(process.execPath, join(bin, 'legan-native-agent.exe'))
  const saved = process.env.USERPROFILE
  process.env.USERPROFILE = dir
  t.after(() => { process.env.USERPROFILE = saved })
  assert.equal(resolveCommand('legan-native-agent', { env: { PATH: '' } })?.file, join(bin, 'legan-native-agent.exe'))
  assert.equal(resolveCommand('legan-missing-agent', { env: { PATH: '' } }), null)
})

test('a batch file that is not an npm shim is never run, since that would need a shell', { skip: !WINDOWS }, t => {
  const dir = folder(t)
  writeFileSync(join(dir, 'agent.cmd'), '@ECHO off\r\necho %*\r\n')
  assert.equal(resolveCommand(join(dir, 'agent')), null)
  assert.equal(launch(join(dir, 'agent'), ['x']), null)
})

const LIVES_ON = `require('node:fs').writeFileSync(process.argv[2], String(process.pid)); setInterval(() => console.log('still here'), 200)`
const STARTS = {
  directly: "spawn(process.execPath, rest, { stdio: 'inherit' })",
  'through a shell': "spawn([process.execPath, ...rest].map(part => JSON.stringify(part)).join(' '), { stdio: 'inherit', shell: true })",
  'on its own': "spawn(process.execPath, rest, { stdio: 'inherit', detached: true })",
}

for (const [how, start] of Object.entries(STARTS)) {
  for (const hard of [false, true]) {
    test(`${hard ? 'a hard end' : 'the usual end'} of an agent also ends what it started ${how}, and is told soon`, async t => {
      const dir = folder(t)
      const [script, file, beside] = ['lives-on.cjs', 'pid', 'beside'].map(name => join(dir, name))
      writeFileSync(script, LIVES_ON)
      const other = launch(process.execPath, [script, beside], { stdio: 'ignore' }).child
      t.after(() => other.kill('SIGKILL'))
      const agent = fakeAgent(dir, 'agent', `const { spawn } = require('node:child_process'); const rest = process.argv.slice(2); ${start}; setInterval(() => {}, 1000)`)
      const kept = startKept(agent, [script, file], { cwd: dir, env: process.env, graceMs: 500 })
      kept.child.stdout.resume()
      t.after(() => { if (hasPid(file) && alive(pidIn(file))) process.kill(pidIn(file), 'SIGKILL') })
      await eventually(() => hasPid(file) && hasPid(beside), 'both programs')
      const left = pidIn(file)
      const began = performance.now()
      kept.stop({ hard })
      await within(20000, kept.closed, 'the end of the agent')
      t.diagnostic(`told after ${Math.round(performance.now() - began)} ms`)
      await eventually(() => !alive(left), 'the end of what the agent started', 10000)
      t.diagnostic(`all gone after ${Math.round(performance.now() - began)} ms`)
      assert.ok(alive(other.pid), 'a program that the agent did not start stays')
    })
  }
}
