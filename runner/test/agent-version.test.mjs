import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { quiet } from '../agents.mjs'
import { setup } from './harness.mjs'
import { calls, fakeAgent } from './fake-agents.mjs'

const REPORTED = '0.177.3'

const UNIX = { skip: process.platform === 'win32' }

async function computer(t, version = REPORTED) {
  const ctx = await setup(t)
  const said = join(ctx.dir, 'codex.version')
  const says = text => writeFileSync(said, `${text}\n`)
  says(`codex-cli ${version}`)
  const own = join(ctx.programs, 'codex.js')
  const original = existsSync(own) ? own : ctx.commands.codex
  const [waits, held, deaf, asks] = ['login', 'mcp', 'deaf', 'asked'].map(name => join(ctx.dir, `codex.${name}`))
  ctx.commands.codex = fakeAgent(ctx.dir, 'changing-codex', `const fs = require('node:fs')
const version = () => { try { return 'codex-cli ' + fs.readFileSync('.tool-versions', 'utf8').split(' ')[1] } catch { return fs.readFileSync(${JSON.stringify(said)}, 'utf8') } }
const after = file => { while (fs.existsSync(file)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25) }
if (process.argv.includes('--version')) {
  if (fs.existsSync(${JSON.stringify(deaf)})) { process.on('SIGTERM', () => {}); fs.writeFileSync(${JSON.stringify(asks)}, String(process.pid)); setInterval(() => {}, 1000) }
  else process.stdout.write(version())
} else {
  if (process.argv[2] === 'login') after(${JSON.stringify(waits)})
  if (process.argv.includes('mcp') && fs.existsSync(${JSON.stringify(held)})) { fs.writeFileSync(${JSON.stringify(asks)}, ''); after(${JSON.stringify(held)}) }
  require(${JSON.stringify(original)})
}`)
  const first = ctx.start()
  const reported = () => [...ctx.backend.machines.values()][0]?.agents?.find(({ id }) => id === 'codex')?.version
  await ctx.backend.until(reported, 60000, 'the version of Codex')
  const run = async (folder, spec) => {
    const { id } = ctx.backend.queueRun({ agent: 'codex', prompt: 'Gia hạn', folder, web: false, ...spec })
    await ctx.backend.settled(id, 60000)
    return ctx.backend.events(id).at(-1)
  }
  return { ...ctx, says, reported, run, first, waits, held, deaf, asks }
}

test('work with text from someone else starts with the version of Codex that Legan was told', async t => {
  const { dir, run } = await computer(t)
  assert.equal((await run('issue-same', { mode: 'outside' })).type, 'done')
  assert.equal(calls(dir, 'codex').length, 1)
})

test('work with text from someone else does not start with another version of Codex, and Legan is told the new one', async t => {
  const { backend, dir, says, reported, run } = await computer(t)
  says('codex-cli 0.178.0')
  const { type, error } = await run('issue-other', { mode: 'outside' })
  assert.deepEqual([type, error], ['failed', 'Codex on this computer is now version 0.178.0, and this work was given to version 0.177.3. So it didn’t start. Try again.'])
  assert.deepEqual(calls(dir, 'codex'), [])
  await backend.until(() => reported() === '0.178.0', 60000, 'the new version')
  assert.equal((await run('issue-other', { mode: 'outside' })).type, 'done')
})

test('Codex is asked for its version in the folder of the work, where a program that chooses versions by folder can start another one', async t => {
  const { dir, home, run } = await computer(t)
  mkdirSync(join(home.tasks, 'issue-folder'), { recursive: true })
  writeFileSync(join(home.tasks, 'issue-folder/.tool-versions'), 'codex 0.100.0\n')
  const { type, error } = await run('issue-folder', { mode: 'outside' })
  assert.deepEqual([type, error], ['failed', 'Codex on this computer is now version 0.100.0, and this work was given to version 0.177.3. So it didn’t start. Try again.'])
  assert.deepEqual(calls(dir, 'codex'), [])
})

test('work is held to the version that Legan was told when it gave the work, also when a newer look knows the new one', async t => {
  const { backend, dir, says, reported, run, held, asks } = await computer(t)
  writeFileSync(held, '')
  const ended = run('issue-told', { mode: 'outside' })
  await backend.until(() => existsSync(asks), 60000, 'the work to get ready')
  says('codex-cli 0.178.0')
  backend.send({ type: 'look' })
  await backend.until(() => reported() === '0.178.0', 60000, 'the new version')
  rmSync(held)
  const { type, error } = await ended
  assert.deepEqual([type, error], ['failed', 'Codex on this computer is now version 0.178.0, and this work was given to version 0.177.3. So it didn’t start. Try again.'])
  assert.deepEqual(calls(dir, 'codex'), [])
})

test('a person can stop the work while Codex is asked for its version', async t => {
  const { backend, dir, deaf, asks } = await computer(t)
  writeFileSync(deaf, '')
  const { id } = backend.queueRun({ agent: 'codex', prompt: 'Gia hạn', folder: 'issue-stop', web: false, mode: 'outside' })
  await backend.until(() => existsSync(asks), 60000, 'the question')
  const from = performance.now()
  backend.askStop(id)
  await backend.settled(id, 60000)
  assert.equal(backend.events(id).at(-1).type, 'stopped')
  assert.ok(performance.now() - from < 8000)
  assert.deepEqual(calls(dir, 'codex'), [])
})

test('a question to a program that does not hear the signal to end is over soon after its time', UNIX, async t => {
  const { commands, deaf, asks } = await computer(t)
  writeFileSync(deaf, '')
  const { failed } = await quiet(commands.codex, ['--version'], undefined, 1500)
  assert.equal(failed, true)
  assert.throws(() => process.kill(Number(readFileSync(asks, 'utf8')), 0), { code: 'ESRCH' })
})

test('work that waited while Legan was closed starts with the version that Codex has now', async t => {
  const { backend, dir, home, says, reported, first, waits, start } = await computer(t)
  await first.runner.close()
  says('codex-cli 0.178.0')
  writeFileSync(waits, '')
  const { polls } = [...backend.machines.values()][0]
  const { id } = backend.queueRun({ agent: 'codex', prompt: 'Gia hạn', folder: 'issue-closed', web: false, mode: 'outside' })
  assert.equal(home.readState().agents.find(agent => agent.id === 'codex').version, REPORTED)
  start()
  await backend.until(() => [...backend.machines.values()][0].polls > polls, 60000, 'the first report')
  assert.equal(reported(), '0.178.0')
  rmSync(waits)
  await backend.settled(id, 60000)
  assert.equal(backend.events(id).at(-1).type, 'done')
  assert.equal(calls(dir, 'codex').length, 1)
})

test('work with text from someone else does not start when Codex does not say its version', async t => {
  const { dir, says, run } = await computer(t)
  says('no version here')
  const { type, error } = await run('issue-silent', { mode: 'outside' })
  assert.deepEqual([type, error], ['failed', 'Legan couldn’t see which version of Codex is on this computer, so this work didn’t start. Try again.'])
  assert.deepEqual(calls(dir, 'codex'), [])
})

test('other work goes on after an update of Codex', async t => {
  const { says, run } = await computer(t)
  says('codex-cli 0.178.0')
  assert.equal((await run('issue-work', { mode: 'work' })).type, 'done')
})

for (const version of ['0.178.0-alpha.2', '0.178.0+local.1']) test(`Legan is told the whole version ${version}`, async t => {
  const { reported } = await computer(t, version)
  assert.equal(reported(), version)
})
