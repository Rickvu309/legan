import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { launch, resolveCommand } from '../launch.mjs'
import { within } from './clock.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { WIDE } from './harness.mjs'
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
