import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Unreachable, createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { UNIX, builder } from './builder.mjs'
import { calls } from './fake-agents.mjs'
import { eventually, pair, setup, sleep, types } from './harness.mjs'

const starts = dir => { try { return calls(dir).length } catch { return 0 } }

function cutOff(config) {
  const api = createApi(config)
  const { events } = api
  const line = { cut: true, tries: 0 }
  api.events = async (...args) => {
    line.tries++
    if (line.cut) throw new Unreachable('cut')
    return events(...args)
  }
  return { api, line }
}

test('a job whose computer can’t report is given to another one, and its agent starts exactly once', async t => {
  const { backend, dir, home, config, start } = await setup(t, { backend: { leaseMs: 700 } })
  const otherHome = legan(join(dir, 'home-2'))
  const other = await pair(backend, otherHome)
  const { api, line } = cutOff(config)
  const first = start({ api })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'once', target: config.machineId })
  await eventually(() => line.tries >= 5 && Date.now() > run.leaseUntil, 'the lease to run out')
  assert.equal(starts(dir), 0)
  run.leaseToken = randomBytes(16).toString('hex')
  Object.assign(run, { target: other.machineId, spec: { ...run.spec, leaseToken: run.leaseToken } })
  backend.send({ type: 'run', run: run.spec })
  start({ home: otherHome, api: createApi(other) })
  await backend.settled(run.id)
  line.cut = false
  await eventually(() => !first.runner.runs.size, 'the first computer to give the job up')
  await sleep(300)
  assert.equal(starts(dir), 1)
  assert.equal(run.status, 'done')
  assert.ok(!existsSync(join(home.tasks, 'once', 'note.md')))
})

test('the first report is repeated until the server hears it, and then the agent starts', async t => {
  const { backend, dir, config, start } = await setup(t)
  const { api, line } = cutOff(config)
  start({ api })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'later' })
  await eventually(() => line.tries >= 5, 'five tries')
  assert.equal(starts(dir), 0)
  line.cut = false
  await backend.settled(run.id)
  assert.equal(starts(dir), 1)
  assert.deepEqual(types(backend.events(run.id)).at(0), 'started')
})

for (const [how, agent, more, end] of [
  ['a stop', 'claude', { source: 'source-1' }, async ({ backend, run }) => backend.askStop(run.id)],
  ['a stop', 'codex', {}, async ({ backend, run }) => backend.askStop(run.id)],
  ['the end of the runner', 'claude', { source: 'source-1' }, async ({ runner }) => runner.close()],
  ['the end of the runner', 'codex', {}, async ({ runner }) => runner.close()],
]) test(`${how} while the first report of ${agent} waits starts no agent and leaves nothing open`, async t => {
  const { backend, dir, home, config, start } = await setup(t)
  home.writeSources({ 'source-1': { agent: 'claude', address: 'https://models.example/v1', key: 'made-up-key-of-a-source' } })
  const temps = () => readdirSync(tmpdir()).filter(name => name.startsWith('legan-run-'))
  const before = temps()
  const { api, line } = cutOff(config)
  const { runner } = start({ api })
  const fileId = backend.addFile('notes.md', 'mine')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'stopped', agent, inputs: [backend.input(fileId, 'notes.md')], ...more })
  await eventually(() => line.tries >= 3 && existsSync(join(home.tasks, 'stopped/notes.md')) && (agent === 'claude' || temps().length > before.length), 'the work to be prepared')
  assert.deepEqual(readdirSync(home.sources), ['list.json'], 'the AI address is not opened before the first report is heard')
  await end({ backend, run, runner })
  await sleep(300)
  line.cut = false
  if (how === 'a stop') {
    await backend.settled(run.id)
    assert.equal(run.status, 'stopped')
  }
  await eventually(() => temps().length === before.length, 'the folder of the start to be removed')
  assert.deepEqual(readdirSync(home.sources), ['list.json'])
  assert.equal(starts(dir) + calls(dir, 'codex').length, 0)
})

for (const [status, code] of [[404, 'not_found'], [409, 'lease_lost']]) test(`a first report that is answered with ${status} starts nothing, and the folder of a chat goes too`, async t => {
  const { backend, dir, home, start } = await setup(t)
  const { runner } = start()
  const run = backend.queueRun({ prompt: 'hello', folder: 'gone', mode: 'chat', web: false })
  let asked = 0
  run.onPost.push(() => { asked++; run.status = 'lost'; return { status, code } })
  await eventually(() => asked && !runner.runs.size, 'the job to be given up')
  await sleep(300)
  assert.equal(starts(dir), 0)
  assert.equal(asked, 1)
  assert.equal(existsSync(join(home.tasks, 'gone')), false)
})

test('a run that was still being prepared when the runner ended ends as failed after the restart and starts nothing', async t => {
  const { backend, dir, config, start } = await setup(t)
  const { api, line } = cutOff(config)
  const { runner } = start({ api })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'prepared' })
  await eventually(() => line.tries >= 3 && runner.runs.get(run.id).state === 'preparing', 'the run to wait')
  await runner.close()
  start()
  await backend.settled(run.id)
  assert.deepEqual(backend.events(run.id).map(({ type, reason }) => [type, reason]), [['failed', 'runner_restarted']])
  assert.equal(starts(dir), 0)
})

test('a build whose first report waits starts neither its agent nor its checks', UNIX, async t => {
  const b = await builder(t, { files: { 'a.txt': 'a\n' }, checks: ['true'] })
  let cut = true
  const work = b.order("done('Nothing to do.')")
  let tries = 0
  work.onPost.push(() => { tries++; return cut })
  await eventually(() => tries >= 4, 'four tries')
  const code = () => existsSync(b.home.work) ? readdirSync(b.home.work).filter(name => name !== 'home') : []
  assert.deepEqual([work.events.size, code()], [0, []])
  cut = false
  await b.last(work)
  assert.ok(types(b.backend.events(work.id)).includes('started'))
  assert.ok(code().length)
})
