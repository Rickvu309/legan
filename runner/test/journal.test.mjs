import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createApi, Unreachable } from '../api.mjs'
import { probeAgents } from '../agents.mjs'
import { alive } from '../home.mjs'
import { calls } from './fake-agents.mjs'
import { eventually, setup, sleep, types } from './harness.mjs'

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const CACHED = [{ id: 'claude', name: 'Claude Code', version: '1.0.0', model: 'sonnet' }]
const seqs = events => events.map(e => e.seq)
const range = n => Array.from({ length: n }, (_, i) => i + 1)

function withEnv(t, env) {
  Object.assign(process.env, env)
  t.after(() => { for (const key of Object.keys(env)) delete process.env[key] })
}

function cli(ctx) {
  const env = { ...process.env, LEGAN_HOME: ctx.home.home, LEGAN_CLAUDE: ctx.commands.claude, LEGAN_CODEX: ctx.commands.codex }
  const child = spawn(process.execPath, [CLI, 'start'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => { output += d })
  child.stderr.on('data', d => { output += d })
  const exited = new Promise(ok => child.on('close', ok))
  return { child, exited, output: () => output }
}

test('a runner that has probed before polls at once with those agents, and the next poll carries the fresh list', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '1500' })
  const { backend, home, start } = await setup(t)
  home.writeState({ folders: {}, agents: CACHED })
  const began = Date.now()
  start()
  const machine = await backend.until(() => [...backend.machines.values()].find(m => m.polls > 0), 10000, 'the first poll')
  assert.ok(Date.now() - began < 1500, `the first poll came ${Date.now() - began} ms after start, behind the probe`)
  assert.deepEqual(machine.agents.map(a => [a.id, a.version]), [['claude', '1.0.0']])
  await backend.until(() => machine.agents.some(a => a.version === '2.1.347'), 15000, 'the fresh agents')
  assert.deepEqual(machine.agents.map(a => [a.id, a.version]), [['claude', '2.1.347'], ['codex', '0.177.3']])
  assert.deepEqual(home.readState().agents.map(a => a.version), ['2.1.347', '0.177.3'])
})

test('a run in the first answer waits for the fresh probe, and an agent it finds signed out is refused', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '300', LEGAN_FAKE_SIGNED_OUT: '1' })
  const { backend, home, start, dir } = await setup(t)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'signed-out-1' })
  start()
  await backend.settled(run.id, 15000)
  const [failed] = backend.events(run.id)
  assert.deepEqual([failed.type, failed.reason], ['failed', 'agent_signed_out'])
  assert.match(failed.error, /signed out/)
  assert.deepEqual(calls(dir), [])
})

test('a run in the first answer is reported as received before the probe ends, and its agent starts only after it', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '2000' })
  const { backend, home, start, dir } = await setup(t)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'confirm-early-1' })
  const { lines } = start({ heartbeatMs: 60000 })
  const probed = () => lines.some(l => l.startsWith('Agents on this computer'))
  await backend.until(() => run.posts > 0, 10000, 'the first report')
  assert.ok(!probed(), 'the report came before the probe ended')
  assert.deepEqual([backend.events(run.id), calls(dir)], [[], []])
  await backend.settled(run.id, 15000)
  assert.deepEqual([probed(), run.status, calls(dir).length], [true, 'done', 1])
})

test('a stop while a run waits for the first probe ends it at once, and its agent never starts', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '2000' })
  const { backend, home, start, dir } = await setup(t)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'stop-wait-1' })
  const { lines } = start({ heartbeatMs: 60000 })
  const probed = () => lines.some(l => l.startsWith('Agents on this computer'))
  await backend.until(() => run.posts > 0, 10000, 'the first report')
  backend.askStop(run.id)
  await backend.settled(run.id, 10000)
  assert.ok(!probed(), 'the stop did not wait for the probe')
  await eventually(probed, 'the probe to end', 10000)
  await sleep(300)
  assert.deepEqual(types(backend.events(run.id)), ['stopped'])
  assert.deepEqual(calls(dir), [])
})

test('two runs for one folder that both wait for the first probe: the first one runs and the second is refused', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '1000' })
  const { backend, home, start } = await setup(t)
  home.writeState({ folders: {}, agents: CACHED })
  const first = backend.queueRun({ prompt: 'write a note', folder: 'same-wait' })
  const second = backend.queueRun({ prompt: 'write a note', folder: 'same-wait' })
  start()
  await backend.settled(first.id, 15000)
  await backend.settled(second.id, 15000)
  assert.deepEqual([first.status, backend.events(second.id).at(-1).reason], ['done', 'folder_busy'])
})

test('closing the runner while a run waits for the first probe never starts its agent', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '1000' })
  const { backend, home, start, dir } = await setup(t)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'close-wait-1' })
  const { runner } = start()
  await backend.until(() => run.posts > 0, 10000, 'the first report')
  await runner.close()
  await sleep(1500)
  assert.deepEqual(calls(dir), [])
})

test('a runner killed while a run waits for the first probe leaves the run to be given out again, and it runs once', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '3000' })
  const ctx = await setup(t)
  const { backend, home, dir } = ctx
  home.writeState({ folders: {}, agents: CACHED })
  const held = backend.queueRun({ prompt: 'write a note', folder: 'kill-wait-1' })
  const first = cli(ctx)
  t.after(() => first.child.kill('SIGKILL'))
  await backend.until(() => held.posts > 0, 15000, 'the first report')
  first.child.kill('SIGKILL')
  await first.exited
  const machine = [...backend.machines.values()][0]
  const polls = machine.polls
  const restarted = cli(ctx)
  t.after(() => restarted.child.kill('SIGKILL'))
  await backend.until(() => machine.polls > polls, 15000, 'the poll after the restart')
  assert.deepEqual([machine.running, backend.events(held.id), calls(dir)], [[], [], []])
  const again = backend.queueRun({ id: held.id, prompt: 'write a note', folder: 'kill-wait-1' })
  await backend.settled(again.id, 20000)
  assert.deepEqual([again.status, calls(dir).length], ['done', 1])
})

test('a first probe that hangs holds a run only for the wait limit, then the cached agents are used', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '4000' })
  const { backend, home, start } = await setup(t)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'slow-probe-1' })
  const began = Date.now()
  start({ probeWaitMs: 300 })
  await backend.settled(run.id, 15000)
  assert.equal(run.status, 'done')
  assert.ok(Date.now() - began < 4000, `the run waited ${Date.now() - began} ms for the probe`)
})

test('the probe asks each agent its version, sign-in and sandbox at the same time', async t => {
  withEnv(t, { LEGAN_FAKE_PROBE_MS: '800' })
  const { commands, dir } = await setup(t)
  const began = performance.now()
  const agents = await probeAgents({ claude: commands.claude, codex: null }, dir)
  const took = performance.now() - began
  assert.deepEqual(agents.map(a => a.version), ['2.1.347'])
  assert.ok(took < 1500, `the probe took ${Math.round(took)} ms, as long as two checks one after the other`)
})

test('while the server is unreachable, each streamed event is written to disk about once', async t => {
  const { backend, home, start, config } = await setup(t)
  let written = 0
  const count = text => { written += Buffer.byteLength(text) }
  const counted = {
    ...home,
    writeState(state) { count(JSON.stringify(state, null, 2)); return home.writeState(state) },
    ...(home.journals && { journals: { ...home.journals, append(id, text) { count(text); return home.journals.append(id, text) }, replace(id, text) { count(text); return home.journals.replace(id, text) } } }),
  }
  const api = createApi(config)
  const events = api.events
  let downUntil = null
  api.events = (...args) => {
    downUntil ??= Date.now() + 3000
    return Date.now() < downUntil ? Promise.reject(new Unreachable('outage')) : events(...args)
  }
  start({ home: counted, api, heartbeatMs: 60000 })
  const run = backend.queueRun({ prompt: '[drip]', folder: 'outage-1' })
  await backend.until(() => downUntil && Date.now() > downUntil && run.events.size >= 200, 20000, 'the events after the outage')
  backend.askStop(run.id)
  await backend.settled(run.id, 10000)
  const all = backend.events(run.id)
  assert.deepEqual(seqs(all), range(all.length))
  const posted = all.reduce((sum, event) => sum + Buffer.byteLength(JSON.stringify(event)), 0)
  assert.ok(written < 2 * posted, `${written} bytes written to disk for ${posted} bytes of ${all.length} events`)
})

for (const when of ['after the events are on disk and before the server records them', 'after the server records the events and before the runner hears back']) {
  test(`a runner killed ${when} sends every saved event once on restart and never runs the agent again`, async t => {
    const ctx = await setup(t)
    const { backend, home, dir } = ctx
    const first = cli(ctx)
    t.after(() => first.child.kill('SIGKILL'))
    const run = backend.queueRun({ prompt: '[drip]', folder: 'crash-1' })
    let killed = null
    run.onPost.push(posted => {
      if (killed || run.posts < 3 || !posted.length) return false
      const disk = home.readState().runs[run.id]?.seq ?? 0
      killed = { disk, posted: posted.at(-1).seq }
      if (when.startsWith('after the events are on disk')) {
        first.child.kill('SIGKILL')
        return true
      }
      run.onEvent.push(event => { if (event.seq === killed.posted) first.child.kill('SIGKILL') })
      return false
    })
    await first.exited
    assert.ok(killed, first.output())
    assert.ok(killed.disk >= killed.posted, `the runner posted seq ${killed.posted} with only seq ${killed.disk} on disk`)
    const { pid } = calls(dir)[0]
    const before = backend.events(run.id).length
    const restarted = cli(ctx)
    t.after(() => restarted.child.kill('SIGKILL'))
    await backend.settled(run.id, 15000)
    const events = backend.events(run.id)
    assert.deepEqual(seqs(events), range(events.length), 'no seq is missing')
    assert.ok(events.length > before)
    assert.ok(events.length - 1 >= killed.disk, 'every event that was on disk reached the server')
    assert.deepEqual([events.at(-1).type, events.at(-1).reason], ['failed', 'runner_restarted'])
    assert.equal(types(events).filter(type => type === 'started').length, 1)
    assert.equal(calls(dir).length, 1, 'the agent ran once')
    await eventually(() => !alive(pid), 'the orphaned agent to end')
    await eventually(() => Object.keys(home.readState().runs).length === 0, 'the journal to be removed')
    await sleep(100)
  })
}
