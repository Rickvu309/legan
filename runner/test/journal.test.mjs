import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createApi, Unreachable } from '../api.mjs'
import { probeAgents } from '../agents.mjs'
import { alive } from '../home.mjs'
import { calls, fakeAgent } from './fake-agents.mjs'
import { CACHED, eventually, gated, NO_TAILSCALE, setup, sleep, types, WIDE, withEnv } from './harness.mjs'

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const seqs = events => events.map(e => e.seq)
const range = n => Array.from({ length: n }, (_, i) => i + 1)

function cli(ctx) {
  const env = { ...process.env, LEGAN_TAILSCALE: NO_TAILSCALE, LEGAN_HOME: ctx.home.home, LEGAN_CLAUDE: ctx.commands.claude, LEGAN_CODEX: ctx.commands.codex }
  const child = spawn(process.execPath, [CLI, 'start'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => { output += d })
  child.stderr.on('data', d => { output += d })
  const exited = new Promise(ok => child.on('close', ok))
  return { child, exited, output: () => output }
}

const probesIn = lines => lines.filter(l => l.startsWith('Agents on this computer')).length

test('a runner that has probed before polls at once with those agents, and the next poll carries the fresh list', async t => {
  const { backend, home, start, dir } = await setup(t)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  start()
  const machine = await backend.until(() => [...backend.machines.values()].find(m => m.polls > 0), WIDE, 'the first poll, with the probe still held')
  assert.deepEqual(machine.agents.map(a => [a.id, a.version]), [['claude', '2.1.319']])
  probe.open()
  await backend.until(() => machine.agents.some(a => a.version === '2.1.347'), WIDE, 'the fresh agents')
  assert.deepEqual(machine.agents.map(a => [a.id, a.version]), [['claude', '2.1.347'], ['codex', '0.177.3']])
  assert.deepEqual(home.readState().agents.map(a => a.version), ['2.1.347', '0.177.3'])
})

test('a run in the first answer waits for the fresh probe, and an agent it finds signed out is refused', async t => {
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  const { backend, home, start, dir } = await setup(t)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'signed-out-1' })
  start()
  await backend.until(() => run.posts > 0, WIDE, 'the first report')
  probe.open()
  await backend.settled(run.id, WIDE)
  const [failed] = backend.events(run.id)
  assert.deepEqual([failed.type, failed.reason], ['failed', 'agent_signed_out'])
  assert.match(failed.error, /signed out/)
  assert.deepEqual(calls(dir), [])
})

test('a run in the first answer is reported as received before the probe ends, and its agent starts only after it', async t => {
  const { backend, home, start, dir } = await setup(t)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'confirm-early-1' })
  const { lines } = start({ heartbeatMs: 60000 })
  await backend.until(() => run.posts > 0, WIDE, 'the first report, with the probe still held')
  assert.deepEqual([probesIn(lines), backend.events(run.id), calls(dir)], [0, [], []])
  probe.open()
  await backend.settled(run.id, WIDE)
  assert.deepEqual([run.status, calls(dir).length], ['done', 1])
})

test('a stop while a run waits for the first probe ends it at once, and its agent never starts', async t => {
  const { backend, home, start, dir } = await setup(t)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'stop-wait-1' })
  const { lines } = start({ heartbeatMs: 60000 })
  await backend.until(() => run.posts > 0, WIDE, 'the first report')
  backend.askStop(run.id)
  await backend.settled(run.id, WIDE)
  assert.equal(probesIn(lines), 0, 'the stop did not wait for the probe')
  probe.open()
  await eventually(() => probesIn(lines), 'the probe to end', WIDE)
  await sleep(300)
  assert.deepEqual(types(backend.events(run.id)), ['stopped'])
  assert.deepEqual(calls(dir), [])
})

test('two runs for one folder that both wait for the first probe: the first one runs and the second is refused', async t => {
  const { backend, home, start, dir } = await setup(t)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  const first = backend.queueRun({ prompt: 'write a note', folder: 'same-wait' })
  const second = backend.queueRun({ prompt: 'write a note', folder: 'same-wait' })
  start()
  await backend.settled(second.id, WIDE)
  await backend.until(() => first.posts > 0, WIDE, 'the report of the first run')
  probe.open()
  await backend.settled(first.id, WIDE)
  assert.deepEqual([first.status, backend.events(second.id).at(-1).reason], ['done', 'folder_busy'])
})

test('closing the runner while a run waits for the first probe never starts its agent', async t => {
  const { backend, home, start, dir } = await setup(t)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'close-wait-1' })
  const { runner, lines } = start()
  await backend.until(() => run.posts > 0, WIDE, 'the first report')
  await runner.close()
  probe.open()
  await eventually(() => probesIn(lines), 'the probe to end', WIDE)
  await sleep(300)
  assert.deepEqual(calls(dir), [])
})

test('a runner killed while a run waits for the first probe leaves the run to be given out again, and it runs once', async t => {
  const ctx = await setup(t)
  const { backend, home, dir } = ctx
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'kill-wait-1' })
  const first = cli(ctx)
  t.after(() => first.child.kill('SIGKILL'))
  await backend.until(() => run.posts > 0, WIDE, 'the first report')
  first.child.kill('SIGKILL')
  await first.exited
  const machine = [...backend.machines.values()][0]
  const { polls } = machine
  const restarted = cli(ctx)
  t.after(() => restarted.child.kill('SIGKILL'))
  const { running } = await backend.until(() => machine.polls > polls && { running: machine.running }, WIDE, 'the poll after the restart')
  assert.deepEqual([running, backend.events(run.id), calls(dir)], [[], [], []])
  probe.open()
  await backend.settled(run.id, WIDE)
  assert.deepEqual([run.status, run.givenOut, calls(dir).length], ['done', 1, 1])
})

test('a first probe that hangs holds a run only for the wait limit, then the cached agents are used', async t => {
  const { backend, home, start, dir } = await setup(t)
  gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'slow-probe-1' })
  const { lines } = start({ probeWaitMs: 300 })
  await backend.settled(run.id, WIDE)
  assert.deepEqual([run.status, probesIn(lines)], ['done', 0])
})

test('the probe asks each agent its version, sign-in and sandbox at the same time', async t => {
  const { commands, dir } = await setup(t)
  const probe = gated(t, dir)
  const checks = ['claude-sign-in', 'claude-version', 'codex-sandbox', 'codex-sign-in', 'codex-version']
  const probing = probeAgents(commands, dir)
  await eventually(() => probe.started().length === checks.length, `every check to start while the others wait (started: ${probe.started()})`, WIDE)
  assert.deepEqual(probe.started(), checks)
  probe.open()
  assert.deepEqual((await probing).map(a => a.version), ['2.1.347', '0.177.3'])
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
  let back = false
  api.events = (...args) => {
    back ||= runner.runs.get(args[0])?.pending.length >= 300
    return back || !args[2].length ? events(...args) : Promise.reject(new Unreachable('outage'))
  }
  const { runner } = start({ home: counted, api, heartbeatMs: 60000 })
  const run = backend.queueRun({ prompt: '[drip]', folder: 'outage-1' })
  await backend.until(() => run.events.size >= 300, WIDE, 'the events after the outage')
  backend.askStop(run.id)
  await backend.settled(run.id, WIDE)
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
    await backend.settled(run.id, WIDE)
    const events = backend.events(run.id)
    assert.deepEqual(seqs(events), range(events.length), 'no seq is missing')
    assert.ok(events.length > before)
    assert.ok(events.length - 1 >= killed.disk, 'every event that was on disk reached the server')
    assert.deepEqual([events.at(-1).type, events.at(-1).reason], ['failed', 'runner_restarted'])
    assert.equal(types(events).filter(type => type === 'started').length, 1)
    assert.equal(calls(dir).length, 1, 'the agent ran once')
    await eventually(() => !alive(pid), 'the orphaned agent to end', WIDE)
    await eventually(() => readdirSync(join(home.home, 'runner-runs')).length === 0, 'the journal to be removed', WIDE)
  })
}

const HOLD = { backend: { holdMs: 600000 } }
const READY = { ...CACHED[0], version: '2.1.347' }
const claudeOf = backend => [...backend.machines.values()][0]?.agents.find(a => a.id === 'claude')

test('a run that waits for an agent the person just fixed starts once the probe ends, not when the open poll does', async t => {
  const { backend, home, start, dir } = await setup(t, HOLD)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: [{ ...READY, problem: 'signed_out' }] })
  start()
  await backend.until(() => claudeOf(backend)?.problem === 'signed_out', WIDE, 'the poll with the old list')
  probe.open()
  await backend.until(() => !claudeOf(backend).problem, WIDE, 'the server to see the agent ready')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'fixed-1' })
  await backend.settled(run.id, WIDE)
  assert.deepEqual([run.status, calls(dir).length], ['done', 1])
})

test('an agent that is no longer ready is reported as soon as the probe ends', async t => {
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  const { backend, home, start, dir } = await setup(t, HOLD)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: [READY] })
  start()
  await backend.until(() => claudeOf(backend) && !claudeOf(backend).problem, WIDE, 'the poll with the old list')
  probe.open()
  await backend.until(() => claudeOf(backend).problem === 'signed_out', WIDE, 'the server to see the agent signed out')
})

test('a later probe that finds a change is reported at once too', async t => {
  const { backend, start } = await setup(t, HOLD)
  start({ probeEveryMs: 700 })
  await backend.until(() => claudeOf(backend) && !claudeOf(backend).problem, WIDE, 'the first poll')
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  await backend.until(() => claudeOf(backend).problem === 'signed_out', WIDE, 'the server to see the agent signed out')
})

test('a change cuts the open poll once, and probes that find nothing new leave it alone', async t => {
  const { backend, home, start } = await setup(t, { backend: { ...HOLD.backend, joins: false } })
  home.writeState({ folders: {}, agents: CACHED })
  const { lines } = start({ probeEveryMs: 300 })
  const machine = await backend.until(() => [...backend.machines.values()].find(m => m.polls === 2), WIDE, 'the poll after the change')
  const before = probesIn(lines)
  await eventually(() => probesIn(lines) >= before + 3, 'three more probes', WIDE)
  assert.equal(machine.polls, 2, `it polled ${machine.polls} times, saying:\n${machine.told.join('\n')}\n${lines.join('\n')}`)
})

test('a probe that takes longer than the time between probes is never joined by a second one', async t => {
  const { dir, start } = await setup(t)
  const seen = join(dir, 'probes')
  const claude = fakeAgent(dir, 'slow', `const fs = require('node:fs')
const { appendFileSync } = fs
if (!process.argv.includes('--version')) process.exit(0)
appendFileSync(${JSON.stringify(seen)}, '(')
setTimeout(() => { appendFileSync(${JSON.stringify(seen)}, ')'); console.log('2.1.347 (Claude Code)') }, 250)`)
  start({ commands: { claude }, probeEveryMs: 40 })
  await eventually(() => existsSync(seen) && readFileSync(seen, 'utf8').length >= 6, 'three probes')
  assert.match(readFileSync(seen, 'utf8'), /^(\(\))+\(?$/)
})

test('a run in the answer of a poll the probe cuts off is given out again and starts once', async t => {
  const { backend, home, start, dir } = await setup(t, HOLD)
  const probe = gated(t, dir)
  home.writeState({ folders: {}, agents: CACHED })
  backend.answers.hold = new Promise(() => {})
  const run = backend.queueRun({ prompt: 'write a note', folder: 'cut-1' })
  start()
  await backend.until(() => run.claimedAt, WIDE, 'the server to hand the run out')
  backend.answers.hold = null
  probe.open()
  await backend.settled(run.id, WIDE)
  await sleep(300)
  assert.deepEqual([run.status, run.givenOut, calls(dir).length], ['done', 1, 1])
})

test('a lost reply in the middle of a restarted backlog retries just that batch', async t => {
  const { backend, home, config, start } = await setup(t)
  const run = backend.queueRun({ prompt: 'x', folder: 'backlog' })
  Object.assign(run, { status: 'running', leaseUntil: Date.now() + 60000, machineId: config.machineId })
  const pending = [{ seq: 1, type: 'started', sessionId: 's' }, ...range(249).map(n => ({ seq: n + 1, type: 'text', text: String(n) })), { seq: 251, type: 'done', text: 'ok', files: [] }]
  home.writeState({ runs: { [run.id]: { id: run.id, leaseToken: run.leaseToken, folder: 'backlog', agent: 'claude', state: 'settling', seq: pending.length, pending } }, folders: {} })
  const sent = []
  run.onPost.push(events => {
    if (events.length) sent.push(seqs(events))
    return false
  })
  backend.dropEvents(null)
  backend.dropEvents('after')
  start({ heartbeatMs: 60000 })
  await backend.settled(run.id, WIDE)
  const all = seqs(pending)
  assert.deepEqual(sent, [all.slice(0, 100), all.slice(100, 200), all.slice(100, 200), all.slice(200)])
  assert.deepEqual(backend.events(run.id), pending)
})

test('an old state file with a repeated event past the first batch sends the next event once', async t => {
  const { backend, home, config, start } = await setup(t)
  const run = backend.queueRun({ prompt: 'x', folder: 'old' })
  Object.assign(run, { status: 'running', leaseUntil: Date.now() + 60000, machineId: config.machineId })
  const first = [{ seq: 1, type: 'started', sessionId: 's' }, ...range(99).map(n => ({ seq: n + 1, type: 'text', text: String(n) }))]
  const pending = [...first, first[49], { seq: 101, type: 'done', text: 'ok', files: [] }]
  home.writeState({ runs: { [run.id]: { id: run.id, leaseToken: run.leaseToken, folder: 'old', agent: 'claude', state: 'settling', seq: 101, pending } }, folders: {} })
  const sent = []
  run.onPost.push(events => {
    sent.push(...seqs(events))
    return false
  })
  start({ heartbeatMs: 60000 })
  await backend.settled(run.id, WIDE)
  assert.deepEqual(sent, range(101))
})

test('runs saved by an older runner are in their journals before the old state file lets them go', async t => {
  const { backend, home, start, config } = await setup(t)
  const runs = {}
  for (const folder of ['old-1', 'old-2']) {
    const run = backend.queueRun({ prompt: 'x', folder })
    Object.assign(run, { status: 'running', leaseUntil: Date.now() + 60000, machineId: config.machineId })
    runs[run.id] = { id: run.id, leaseToken: run.leaseToken, folder, agent: 'claude', state: 'running', seq: 1, pending: [{ seq: 1, type: 'started', sessionId: 's' }] }
  }
  home.writeState({ runs, folders: {} })
  const held = []
  start({ home: { ...home, writeState(state) { if (!state.runs) held.push(Object.keys(home.journals.read()).length); return home.writeState(state) } } })
  for (const id of Object.keys(runs)) await backend.settled(id, WIDE)
  assert.equal(held[0], 2, `the first save without the old runs found ${held[0]} of 2 journals`)
})

function onWrite(t, take) {
  const real = fs.writeSync
  fs.writeSync = (fd, data, ...rest) => {
    const bytes = Buffer.from(data).subarray(typeof data === 'string' ? 0 : rest[0] ?? 0)
    return real(fd, bytes.subarray(0, take(bytes.length)))
  }
  syncBuiltinESMExports()
  const restore = () => { fs.writeSync = real; syncBuiltinESMExports() }
  t.after(restore)
  return restore
}
const full = () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }) }
const record = seq => JSON.stringify({ event: { seq, type: 'text', text: 'chữ '.repeat(20) } }) + '\n'

test('a save the disk takes in pieces is written whole', async t => {
  const { home } = await setup(t)
  home.journals.append('r1', JSON.stringify({ run: { id: 'r1', state: 'running', seq: 0 } }) + '\n')
  const restore = onWrite(t, length => Math.min(length, 7))
  home.journals.append('r1', record(1))
  home.writeState({ folders: { a: { files: { 'báo-cáo.md': 'x' } } } })
  restore()
  assert.deepEqual(home.readState().runs.r1.pending.map(e => e.seq), [1])
  assert.deepEqual(home.readState().folders, { a: { files: { 'báo-cáo.md': 'x' } } })
  home.journals.closeAll()
})

test('a save cut short by a full disk fails, keeps what was saved before, and the next save is readable', async t => {
  const { home } = await setup(t)
  home.writeState({ folders: { kept: { files: {} } } })
  home.journals.append('r1', JSON.stringify({ run: { id: 'r1', state: 'running', seq: 0 } }) + '\n' + record(1))
  for (const save of [() => home.journals.append('r1', record(2)), () => home.journals.replace('r1', record(2)), () => home.writeState({ folders: {} })]) {
    let writes = 0
    const restore = onWrite(t, length => (writes++ ? full() : Math.floor(length / 2)))
    assert.throws(save, /ENOSPC/)
    restore()
  }
  home.journals.append('r1', record(2))
  assert.deepEqual(home.readState().runs.r1.pending.map(e => e.seq), [1, 2])
  assert.deepEqual(Object.keys(home.readState().folders), ['kept'])
  home.journals.closeAll()
})

test('files left by a save that was killed half way are removed on start', async t => {
  const { home, start } = await setup(t)
  const dir = join(home.home, 'runner-runs')
  mkdirSync(dir, { recursive: true })
  const left = join(dir, `${'a'.repeat(32)}.jsonl.4242.tmp`)
  const others = ['notes.txt', 'morning.jsonl', `${'a'.repeat(31)}.jsonl`].map(name => join(dir, name))
  writeFileSync(left, 'half')
  for (const other of others) writeFileSync(other, 'mine')
  start()
  await eventually(() => !existsSync(left), 'the leftover to be removed', WIDE)
  assert.ok(others.every(existsSync))
})

test('a chat turn cut off by a killed runner leaves no folder after the next start', async t => {
  const ctx = await setup(t)
  const { backend, home } = ctx
  const first = cli(ctx)
  t.after(() => first.child.kill('SIGKILL'))
  const run = backend.queueRun({ prompt: '[wait] hello', folder: 'chat-cut', mode: 'chat', web: false })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'started'), WIDE, 'the chat turn to start')
  first.child.kill('SIGKILL')
  await first.exited
  assert.ok(existsSync(join(home.tasks, 'chat-cut')))
  const restarted = cli(ctx)
  t.after(() => restarted.child.kill('SIGKILL'))
  await backend.settled(run.id, WIDE)
  assert.equal(backend.events(run.id).at(-1).reason, 'runner_restarted')
  await eventually(() => !existsSync(join(home.tasks, 'chat-cut')), 'the empty folder to go', WIDE)
})
