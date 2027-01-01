import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { within } from './clock.mjs'
import { createApi } from '../api.mjs'
import { withModels } from '../agents.mjs'
import { closeCodex, openCodex } from '../codex-app.mjs'
import { legan } from '../home.mjs'
import { repo } from '../repos.mjs'
import { plainly } from './builder.mjs'
import { calls, fakeAgent, fakeOldClaude, saying } from './fake-agents.mjs'
import { repository } from './git-fixture.mjs'
import { alive, eventually, gated, hasPid, pidIn, setup, sleep, types, WIDE, withEnv } from './harness.mjs'

const seqs = events => events.map(e => e.seq)
const range = n => Array.from({ length: n }, (_, i) => i + 1)
const started = (backend, runId) => backend.until(() => backend.events(runId).some(e => e.type === 'started'), WIDE, 'started')

test('a claimed run writes each input at the path the server gives, sends ordered events, and uploads its files before done', async t => {
  const { backend, home, start, dir } = await setup(t)
  const { lines } = start()
  const brief = backend.addFile('brief.md', 'thuê văn phòng\n')
  const report = backend.addFile('report.md', '# Báo cáo\n')
  const run = backend.queueRun({ prompt: '[summarize] the brief', folder: 'issue-7', inputs: [{ fileId: brief, path: 'inputs/brief.md' }, { fileId: report, path: 'report.md' }] })
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.deepEqual(types(events), ['started', 'text', 'done'])
  assert.deepEqual(seqs(events), range(3))
  const machine = [...backend.machines.values()][0]
  assert.deepEqual(machine.agents.map(a => [a.id, a.version]), [['claude', '2.1.347'], ['codex', '0.177.3']])
  const folder = join(home.tasks, 'issue-7')
  assert.equal(readFileSync(join(folder, 'inputs/brief.md'), 'utf8'), 'thuê văn phòng\n')
  assert.equal(readFileSync(join(folder, 'report.md'), 'utf8'), '# Báo cáo\n')
  assert.deepEqual(run.uploads.map(u => u.path), ['summary.md'])
  assert.equal(backend.files.get(run.uploads[0].fileId).bytes.toString(), 'Summary: THUÊ VĂN PHÒNG\n')
  assert.deepEqual(events.at(-1).files, [run.uploads[0].fileId])
  const uploadAt = backend.log.findIndex(l => l.route === 'artifact')
  const doneAt = backend.log.findIndex(l => l.route === 'event' && l.type === 'done')
  assert.ok(uploadAt >= 0 && uploadAt < doneAt, 'the file went up before done')
  const [call] = calls(dir)
  assert.equal(call.cwd, folder)
  assert.equal(call.streaming, '1', 'Claude Code streams a file as it is written, not in one burst at the end')
  assert.equal(call.args[call.args.indexOf('--model') + 1], 'sonnet')
  assert.equal(readFileSync(join(folder, '.prompt'), 'utf8'), '[summarize] the brief')
  const first = backend.queueRun({ prompt: 'write a note', folder: 'issue-7' })
  await backend.settled(first.id)
  const again = backend.queueRun({ prompt: 'write a note', folder: 'issue-7' })
  await backend.settled(again.id)
  assert.deepEqual([first.uploads.map(u => u.path), again.uploads.map(u => u.path)], [['note.md'], []])
  assert.deepEqual(backend.events(again.id).at(-1).files, [])
  assert.ok(!lines.join('\n').includes('THUÊ'), 'logs never carry file contents')
  await eventually(() => Object.keys(home.readState().runs).length === 0, 'the state file to forget the settled runs')
})

test('a file Claude Code is still writing shows up as a step while the agent works', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[stream] write the report', folder: 'stream-1', streams: ['textDelta', 'writeDelta'] })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'step'), WIDE, 'the step')
  await backend.until(() => backend.events(run.id).some(e => e.type === 'writeDelta'), WIDE, 'the first written text')
  assert.deepEqual(backend.events(run.id).map(({ type, label, text }) => label ? [type, label] : text ? [type, text] : [type]), [['started'], ['step', 'Writing report.md'], ['writeDelta', '# Rep']])
  assert.equal(run.status, 'running')
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.deepEqual(types(backend.events(run.id)), ['started', 'step', 'writeDelta', 'stopped'])
})

test('a server that does not say it takes live pieces never gets one, and the run ends done', async t => {
  const { backend, home, start } = await setup(t)
  const reads = t.mock.method(home, 'readConfig')
  const places = t.mock.method(home.unsent, 'place')
  start()
  const run = backend.queueRun({ prompt: '[streamed] write the report', folder: 'stream-old' })
  await backend.settled(run.id)
  assert.deepEqual(types(backend.events(run.id)), ['started', 'step', 'stepDone', 'text', 'done'])
  assert.equal(run.refused, 0)
  const live = backend.queueRun({ prompt: '[streamed] write the report', folder: 'stream-new', streams: ['textDelta', 'writeDelta'] })
  await backend.settled(live.id)
  assert.deepEqual(types(backend.events(live.id)), ['started', 'step', 'writeDelta', 'stepDone', 'textDelta', 'text', 'done'])
  assert.equal(reads.mock.callCount(), 0)
  assert.equal(places.mock.callCount(), 0)
})

test('a Codex run stays in its folder, has its own place for temporary files and names the model it was given', async t => {
  const { backend, home, start, dir } = await setup(t)
  start()
  const run = backend.queueRun({ agent: 'codex', model: 'gpt-5-codex-mini', prompt: 'Gia hạn', folder: 'issue-c' })
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.deepEqual(types(events), ['started', 'text', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.equal(events[0].model, 'gpt-5-codex-mini')
  assert.deepEqual(events.at(-1).tokens, { total: { 'gpt-5-codex-mini': { fresh: 5269, cached: 52129, written: 0, output: 334 } } })
  const [call] = calls(dir, 'codex')
  assert.ok(call.args.some(a => a.startsWith('permissions.legan_document.filesystem=') && a.endsWith(`"write",${JSON.stringify(realpathSync.native(join(home.tasks, 'issue-c')))}="write"}`)), call.args.join(' '))
  assert.ok(!call.args.includes('--ignore-user-config'), 'the person’s own model provider stays')
  assert.match(call.temp, /legan-run-/)
  assert.ok(call.tempOpen)
  await eventually(() => !existsSync(call.temp), 'the temporary folder to go')
  assert.equal(call.args[call.args.indexOf('-m') + 1], 'gpt-5-codex-mini')
  if (process.platform === 'win32') assert.ok(call.args.includes('windows.sandbox=mxc'), 'Codex is told which Windows sandbox passed the check')
  else assert.ok(!call.args.some(a => a.startsWith('windows.sandbox')))
})

const machineOf = backend => [...backend.machines.values()][0]
const claudeOf = backend => machineOf(backend).agents?.find(a => a.id === 'claude')
const codexOf = backend => machineOf(backend).agents?.find(a => a.id === 'codex')

function fakeEnv(t, name, value) {
  process.env[name] = value
  t.after(() => { delete process.env[name] })
}

test('the runner reports the Codex models this sign-in may use, and only those an API key may use on an API key', async t => {
  fakeEnv(t, 'LEGAN_FAKE_MODEL_LIST', 'listed')
  const { backend, start, commands, dir } = await setup(t, { modelListMs: 60000 })
  start()
  await backend.until(() => codexOf(backend)?.models, 60000, 'the Codex models')
  assert.deepEqual(codexOf(backend).models, ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-chat-only'])
  assert.ok(!('models' in machineOf(backend).agents.find(a => a.id === 'claude')), 'Claude Code takes its own names')
  fakeEnv(t, 'LEGAN_FAKE_API_KEY', '1')
  const [codex] = await withModels(commands, [{ id: 'codex' }], dir, { timeout: 60000 })
  assert.deepEqual(codex.models, ['gpt-6.3-astra', 'gpt-6.2-sol'])
})

for (const mode of ['missing', 'garbage', 'shape', 'items', 'hang']) {
  test(`a Codex whose model list is no use (${mode}) reports no models, is not called broken, and still runs`, async t => {
    fakeEnv(t, 'LEGAN_FAKE_MODEL_LIST', mode)
    const { backend, start, commands, dir } = await setup(t, { modelListMs: 600000 })
    const { lines } = start()
    const run = backend.queueRun({ agent: 'codex', prompt: 'Gia hạn', folder: 'issue-list' })
    await backend.settled(run.id, 60000)
    assert.equal(backend.events(run.id).at(-1).type, 'done', 'the run did not wait for the list')
    const polls = machineOf(backend).polls
    await backend.until(() => machineOf(backend).polls >= polls + 2, 60000, 'two more polls')
    assert.deepEqual([codexOf(backend).problem, codexOf(backend).models], [process.platform === 'win32' ? codexOf(backend).problem : undefined, undefined])
    assert.ok(!lines.some(l => /problem|Couldn't list/.test(l)), lines.join('\n'))
    if (mode === 'hang') {
      await closeCodex(commands.codex, 0)
      openCodex(commands.codex)
    }
    const [codex] = await withModels(commands, [{ id: 'codex', models: ['gpt-old'] }], dir, { timeout: 300 })
    assert.deepEqual(codex, { id: 'codex' }, 'an unusable list also clears the last one')
  })
}

test('a runner that closes ends the model list it is still waiting for, so no process is left behind', async t => {
  fakeEnv(t, 'LEGAN_FAKE_MODEL_LIST', 'hang')
  const { start, dir } = await setup(t, { modelListMs: 600000 })
  const { runner } = start()
  const file = join(dir, 'codex.hung')
  await eventually(() => hasPid(file), 'the list command', 60000)
  const pid = pidIn(file)
  assert.ok(alive(pid))
  await runner.close()
  await eventually(() => !alive(pid), 'the list command to end', 60000)
})

test('checks that find nothing new cut no open poll, and the models are saved with the agents', async t => {
  fakeEnv(t, 'LEGAN_FAKE_MODEL_LIST', 'listed')
  const { backend, home, start } = await setup(t, { backend: { holdMs: 600000 }, probeEveryMs: 1000, modelListMs: 60000 })
  const { lines } = start()
  await backend.until(() => codexOf(backend)?.models, 60000, 'the Codex models')
  const checks = () => lines.filter(l => l.startsWith('Agents on this computer')).length
  const [polls, before] = [machineOf(backend).polls, checks()]
  await eventually(() => checks() >= before + 3, 'three more checks', 60000)
  assert.equal(machineOf(backend).polls, polls)
  assert.deepEqual(home.readState().agents.find(a => a.id === 'codex').models, codexOf(backend).models)
})

test('each Codex run asks for the person’s tool servers and switches them off, or leaves the person’s settings out', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  for (const [listed, wanted] of [[JSON.stringify([{ name: 'notes', transport: { env: { KEY: 'planted' } } }]), 'mcp_servers={"notes"={enabled=false}}'], ['fail', '--ignore-user-config'], ['{}', '--ignore-user-config'], ['[{}]', '--ignore-user-config']]) {
    process.env.LEGAN_FAKE_CODEX_SERVERS = listed
    t.after(() => { delete process.env.LEGAN_FAKE_CODEX_SERVERS })
    const run = backend.queueRun({ agent: 'codex', prompt: 'Gia hạn', folder: 'issue-servers' })
    await backend.settled(run.id)
    const { args } = calls(dir, 'codex').at(-1)
    assert.ok(args.includes(wanted), args.join(' '))
    assert.ok(!args.join(' ').includes('planted'))
  }
})

const UNIX = { skip: process.platform === 'win32' }

const lookable = async (t, options) => {
  const can = { problem: null }
  const s = await setup(t, { backend: { holdMs: 600000 }, sandbox: { problem: async () => can.problem }, ...options })
  const settings = process.env.CLAUDE_CONFIG_DIR
  mkdirSync(settings, { recursive: true })
  s.commands.gh = fakeAgent(s.dir, 'gh', "require('node:fs').existsSync(__filename + '.in') ? process.stdout.write('gho_x') : (console.error('no oauth token found for github.com'), process.exitCode = 1)")
  const machine = () => machineOf(s.backend)
  const lookedAt = () => machine()?.looked?.mark ?? 0
  const firstLook = async () => {
    const again = setInterval(s.backend.endPolls, 1000)
    await eventually(lookedAt, 'the first look').finally(() => clearInterval(again))
  }
  const look = async () => {
    const asked = Date.now()
    const ask = () => s.backend.send({ type: 'look' })
    ask()
    const again = setInterval(ask, 1000)
    await eventually(() => lookedAt() >= asked, 'the answer').finally(() => clearInterval(again))
    return asked
  }
  return { ...s, can, settings, machine, lookedAt, firstLook, look }
}

test('asked to look, the runner checks agents, settings, sandbox, repositories and GitHub at once, and answers', UNIX, async t => {
  const { dir, backend, home, can, settings, machine, look, start } = await lookable(t)
  start()
  await eventually(() => machine()?.agents?.length === 2 && machine().runsCommands && machine().repos && machine().github?.state === 'signed_out', 'the first facts')
  assert.equal(claudeOf(backend).settings, undefined)

  can.problem = 'No sandbox.'
  writeFileSync(join(settings, 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: ['/'] } }))
  writeFileSync(join(dir, 'gh.in'), '')
  const { folder, key } = repository(dir)
  assert.equal(await repo(home, ['add', folder], () => {}), 0)
  await look()
  const { agents, runsCommands, github, repos } = machine()
  assert.equal(agents.find(one => one.id === 'claude').settings, 'too_wide')
  assert.deepEqual([runsCommands, github.state, repos.map(one => one.key)], [false, 'signed_in', [key]])
  assert.ok(!JSON.stringify(agents).includes('/'), 'no path is reported')
})

test('a model list that arrives after a newer look changes nothing', UNIX, async t => {
  fakeEnv(t, 'LEGAN_FAKE_MODEL_LIST', 'hang')
  fakeEnv(t, 'CODEX_API_KEY', 'made-up-key')
  const modelListMs = 2000
  const { backend, settings, firstLook, look, start } = await lookable(t, { modelListMs })
  start()
  await firstLook()
  writeFileSync(join(settings, 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: ['/'] } }))
  const asked = await look()
  const seen = new Set()
  while (Date.now() < asked + modelListMs + 500) {
    seen.add(claudeOf(backend).settings)
    await sleep(20)
  }
  assert.deepEqual([...seen], ['too_wide'])
})

test('a look that finds nothing new still answers, each time it is asked for', UNIX, async t => {
  const { machine, look, start } = await lookable(t)
  start()
  await eventually(() => machine()?.agents?.length === 2, 'the first facts')
  await look()
  const { mark } = machine().looked
  await look()
  assert.notEqual(machine().looked.mark, mark, 'each look has its own mark')
})

test('an ask that comes again during the look it asked for starts no second one', UNIX, async t => {
  const { backend, dir, lookedAt, firstLook, start } = await lookable(t)
  const { lines } = start()
  const looks = () => lines.filter(line => line.startsWith('Agents on this computer')).length
  await firstLook()
  await sleep(500)
  const [before, probes] = [looks(), gated(t, dir)]
  const asked = Date.now()
  backend.send({ type: 'look' })
  await eventually(() => probes.started().length, 'the look')
  backend.send({ type: 'look' })
  await sleep(300)
  probes.open()
  await eventually(() => lookedAt() >= asked, 'the answer')
  await sleep(500)
  assert.equal(looks(), before + 1)
})

test('a command the runner does not know is passed over, and work goes on', async t => {
  const { backend, start } = await setup(t)
  const { lines } = start()
  await eventually(() => machineOf(backend)?.polls > 2 && machineOf(backend).looked, 'the first facts')
  backend.send({ type: 'something_later', any: 'thing' })
  await eventually(() => lines.some(line => line.includes('something_later')), 'the note')
  const run = backend.queueRun({ prompt: 'Say hello.' })
  assert.equal((await backend.settled(run.id)).status, 'done')
})

test('with a server that never asks, the runner still looks by itself', async t => {
  const { backend, start } = await setup(t, { probeEveryMs: 1000 })
  start()
  const at = () => machineOf(backend)?.looked ? machineOf(backend).seenAt - machineOf(backend).looked.agoMs : 0
  await eventually(at, 'the first look')
  const first = at()
  await eventually(() => at() > first + 900, 'a later look')
})

test('when it is time for the next look before one has ended, that look still ends and is reported', async t => {
  const { backend, start } = await setup(t, { probeEveryMs: 20 })
  start()
  const marks = new Set()
  await eventually(() => {
    const { mark } = machineOf(backend)?.looked ?? {}
    if (mark) marks.add(mark)
    return marks.size > 2
  }, 'three looks')
})

for (const fault of ['LEGAN_FAKE_NO_SANDBOX', 'LEGAN_FAKE_OPEN_SANDBOX']) test(`a Codex that can’t be held inside its folder is reported as not usable, and the runner never starts it (${fault})`, async t => {
  fakeEnv(t, fault, '1')
  const { backend, start, dir } = await setup(t, { sandbox: { ...plainly, problem: async () => 'Builds need another tool.' } })
  start()
  await backend.until(() => [...backend.machines.values()][0].agents?.length, WIDE, 'the agents')
  const codex = [...backend.machines.values()][0].agents.find(a => a.id === 'codex')
  assert.equal(codex.problem, 'sandbox')
  assert.ok(!('windowsSandbox' in codex), 'the sandbox choice stays on this computer')
  const run = backend.queueRun({ agent: 'codex', prompt: 'Gia hạn', folder: 'issue-no-sandbox' })
  await backend.settled(run.id)
  assert.equal(backend.events(run.id).at(-1).type, 'failed')
  assert.match(backend.events(run.id).at(-1).error, /safety sandbox can't start on this computer, so Legan won't run it here\. Update Codex there, or use Claude Code\.$/)
  assert.deepEqual(calls(dir, 'codex'), [])
})

test('a computer that lets no sandbox start says so, and names what helps there', async t => {
  withEnv(t, { LEGAN_FAKE_NO_SANDBOX: '1' })
  const { backend, start, dir } = await setup(t, { sandbox: { ...plainly, codexProblem: async () => 'This computer stops it. See the repair.' } })
  start()
  await backend.until(() => [...backend.machines.values()][0].agents?.length, WIDE, 'the agents')
  const run = backend.queueRun({ agent: 'codex', prompt: 'Gia hạn', folder: 'issue-stopped' })
  await backend.settled(run.id)
  assert.equal(backend.events(run.id).at(-1).error, "Codex's safety sandbox can't start on this computer, so Legan won't run it here. This computer stops it. See the repair. Until then, use Claude Code.")
  assert.deepEqual(calls(dir, 'codex'), [])
})

test('an agent that fails sends failed with its error, and a bad run is refused without starting anything', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  const failing = backend.queueRun({ prompt: '[fail] please', folder: 'f1' })
  await backend.settled(failing.id)
  assert.deepEqual(types(backend.events(failing.id)), ['started', 'failed'])
  assert.equal(backend.events(failing.id).at(-1).error, 'boom: the agent fell over')
  const escape = backend.queueRun({ prompt: 'x', folder: '../escape' })
  const model = backend.queueRun({ prompt: 'x', folder: 'f2', model: '--dangerously-skip-permissions' })
  const input = backend.queueRun({ prompt: 'x', folder: 'f3', inputs: [{ fileId: backend.addFile('a', 'a'), path: '../../a' }] })
  const sneaky = backend.queueRun({ prompt: 'x', folder: 'f4', inputs: [{ fileId: backend.addFile('b', 'b'), path: 'inputs/../../b' }] })
  const absolute = backend.queueRun({ prompt: 'x', folder: 'f5', inputs: [{ fileId: backend.addFile('c', 'c'), path: '/tmp/c' }] })
  for (const run of [escape, model, input, sneaky, absolute]) {
    await backend.settled(run.id)
    assert.deepEqual(types(backend.events(run.id)), ['failed'], run.spec.folder)
  }
  assert.equal(calls(dir).length, 1)
})

test('a second run for a busy folder is refused, and runs in other folders go ahead', async t => {
  const { backend, start } = await setup(t)
  start()
  const slow = backend.queueRun({ prompt: '[wait]', folder: 'same' })
  await started(backend, slow.id)
  const busy = backend.queueRun({ prompt: 'write a note', folder: 'same' })
  const other = backend.queueRun({ prompt: 'write a note', folder: 'other' })
  await backend.settled(busy.id)
  await backend.settled(other.id)
  assert.equal(backend.events(busy.id).at(-1).reason, 'folder_busy')
  assert.equal(other.status, 'done')
  backend.askStop(slow.id)
  await backend.settled(slow.id)
})

test('a stop command ends the agent, and stopped is sent only after the process has closed', async t => {
  const { backend, start, dir } = await setup(t)
  start({ killGraceMs: 600 })
  const run = backend.queueRun({ prompt: '[wait] [ignore-term]', folder: 'stop-1' })
  await started(backend, run.id)
  const [{ pid }] = calls(dir)
  let aliveAtStopped
  run.onEvent.push(e => { if (e.type === 'stopped') aliveAtStopped = alive(pid) })
  const asked = Date.now()
  backend.askStop(run.id)
  await backend.settled(run.id)
  if (process.platform !== 'win32') assert.ok(Date.now() - asked >= 600, 'stopped waited for SIGKILL')
  assert.equal(aliveAtStopped, false)
  const events = backend.events(run.id)
  assert.deepEqual(types(events).at(-1), 'stopped')
  assert.deepEqual(seqs(events), range(events.length))
})

test('what the agent of a document or a chat left running has ended when the run is reported, after a stop and after a normal end', UNIX, async t => {
  const { backend, start, home } = await setup(t)
  start()
  const leftBy = folder => pidIn(join(home.tasks, folder, 'left.pid'))
  for (const mode of ['work', 'chat']) {
    const stopped = backend.queueRun({ prompt: '[leaves] [wait]', folder: `left-stop-${mode}`, mode })
    await started(backend, stopped.id)
    let aliveAtEnd
    stopped.onEvent.push(event => { if (event.type === 'stopped') aliveAtEnd = alive(leftBy(`left-stop-${mode}`)) })
    backend.askStop(stopped.id)
    await backend.settled(stopped.id)
    assert.deepEqual([stopped.status, aliveAtEnd], ['stopped', false], mode)
    const done = backend.queueRun({ prompt: '[leaves]', folder: `left-done-${mode}`, mode })
    await backend.settled(done.id)
    assert.deepEqual([done.status, alive(leftBy(`left-done-${mode}`))], ['done', false], mode)
  }
})

test('stopping a run ends everything the agent started, so no process is left behind', async t => {
  const { backend, start, dir } = await setup(t)
  start({ killGraceMs: WIDE })
  const run = backend.queueRun({ prompt: '[wait] [grandchild]', folder: 'stop-tree' })
  await started(backend, run.id)
  const [{ pid, cwd }] = calls(dir)
  const file = join(cwd, 'grandchild.pid')
  await eventually(() => hasPid(file), 'the grandchild pid')
  const grandchild = pidIn(file)
  t.after(() => { try { process.kill(grandchild, 'SIGKILL') } catch {} })
  assert.ok(alive(grandchild))
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
  assert.equal(alive(pid), false)
  await eventually(() => !alive(grandchild), 'the grandchild to end')
})

async function stoppedWhileSaving(t, { silent = false, prepare = () => {} } = {}) {
  const { backend, start, commands, dir, home } = await setup(t)
  const session = 'b5a0c2d4-0000-4000-8000-000000000002'
  commands.claude = fakeAgent(dir, 'saving', `
if (process.argv.includes('--version')) console.log('2.1.347 (Claude Code)')
else if (process.argv.includes('auth')) console.log(JSON.stringify({ loggedIn: true }))
else process.stdin.resume().on('end', () => {
  const result = () => console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'Saved.', total_cost_usd: 0.01 }))
  const saving = process.cwd().endsWith('/saving') && !require('node:fs').existsSync('saved.md')
  if (saving) {
    require('node:fs').writeFileSync('saved.md', String(process.pid))
    process.on('SIGINT', ${silent} ? () => {} : result)
    process.on('SIGUSR2', () => process.exit(0))
    setInterval(() => {}, 1000)
  }
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: '${session}', model: 'haiku' }))
  if (!saving) result()
})`)
  const { runner } = start({ killGraceMs: 5000 })
  const run = backend.queueRun({ prompt: 'write', folder: 'saving', ...await prepare({ dir, home }) })
  await started(backend, run.id)
  const pid = pidIn(join(home.tasks, 'saving', 'saved.md'))
  backend.askStop(run.id)
  if (silent) return { backend, home, runner, session, pid, run }
  await backend.settled(run.id)
  assert.ok(alive(pid))
  assert.equal(backend.events(run.id).at(-1).costUsd, 0.01)
  return { backend, start, dir, home, runner, session, pid, run }
}

test('a queued resume leaves its folder untouched when the runner closes', UNIX, async t => {
  const { backend, home, runner, session, pid } = await stoppedWhileSaving(t)
  assert.ok(runner.busy().length)
  const resume = backend.queueRun({ prompt: 'next', folder: 'other', resumeSessionId: session })
  await eventually(() => runner.runs.get(resume.id)?.state === 'preparing', 'the queued resume')
  await runner.close()
  assert.equal(alive(pid), false)
  await sleep(200)
  assert.equal(existsSync(join(home.tasks, 'other')), false)
})

test('a stop reports the cost at the result and holds the folder and session until exit', UNIX, async t => {
  const { backend, session, pid, run } = await stoppedWhileSaving(t)
  const same = backend.queueRun({ prompt: 'next', folder: 'saving' })
  const resume = backend.queueRun({ prompt: 'next', folder: 'other', resumeSessionId: session })
  const free = backend.queueRun({ prompt: 'next', folder: 'free' })
  await backend.settled(free.id)
  assert.equal(free.status, 'done')
  assert.ok(alive(pid))
  assert.deepEqual([same, resume].map(r => backend.events(r.id)), [[], []])
  process.kill(pid, 'SIGUSR2')
  await Promise.all([same, resume].map(r => backend.settled(r.id)))
  assert.deepEqual([same.status, resume.status], ['done', 'done'])
  assert.deepEqual(types(backend.events(run.id)), ['started', 'stopped'])
  assert.deepEqual(run.uploads, [])
})

test('a run that loses its lease after a stop holds its folder and the runner until its process exits', UNIX, async t => {
  const { backend, runner, pid, run } = await stoppedWhileSaving(t, { silent: true })
  await eventually(() => runner.runs.get(run.id)?.state === 'stopping', 'the stop')
  backend.loseLease(run.id)
  await eventually(() => !runner.runs.has(run.id), 'the lost lease')
  assert.ok(alive(pid))
  assert.ok(runner.busy().length)
  const same = backend.queueRun({ prompt: 'next', folder: 'saving' })
  await eventually(() => runner.runs.get(same.id)?.state === 'preparing', 'the queued run')
  await sleep(500)
  assert.deepEqual([alive(pid), backend.events(same.id)], [true, []])
  process.kill(pid, 'SIGUSR2')
  await backend.settled(same.id)
  assert.equal(same.status, 'done')
  await eventually(() => !runner.busy().length, 'nothing left to wait for')
})

test('a runner that closes has removed the copy that a stopped chat read', UNIX, async t => {
  const { home, runner, pid, run } = await stoppedWhileSaving(t, {
    async prepare({ dir, home }) {
      const source = repository(dir)
      assert.equal(await repo(home, ['add', source.folder], () => {}), 0)
      return { closed: true, read: { repository: source.key } }
    },
  })
  const copy = join(home.tasks, 'saving', 'repository')
  assert.ok(existsSync(copy))
  await runner.close()
  assert.deepEqual([alive(pid), existsSync(copy), home.readState().folders[run.spec.folder].copy], [false, false, undefined])
})

test('a runner that starts again waits for a stopped Claude Code that is still saving before it takes work', UNIX, async t => {
  const { backend, start, dir, home, pid, run } = await stoppedWhileSaving(t)
  const again = join(dir, 'again')
  cpSync(home.home, again, { recursive: true })
  const next = legan(again)
  const seen = []
  start({ home: next, log: line => { if (/sending what the last runner left unsent/.test(line)) seen.push(alive(pid)) } })
  await eventually(() => seen.length, 'the next start')
  assert.deepEqual(seen, [false])
  assert.deepEqual([run.status, types(backend.events(run.id))], ['stopped', ['started', 'stopped']])
})

test('a run whose files are still coming when the runner closes gets none of them, and the next start reports it', UNIX, async t => {
  const { backend, home, start } = await setup(t)
  const { runner } = start()
  const inputs = ['one.md', 'two.md'].map(path => ({ fileId: backend.addFile(path, path), path }))
  const release = backend.holdTransfers('input')
  const run = backend.queueRun({ prompt: 'write', folder: 'coming', inputs })
  await eventually(() => backend.transfers.input.now === 2, 'the downloads')
  await runner.close()
  release()
  await sleep(300)
  assert.deepEqual(readdirSync(join(home.tasks, 'coming')), [])
  start()
  await backend.settled(run.id)
  assert.equal(backend.events(run.id).at(-1).reason, 'runner_restarted')
})

test('a stop lets a draft that is still going up arrive before it is reported', UNIX, async t => {
  const { backend, start } = await setup(t)
  start({ draftWaitMs: WIDE })
  const release = backend.holdTransfers('artifact')
  const run = backend.queueRun({ prompt: '[check] [cut-done]', folder: 'draft' })
  await eventually(() => backend.transfers.artifact.now === 1, 'the draft')
  backend.askStop(run.id)
  await sleep(1000)
  assert.equal(run.status, 'stopping')
  release()
  await backend.settled(run.id)
  assert.deepEqual([run.status, run.uploads.map(u => u.draft)], ['stopped', [true]])
})

test('a stop after the draft arrived is reported at the result', UNIX, async t => {
  const { backend, start } = await setup(t)
  const { runner } = start()
  const run = backend.queueRun({ prompt: '[check] [cut-done]', folder: 'drafted' })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'text' && e.text === 'Correcting.'), WIDE, 'the check')
  let working
  run.onEvent.push(event => { if (event.type === 'stopped') working = runner.busy().length })
  backend.askStop(run.id)
  await backend.settled(run.id)
  assert.deepEqual([run.status, working], ['stopped', 1])
})

test('a stopped Claude Code reports what it spent, and a result it prints on its way out neither ends the run as done nor sends its files', { skip: process.platform === 'win32' }, async t => {
  const { backend, start } = await setup(t)
  start({ killGraceMs: WIDE })
  for (const [prompt, spent] of [['[interrupt] write', { costUsd: 0.02, tokens: { total: { haiku: { fresh: 5, cached: 11, written: 13, output: 7 } } } }], ['[interrupt-done] write', { costUsd: 0.001, finished: true }]]) {
    const run = backend.queueRun({ prompt, folder: `late-${spent.costUsd}` })
    await backend.until(() => backend.events(run.id).some(e => e.type === 'text'), WIDE, 'the first words')
    backend.askStop(run.id)
    await backend.settled(run.id)
    const { seq, ...end } = backend.events(run.id).at(-1)
    assert.ok(seq > 1)
    assert.deepEqual(end, { type: 'stopped', ...spent })
    assert.deepEqual([run.status, run.uploads], ['stopped', []])
  }
})

test('a key inside the name of a model leaves the computer hidden in the token counts, and the counts stay', async t => {
  const { backend, start } = await setup(t)
  start()
  const counts = { inputTokens: 5, cacheReadInputTokens: 11, cacheCreationInputTokens: 13, outputTokens: 7 }
  for (const more of [{ subtype: 'success', is_error: false, result: 'Done.' }, { subtype: 'error_during_execution', is_error: true, errors: ['No.'] }]) {
    const run = backend.queueRun({ prompt: saying([{ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' }, { type: 'result', total_cost_usd: 0.01, modelUsage: { [`own/sk-${'a1B2'.repeat(6)}`]: counts }, ...more }]), folder: more.subtype })
    await backend.settled(run.id)
    assert.deepEqual(backend.events(run.id).at(-1).tokens, { total: { 'own/[redacted]': { fresh: 5, cached: 11, written: 13, output: 7 } } })
  }
})

test('a stop while Claude Code closes after its question ends the run as stopped, with its cost', { skip: process.platform === 'win32' }, async t => {
  const { backend, home, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[ask-linger]', folder: 'ask-stop' })
  await eventually(() => existsSync(join(home.tasks, 'ask-stop', '.asked')), 'the question')
  await started(backend, run.id)
  backend.askStop(run.id)
  await backend.settled(run.id)
  const { seq: _seq, ...end } = backend.events(run.id).at(-1)
  assert.deepEqual(end, { type: 'stopped', costUsd: 0.001, finished: true })
})

test('a stop that went out on a poll that was cut comes again, and the run stops once', async t => {
  const { backend, start } = await setup(t, { backend: { stopAgainMs: 300 } })
  start({ killGraceMs: WIDE, pollRetryMs: [50], gapRetryMs: [50] })
  const run = backend.queueRun({ prompt: '[interrupt] write', folder: 'lost-stop' })
  await backend.until(() => backend.events(run.id).some(e => e.type === 'text'), WIDE, 'the first words')
  backend.askStop(run.id, { lost: true })
  await backend.settled(run.id)
  const stopped = backend.events(run.id).filter(e => e.type === 'stopped')
  assert.deepEqual([run.status, stopped.length], ['stopped', 1])
  if (process.platform !== 'win32') assert.equal(stopped[0].costUsd, 0.02)
})

for (const kind of ['stop', 'look']) {
  test(`a ${kind} handed out on a poll the runner has just cut comes with its next poll, once`, UNIX, async t => {
    const { backend, dir, home, lookedAt, firstLook, start } = await lookable(t, { wakeCheckMs: 50 })
    start()
    const run = backend.queueRun({ prompt: '[wait]', folder: 'cut-poll' })
    await started(backend, run.id)
    await firstLook()
    await sleep(500)
    const { promise, resolve } = Promise.withResolvers()
    backend.answers.hold = promise
    const asked = Date.now()
    if (kind === 'stop') backend.askStop(run.id)
    else backend.send({ type: 'look' })
    await eventually(() => backend.given.some(([, type]) => type === kind), 'the command to go out')
    const [cut] = backend.given.find(([, type]) => type === kind)
    assert.equal(await repo(home, ['add', repository(dir).folder], () => {}), 0)
    await eventually(() => backend.pollTimes.length > cut, 'the poll after the cut')
    backend.answers.hold = null
    resolve()
    if (kind === 'stop') await backend.settled(run.id, 5000)
    else await eventually(() => lookedAt() >= asked, 'the answer', 5000)
    await sleep(500)
    assert.deepEqual(backend.given.filter(([, type]) => type === kind), [[cut, kind], [cut + 1, kind]])
    if (kind === 'stop') assert.deepEqual([run.status, types(backend.events(run.id)).filter(type => type === 'stopped')], ['stopped', ['stopped']])
  })
}

test('one stop costs one poll and one look costs two, whether or not the server knows what the runner has heard', UNIX, async t => {
  for (const hears of [true, false]) {
    const { backend, lookedAt, firstLook, start } = await lookable(t, { backend: { holdMs: 600000, hears } })
    start()
    const run = backend.queueRun({ prompt: '[wait]', folder: 'count-polls' })
    await started(backend, run.id)
    await firstLook()
    await sleep(500)
    const before = backend.given.length
    const polls = async act => {
      const earlier = backend.pollTimes.length
      await act()
      await sleep(500)
      return backend.pollTimes.length - earlier
    }
    assert.equal(await polls(async () => {
      backend.askStop(run.id)
      await backend.settled(run.id)
    }), 1)
    assert.equal(await polls(async () => {
      const asked = Date.now()
      backend.send({ type: 'look' })
      await eventually(() => lookedAt() >= asked, 'the answer')
    }), 2)
    assert.deepEqual(backend.given.slice(before).map(([, type]) => type), ['stop', 'look'])
  }
})

test('a runner that restarts between hearing a stop and ending the run is told again, and the run stops once', UNIX, async t => {
  const { backend, start } = await setup(t, { backend: { holdMs: 600000 } })
  const { runner } = start({ killGraceMs: WIDE })
  const run = backend.queueRun({ prompt: '[wait] [ignore-term]', folder: 'stop-restart' })
  await started(backend, run.id)
  let away = true
  run.onPost.push(() => away)
  backend.askStop(run.id)
  await eventually(() => machineOf(backend).stopping?.includes(run.id), 'the runner to say that it heard')
  const stops = () => backend.given.filter(([, type]) => type === 'stop').length
  assert.equal(stops(), 1)
  await runner.close()
  start({ killGraceMs: 300, retryMs: [50] })
  await eventually(() => stops() === 2, 'the stop to come again')
  await eventually(() => machineOf(backend).stopping?.includes(run.id), 'the new runner to say that it heard')
  away = false
  await backend.settled(run.id)
  assert.deepEqual([run.status, stops(), types(backend.events(run.id)).filter(type => type === 'stopped')], ['stopped', 2, ['stopped']])
})

test('{ stop: true } from an event post stops the run too', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[wait]', folder: 'stop-2' })
  await started(backend, run.id)
  backend.askStop(run.id, { via: 'events' })
  await backend.settled(run.id)
  assert.equal(run.status, 'stopped')
  assert.equal(alive(calls(dir)[0].pid), false)
})

test('a run whose last line says it has no question is done, with its file and without that line', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[no-question]', folder: 'no-question' })
  await backend.settled(run.id)
  assert.equal(run.status, 'done')
  const end = backend.events(run.id).at(-1)
  assert.deepEqual([end.type, end.text, end.files.length], ['done', 'The report is ready.', 1])
})

test('a question ends the run, and the answer resumes the same agent session', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  const asking = backend.queueRun({ prompt: '[ask] first', folder: 'q1' })
  await backend.settled(asking.id)
  const events = backend.events(asking.id)
  assert.deepEqual(types(events), ['started', 'text', 'question'])
  assert.equal(events.at(-1).text, 'Which year should the summary cover?')
  assert.deepEqual([events.at(-1).costUsd, events.at(-1).finished], [0.001, true])
  assert.equal(asking.status, 'waiting_input')
  assert.deepEqual(asking.uploads, [])
  const answer = backend.queueRun({ prompt: '2026, thanks', folder: 'q1', resumeSessionId: events[0].sessionId })
  await backend.settled(answer.id)
  assert.equal(answer.status, 'done')
  const resumed = calls(dir)[1].args
  assert.equal(resumed[resumed.indexOf('--resume') + 1], events[0].sessionId)
  assert.deepEqual(answer.uploads.map(u => u.path).sort(), ['draft.md', 'note.md'])
})

test('a saved conversation that is gone is reported as its own reason, wherever the program says so, and any other failure is not', async t => {
  const { backend, start } = await setup(t)
  start()
  const id = 'b5a0c2d4-0000-4000-8000-000000000009'
  const said = `No conversation found with session ID: ${id}`
  const cases = [
    { prompt: '[gone]', error: said, reason: 'conversation_gone' },
    { prompt: '[gone-stderr]', error: said, reason: 'conversation_gone' },
    { prompt: '[gone]', agent: 'codex', error: `Error: thread/resume: thread/resume failed: no rollout found for thread id ${id} (code -32600)`, reason: 'conversation_gone' },
    { prompt: '[fail]', error: 'boom: the agent fell over' },
  ]
  for (const [i, { error, reason, ...spec }] of cases.entries()) {
    const run = backend.queueRun({ ...spec, folder: `gone-${i}`, resumeSessionId: id })
    await backend.settled(run.id)
    const last = backend.events(run.id).at(-1)
    assert.deepEqual([last.type, last.error, last.reason], ['failed', error, reason], JSON.stringify(spec))
    if (reason) assert.deepEqual(types(backend.events(run.id)), ['failed'])
  }
})

const ENDED = 'could not read /srv/lan/config.toml for lan@mail.example at https://host.example/v1?key=made-up-9f3a, x-api-key: made-up-7c1b'
const ENDED_SHOWN = 'could not read [path] for [address] at [address] x-api-key: [redacted]'

test('a signal before the final Codex event keeps only diagnostics after the first event', UNIX, async t => {
  const { backend, start, home } = await setup(t)
  start()
  for (const later of [false, true]) {
    const folder = `signal-${later}`
    const run = backend.queueRun({ agent: 'codex', folder, prompt: later ? '[signal][started]' : '[signal]' })
    if (later) {
      await started(backend, run.id)
      writeFileSync(join(home.tasks, folder, 'reported'), '')
    }
    await backend.settled(run.id)
    const { type, error } = backend.events(run.id).at(-1)
    assert.deepEqual([type, error], ['failed', later ? 'A diagnostic message' : 'Codex exited with code SIGKILL before it finished.'])
  }
})

test('the last words of a program are shown without a path, an address or a key, wherever it says them', async t => {
  const { backend, start } = await setup(t)
  start()
  for (const agent of ['claude', 'codex']) for (const inside of [false, true]) {
    const run = backend.queueRun({ prompt: `[ends]${JSON.stringify({ words: ENDED, inside })}`, agent, folder: `ends-${agent}-${inside}` })
    await backend.settled(run.id)
    const { type, error, reason } = backend.events(run.id).at(-1)
    assert.deepEqual([type, error, reason], ['failed', ENDED_SHOWN, undefined], `${agent}, ${inside ? 'in its answer' : 'beside its answer'}`)
  }
})

test('the reason why a run ended is found in the whole words of the program', async t => {
  const { backend, start } = await setup(t)
  start()
  const id = 'b5a0c2d4-0000-4000-8000-000000000009'
  for (const [at, [spec, ends, reason]] of [
    [{ resumeSessionId: id }, { words: `'/srv/lan No conversation found with session ID: ${id}'` }, 'conversation_gone'],
    [{ resumeSessionId: id, agent: 'codex' }, { words: `'/srv/lan no rollout found for thread id ${id}'`, inside: true }, 'conversation_gone'],
    [{ resumeSessionId: id, agent: 'codex' }, { words: 'Error: thread/resume: thread/resume failed: This chat uses model provider “legan_0e6cf380c114”, which is no longer configured. (code -32600)' }, 'conversation_gone'],
    [{}, { words: "'/srv/lan Failed to authenticate. API Error: 401 made up'", inside: true }, 'account_expired'],
    [{ agent: 'codex' }, { words: "'/srv/lan unexpected status 401 Unauthorized: made up'", inside: true }, 'account_expired'],
    [{}, { words: ENDED, limited: true }, 'plan_limit'],
  ].entries()) {
    const run = backend.queueRun({ ...spec, prompt: `[ends]${JSON.stringify(ends)}`, folder: `why-${at}` })
    await backend.settled(run.id)
    const last = backend.events(run.id).at(-1)
    assert.deepEqual([last.type, last.reason], ['failed', reason], ends.words)
    assert.doesNotMatch(last.error, /srv|made-up|host\.example/)
  }
})

test('a run whose saved conversation is gone is off the list of running ones at once, so the server can give it out again', async t => {
  const { backend, start } = await setup(t, { backend: { holdMs: 60_000 } })
  start()
  await eventually(() => backend.pollTimes.length, 'the first poll')
  const run = backend.queueRun({ prompt: '[gone]', folder: 'again', resumeSessionId: 'b5a0c2d4-0000-4000-8000-000000000009' })
  await backend.settled(run.id)
  const [machine] = backend.machines.values()
  await eventually(() => !machine.running.includes(run.id), 'a poll without the ended run', 5000)
})

test('a run that a dropped poll took comes back with the next poll, also in the same tick of the clock', async t => {
  const { backend, config } = await setup(t, { backend: { holdMs: 60_000 } })
  const api = createApi(config)
  const poll = signal => api.poll({ agents: [], running: [] }, signal ?? AbortSignal.timeout(5000)).catch(() => null)
  t.mock.method(Date, 'now', () => 1_700_000_000_000)
  const dropped = new AbortController()
  void poll(dropped.signal)
  await eventually(() => backend.pollTimes.length === 1, 'the first poll')
  const newer = poll()
  await eventually(() => backend.pollTimes.length === 2, 'the second poll')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'tick' })
  dropped.abort()
  const answers = [await newer, await poll()]
  assert.deepEqual(answers.flatMap(answer => answer?.commands ?? []).map(command => command.run.id), [run.id])
})

test('events cut off by a dropped connection are sent again with the same seqs, never lost or doubled', async t => {
  const { backend, start } = await setup(t)
  start({ heartbeatMs: 60000 })
  backend.dropEvents('none')
  backend.dropEvents('after')
  backend.dropEvents('before')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'drop-1' })
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.deepEqual(types(events), ['started', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.deepEqual(seqs(events), range(7))
  assert.ok(run.duplicates > 0, 'the saved batch came again and changed nothing')
})

test('409 lease_lost ends the agent and the runner sends nothing more for that run', async t => {
  const { backend, start, dir, home } = await setup(t)
  const { lines } = start()
  const run = backend.queueRun({ prompt: '[wait]', folder: 'lease-1' })
  await started(backend, run.id)
  const { pid } = calls(dir)[0]
  backend.loseLease(run.id)
  await backend.until(() => run.refused > 0, WIDE, 'the 409')
  await backend.until(() => !alive(pid), WIDE, 'the agent to end')
  const posts = run.posts + run.refused
  await sleep(1000)
  assert.equal(run.posts + run.refused, posts, 'no request for the run after the 409')
  assert.ok(lines.some(l => l.includes('lease_lost')))
  await eventually(() => Object.keys(home.readState().runs).length === 0, 'the state file to forget the lost run')
})

test('a revoked token stops polling, ends the agents and says so', async t => {
  const { backend, start, dir } = await setup(t)
  const { lines, ended } = start()
  const run = backend.queueRun({ prompt: '[wait]', folder: 'rev-1' })
  await started(backend, run.id)
  backend.revoke()
  assert.equal(await within(WIDE, ended, 'the runner to stop after its token was revoked'), 'revoked')
  const machine = [...backend.machines.values()][0]
  const polls = machine.polls
  await sleep(500)
  assert.equal(machine.polls, polls)
  await backend.until(() => !alive(calls(dir)[0].pid), WIDE, 'the agent to end')
  assert.ok(lines.some(l => /no longer linked to Legan/.test(l) && /device token/.test(l)))
})

test('events the server never answered survive a restart and go out once', async t => {
  const { backend, home, start, config } = await setup(t)
  const run = backend.queueRun({ prompt: 'x', folder: 's1' })
  run.status = 'running'
  run.leaseUntil = Date.now() + 60000
  run.machineId = config.machineId
  home.writeState({ runs: { [run.id]: { id: run.id, leaseToken: run.leaseToken, folder: 's1', agent: 'claude', state: 'settling', seq: 2, pending: [{ seq: 1, type: 'started', sessionId: 's' }, { seq: 2, type: 'done', text: 'ok', files: [] }] } }, folders: {} })
  start()
  await backend.settled(run.id)
  assert.deepEqual(backend.events(run.id).map(e => [e.seq, e.type]), [[1, 'started'], [2, 'done']])
  assert.ok(existsSync(join(home.home, 'runner-state.json')))
})

test('a burst of streamed lines goes out in a few posts, in order, with the state saved before each send', async t => {
  const { backend, home, start, config } = await setup(t)
  const api = createApi(config)
  const events = api.events
  let held = false
  api.events = async (runId, leaseToken, batch, options) => {
    const answer = await events(runId, leaseToken, batch, options)
    if (batch.length && !held) {
      held = true
      await eventually(() => runner.runs.get(runId).pending.length >= 61, 'every line to queue behind the first post', 20000)
    }
    return answer
  }
  const { runner } = start({ api, heartbeatMs: 60000 })
  const run = backend.queueRun({ prompt: '[burst]', folder: 'burst-1' })
  let behind = 0
  run.onEvent.push(e => { if (e.type !== 'done' && home.readState().runs[run.id]?.seq < e.seq) behind++ })
  await backend.settled(run.id)
  const all = backend.events(run.id)
  assert.equal(types(all).filter(type => type === 'text').length, 60)
  assert.deepEqual(seqs(all), range(all.length))
  assert.ok(run.posts <= 4, `${all.length} events took ${run.posts} posts`)
  assert.equal(behind, 0, 'the saved seq never trails what the server has')
})

test('the last events go out as soon as the run ends, without waiting for the batch window', async t => {
  const { backend, start } = await setup(t)
  start({ heartbeatMs: 60000 })
  const run = backend.queueRun({ prompt: 'write a note', folder: 'window-1' })
  await backend.settled(run.id)
  assert.deepEqual(types(backend.events(run.id)), ['started', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.ok(run.posts <= 3, `a short run took ${run.posts} posts: the confirm on claim, the streamed events when the agent ended, then done`)
})

test('a line the agent writes while no post is in flight goes out at once, without waiting for a timer', async t => {
  const { backend, start } = await setup(t)
  const real = globalThis.setTimeout
  globalThis.setTimeout = (work, ...rest) => real(/[\\/]runner\.mjs:/.test(new Error().stack.split('\n')[2]) ? () => {} : work, ...rest)
  t.after(() => { globalThis.setTimeout = real })
  start({ heartbeatMs: 60000 })
  const run = backend.queueRun({ prompt: '[slow-lines]', folder: 'at-once-1' })
  await backend.until(() => types(backend.events(run.id)).filter(type => type === 'text').length === 5, WIDE, 'five lines, while no timer the runner sets ever fires')
  backend.askStop(run.id)
  await backend.settled(run.id)
})

test('input files come down and result files go up a few at a time, and done lists the files in order', async t => {
  const { backend, home, start } = await setup(t)
  const release = { input: backend.holdTransfers('input'), artifact: backend.holdTransfers('artifact') }
  start()
  const inputs = range(8).map(i => ({ fileId: backend.addFile(`in-${i}.md`, `input ${i}\n`), path: `inputs/in-${i}.md` }))
  const run = backend.queueRun({ prompt: '[many]', folder: 'many-1', inputs })
  for (const kind of ['input', 'artifact']) {
    await backend.until(() => backend.transfers[kind].now === 4, WIDE, `four files on their way at once (${kind})`)
    await sleep(100)
    release[kind]()
  }
  await backend.settled(run.id)
  assert.equal(run.status, 'done')
  for (const i of range(8)) assert.equal(readFileSync(join(home.tasks, 'many-1', `inputs/in-${i}.md`), 'utf8'), `input ${i}\n`)
  assert.deepEqual([backend.transfers.input.peak, backend.transfers.artifact.peak], [4, 4])
  const byPath = new Map(run.uploads.map(u => [u.path, u.fileId]))
  const paths = range(8).map(i => `out-${i}.md`)
  assert.deepEqual([...byPath.keys()].sort(), paths)
  assert.deepEqual(backend.events(run.id).at(-1).files, paths.map(path => byPath.get(path)))
})

test('one missing input fails the run once the others have finished', async t => {
  const { backend, start, dir } = await setup(t, { backend: { transferMs: 50 } })
  const { lines } = start()
  const inputs = range(6).map(i => ({ fileId: i === 3 ? 'fil_missing' : backend.addFile(`in-${i}.md`, 'x'), path: `in-${i}.md` }))
  const run = backend.queueRun({ prompt: 'write a note', folder: 'missing-1', inputs })
  await backend.settled(run.id)
  assert.deepEqual(types(backend.events(run.id)), ['failed'])
  assert.match(backend.events(run.id)[0].error, /Couldn't get the input files/)
  assert.equal(backend.transfers.input.now, 0)
  assert.equal(calls(dir).length, 0)
  assert.ok(!lines.some(l => l.includes(' got ')), 'a failed download logs no partial set')
})

test('a follow-up keeps inputs whose bytes already sit at their path and downloads only the changed one', async t => {
  const { backend, home, start } = await setup(t)
  const { lines } = start()
  const brief = backend.addFile('brief.md', 'thuê văn phòng\n')
  const deck = backend.addFile('deck.md', '# Slides\n')
  const first = backend.queueRun({ prompt: 'write a note', folder: 'keep-1', inputs: [backend.input(brief, 'inputs/brief.md'), backend.input(deck, 'inputs/deck.md')] })
  await backend.settled(first.id)
  assert.equal(first.status, 'done')
  assert.equal(backend.downloads(), 2)
  const folder = join(home.tasks, 'keep-1')
  writeFileSync(join(folder, 'inputs/deck.md'), '# Slides, edited here\n')
  const again = backend.queueRun({ prompt: 'write a note', folder: 'keep-1', inputs: [backend.input(brief, 'inputs/brief.md'), backend.input(deck, 'inputs/deck.md')] })
  await backend.settled(again.id)
  assert.equal(again.status, 'done')
  assert.equal(backend.downloads(), 3, 'only the input that changed on disk came down again')
  assert.equal(readFileSync(join(folder, 'inputs/deck.md'), 'utf8'), '# Slides\n')
  assert.ok(lines.some(l => l.includes(`run ${again.id}: already has inputs/brief.md`)))
  assert.deepEqual(readdirSync(join(folder, 'inputs')).sort(), ['brief.md', 'deck.md'])
})

test('an input the server sent without a sha comes down every time', async t => {
  const { backend, start } = await setup(t)
  start()
  const brief = backend.addFile('brief.md', 'x\n')
  for (const n of [1, 2]) {
    const run = backend.queueRun({ prompt: 'write a note', folder: 'nosha-1', inputs: [{ fileId: brief, path: 'brief.md' }] })
    await backend.settled(run.id)
    assert.equal(run.status, 'done')
    assert.equal(backend.downloads(), n)
  }
})

test('an input whose bytes differ from the sha the server named fails the run and leaves nothing behind', async t => {
  const { backend, home, start, dir } = await setup(t)
  start()
  const brief = backend.addFile('brief.md', 'the real bytes\n')
  const run = backend.queueRun({ prompt: 'write a note', folder: 'bad-1', inputs: [{ ...backend.input(brief, 'inputs/brief.md'), sha256: 'a'.repeat(64) }] })
  await backend.settled(run.id)
  assert.deepEqual(types(backend.events(run.id)), ['failed'])
  assert.match(backend.events(run.id)[0].error, /Couldn't get the input files: brief\.md came down different from the file the server named/)
  assert.deepEqual(readdirSync(join(home.tasks, 'bad-1', 'inputs')), [])
  assert.equal(calls(dir).length, 0)
})

test('Claude Code starts without the person’s own setup, asked through its environment and not a flag', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: 'write a note', folder: 'safe-1' })
  await backend.settled(run.id)
  const [call] = calls(dir)
  assert.equal(call.safeMode, '1')
  assert.ok(!call.args.includes('--safe-mode'), 'Claude Code before 2.1.169 refuses the flag')
})

const DECK_TOOLS = { path: '/api/decks/tools', token: 'deck_only-this-run', allow: ['mcp__legan__airdesign_execute'] }
const IN_FOLDER = { blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true, denyInsteadOfPrompting: true }
const settingsOf = call => JSON.parse(call.args[call.args.indexOf('--settings') + 1])

test('a deck run reaches Legan’s deck tools and nothing of the person’s own setup, and its token stays off the command line, the log and the disk', async t => {
  const { backend, start, dir, home } = await setup(t)
  const { lines } = start()
  const run = backend.queueRun({ prompt: 'make slides', folder: 'deck-1', tools: DECK_TOOLS })
  await backend.settled(run.id)
  const [call] = calls(dir)
  const after = flag => call.args[call.args.indexOf(flag) + 1]
  assert.deepEqual([call.safeMode, call.noMemory], [null, '1'])
  assert.deepEqual(Object.keys(call.tools), ['legan'])
  const { url, headers } = call.tools.legan
  const secret = headers.Authorization.slice('Bearer '.length)
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/tools$/)
  assert.deepEqual(settingsOf(call), { disableAllHooks: true, outputStyle: 'default', permissions: IN_FOLDER })
  for (const flag of ['--strict-mcp-config', '--disable-slash-commands']) assert.ok(call.args.includes(flag), flag)
  assert.ok(after('--allowedTools').split(' ').includes('mcp__legan__airdesign_execute'))
  assert.ok(!after('--allowedTools').includes('*'))
  const keys = [DECK_TOOLS.token, secret]
  for (const key of keys) assert.ok(![call.args.join(' '), lines.join('\n')].some(text => text.includes(key)))
  const files = readdirSync(home.home, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
  assert.ok(files.length > 0)
  assert.deepEqual(files.filter(file => keys.some(key => readFileSync(file, 'utf8').includes(key))), [])
})

test('a run the server marks as closed starts closed, and one it doesn’t mark keeps its tools', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  const closed = backend.queueRun({ prompt: 'draft this', folder: 'closed-1', closed: true, tools: DECK_TOOLS })
  await backend.settled(closed.id)
  const open = backend.queueRun({ prompt: 'write a report', folder: 'open-1' })
  await backend.settled(open.id)
  const toolsOf = call => call.args[call.args.indexOf('--tools') + 1].split(',')
  const [first, second] = calls(dir).map(toolsOf)
  assert.deepEqual(first, ['Read', 'Glob', 'Grep', 'TodoWrite'])
  assert.ok(second.includes('WebFetch'))
  assert.deepEqual([...backend.machines.values()].map(machine => machine.closes), [true])
})

test('a run the server gives no web, and a chat turn, start without those tools', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  for (const [folder, spec] of [['outside-1', { mode: 'outside', web: false }], ['outside-2', { mode: 'outside', web: true }], ['chat-1', { mode: 'chat', web: false }]]) {
    await backend.settled(backend.queueRun({ prompt: 'write a note', folder, ...spec }).id)
  }
  const tools = calls(dir).map(call => call.args[call.args.indexOf('--tools') + 1])
  assert.deepEqual(tools, ['Read,Write,Edit,Glob,Grep,TodoWrite', 'Read,Write,Edit,Glob,Grep,WebSearch,WebFetch,TodoWrite', ''])
})

test('a chat turn leaves no folder behind, however it ends', async t => {
  const { backend, home, start } = await setup(t)
  start()
  const chat = { mode: 'chat', web: false }
  const gone = folder => eventually(() => !existsSync(join(home.tasks, folder)) && !home.readState().folders[folder], `tasks/${folder} to go`)
  const done = backend.queueRun({ prompt: '[burst] hello', folder: 'chat-done', ...chat })
  await backend.settled(done.id)
  assert.equal(done.status, 'done')
  await gone('chat-done')
  const failed = backend.queueRun({ prompt: '[fail] hello', folder: 'chat-failed', ...chat })
  await backend.settled(failed.id)
  assert.equal(failed.status, 'failed')
  await gone('chat-failed')
  const stopped = backend.queueRun({ prompt: '[wait] hello', folder: 'chat-stopped', ...chat })
  await backend.until(() => backend.events(stopped.id).some(e => e.type === 'started'), WIDE, 'the chat turn to start')
  assert.ok(existsSync(join(home.tasks, 'chat-stopped')))
  backend.askStop(stopped.id)
  await backend.settled(stopped.id)
  assert.equal(stopped.status, 'stopped')
  await gone('chat-stopped')
  const work = backend.queueRun({ prompt: 'write a note', folder: 'work-1', mode: 'work', web: true })
  await backend.settled(work.id)
  assert.ok(existsSync(join(home.tasks, 'work-1', 'note.md')))
})

test('a computer whose owner turned on safe mode starts as if no deck tools were given', async t => {
  const { backend, start, dir } = await setup(t)
  process.env.CLAUDE_CODE_SAFE_MODE = '1'
  t.after(() => { delete process.env.CLAUDE_CODE_SAFE_MODE })
  start()
  const run = backend.queueRun({ prompt: 'make slides', folder: 'deck-safe', tools: DECK_TOOLS })
  await backend.settled(run.id)
  const [call] = calls(dir)
  assert.deepEqual([run.status, call.safeMode, call.tools], ['done', '1', null])
  assert.ok(!call.args.includes('--mcp-config'))
})

test('tools this runner does not know start the work as if none were given', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  const strange = backend.queueRun({ prompt: 'make slides', folder: 'deck-3', tools: { ...DECK_TOOLS, allow: ['Bash'] } })
  await backend.settled(strange.id)
  const [call] = calls(dir)
  assert.deepEqual([strange.status, call.safeMode, call.tools], ['done', '1', null])
  assert.ok(!call.args.includes('--mcp-config'))
})

test('every Claude Code run starts held inside its folder, and one whose owner turned safe mode off gets no other switch', async t => {
  const { backend, start, dir } = await setup(t)
  const plain = async folder => {
    const run = backend.queueRun({ prompt: 'write a note', folder })
    await backend.settled(run.id)
    const call = calls(dir).at(-1)
    assert.deepEqual([run.status, call.noMemory, call.args.includes('--disable-slash-commands')], ['done', null, false])
    assert.deepEqual(settingsOf(call), { permissions: IN_FOLDER })
    assert.equal(call.args.filter(arg => arg === '--settings').length, 1)
    assert.equal(call.args[call.args.indexOf('--setting-sources') + 1], 'user')
    return call.safeMode
  }
  const { runner } = start()
  assert.equal(await plain('safe-2'), '1')
  await runner.close()
  withEnv(t, { CLAUDE_CODE_SAFE_MODE: '0' })
  start()
  assert.equal(await plain('own-1'), '0')
})

test('a Claude Code older than 2.1.319 starts no run and says what to update', async t => {
  const { backend, start, dir, commands } = await setup(t)
  start({ commands: { ...commands, claude: fakeOldClaude(dir, '2.1.318') } })
  for (const tools of [undefined, DECK_TOOLS]) {
    const run = backend.queueRun({ prompt: 'write a note', folder: `old-${tools ? 'deck' : 'plain'}`, tools })
    await backend.settled(run.id)
    assert.deepEqual(backend.events(run.id).map(event => [event.type, event.error]), [['failed', 'Claude Code 2.1.318 is too old to be kept inside the folder of its work. Update it to 2.1.319 or newer on this computer.']])
  }
  assert.deepEqual(calls(dir), [])
})

test('a folder the person added to their own Claude Code is denied to a run, and one Legan can’t deny stops the run before it starts', async t => {
  const { backend, start, dir, home } = await setup(t)
  const own = folders => {
    mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: folders } }))
  }
  const ran = async folder => {
    const run = backend.queueRun({ prompt: 'write a note', folder })
    await backend.settled(run.id)
    return backend.events(run.id).at(-1)
  }
  start()
  if (process.platform !== 'win32') {
    own(['/srv/shared'])
    assert.equal((await ran('held-1')).type, 'done')
    assert.deepEqual(settingsOf(calls(dir).at(-1)).permissions, { ...IN_FOLDER, deny: ['Read(//srv/shared/**)', 'Edit(//srv/shared/**)'] })
  }
  const started = calls(dir).length
  for (const [at, folder] of ['../notes', home.tasks].entries()) {
    own([folder])
    const last = await ran(`unheld-${at}`)
    assert.deepEqual([last.type, last.error], ['failed', `Your own Claude Code settings on this computer add the folder ${folder}, and Legan can't keep its work out of it. Remove it from ~/.claude/settings.json and start the work again.`])
  }
  assert.equal(calls(dir).length, started)
})

test('an input with the longest name a folder allows comes down', async t => {
  const { backend, home, start } = await setup(t)
  start()
  const name = `${'a'.repeat(252)}.md`
  const run = backend.queueRun({ prompt: 'write a note', folder: 'long-1', inputs: [backend.input(backend.addFile(name, 'long\n'), name)] })
  await backend.settled(run.id)
  assert.deepEqual([run.status, backend.events(run.id).at(-1).error], ['done', undefined])
  assert.equal(readFileSync(join(home.tasks, 'long-1', name), 'utf8'), 'long\n')
})

const sentAt = (backend, run) => backend.log.filter(l => l.route === 'artifact' && l.runId === run.id).map(l => l.at)
const letExit = (home, folder) => writeFileSync(join(home.tasks, folder, '.release'), '')
const exitedAt = (home, folder) => Number(readFileSync(join(home.tasks, folder, '.exited'), 'utf8'))

test('files go up as soon as Claude Code reports its result, and done still waits for it to exit', async t => {
  const { backend, home, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[linger]', folder: 'linger-1' })
  await backend.until(() => run.uploads.length === 1, WIDE, 'the file to go up while the agent is still open')
  letExit(home, 'linger-1')
  await backend.settled(run.id)
  assert.equal(run.status, 'done')
  assert.deepEqual(run.uploads.map(u => u.path), ['late-1.md'])
  assert.equal(run.uploads[0].hint, run.uploads[0].sha256)
  assert.deepEqual(backend.events(run.id).at(-1).files, [run.uploads[0].fileId])
  assert.ok(backend.log.find(l => l.route === 'event' && l.runId === run.id && l.type === 'done').at >= exitedAt(home, 'linger-1'), 'done waited for the exit')
})

test('a file whose text streams while it is written goes up only after the result, with live pieces on or off', async t => {
  const { backend, home, start } = await setup(t)
  start()
  for (const [folder, streams] of [['live-on', ['textDelta', 'writeDelta']], ['live-off', undefined]]) {
    const run = backend.queueRun({ prompt: '[streamed] [pause]', folder, ...(streams && { streams }) })
    await backend.settled(run.id)
    assert.equal(run.status, 'done')
    assert.equal(types(backend.events(run.id)).includes('writeDelta'), !!streams)
    assert.deepEqual(run.uploads.map(u => u.path), ['report.md'])
    assert.ok(sentAt(backend, run)[0] >= Number(readFileSync(join(home.tasks, folder, '.result'), 'utf8')), 'nothing went up before the result')
    assert.deepEqual(backend.events(run.id).at(-1).files, [run.uploads[0].fileId])
  }
})

test('Codex sends its files after it exits', async t => {
  const { backend, home, start } = await setup(t)
  start()
  const run = backend.queueRun({ agent: 'codex', prompt: '[linger]', folder: 'linger-codex' })
  await backend.settled(run.id)
  assert.equal(run.status, 'done')
  assert.deepEqual(run.uploads.map(u => u.path), ['late-1.md'])
  assert.ok(sentAt(backend, run)[0] >= exitedAt(home, 'linger-codex'))
})

test('a file changed after the result goes up again, and done lists only its final bytes', async t => {
  const { backend, home, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[linger-rewrite]', folder: 'rewrite-1' })
  await backend.until(() => run.uploads.length === 1, WIDE, 'the first upload')
  letExit(home, 'rewrite-1')
  await backend.settled(run.id)
  assert.equal(run.status, 'done')
  assert.deepEqual(run.uploads.map(u => u.path), ['late-1.md', 'late-1.md'])
  const { files } = backend.events(run.id).at(-1)
  assert.deepEqual(files, [run.uploads[1].fileId])
  assert.equal(backend.files.get(files[0]).bytes.toString(), '# Late, final\n')
})

test('a file the agent deleted, or left behind when it was stopped, never leaves the computer', async t => {
  const { backend, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[scratch]', folder: 'scratch-1' })
  await backend.settled(run.id)
  assert.equal(run.status, 'done')
  assert.deepEqual(run.uploads.map(u => u.path), ['answer.md'])
  const stopped = backend.queueRun({ prompt: '[write-and-wait]', folder: 'scratch-2' })
  await started(backend, stopped.id)
  await sleep(1500)
  backend.askStop(stopped.id)
  await backend.settled(stopped.id)
  assert.equal(stopped.status, 'stopped')
  assert.deepEqual(stopped.uploads, [])
})

test('after a stop or a lost lease while files go up, no more files are sent', async t => {
  const { backend, start } = await setup(t)
  const { runner } = start()
  const requests = () => backend.log.filter(l => l.route === 'POST /api/runner/runs/:/artifacts').length
  for (const end of ['stop', 'lease']) {
    const before = requests()
    const release = backend.holdTransfers('artifact')
    const run = backend.queueRun({ prompt: '[linger-many]', folder: `many-${end}` })
    await backend.until(() => backend.transfers.artifact.now === 4, WIDE, 'four files on their way')
    if (end === 'stop') backend.askStop(run.id)
    else {
      backend.loseLease(run.id)
      release()
    }
    await eventually(() => !runner.runs.has(run.id), 'the run to end')
    release()
    await sleep(600)
    assert.ok(run.uploads.length <= 4, `${run.uploads.length} files were taken`)
    const sent = requests() - before
    if (end === 'stop') assert.deepEqual([run.status, sent], ['stopped', 4])
    else assert.ok(sent <= 8, `${sent} requests: the refused ones tell the runner to give up`)
    await sleep(600)
    assert.equal(requests() - before, sent)
  }
})

test('a result file that cannot be read at the exit fails the run', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async t => {
  const { backend, home, start } = await setup(t)
  start()
  const run = backend.queueRun({ prompt: '[linger-lock]', folder: 'lock-1' })
  await backend.until(() => run.uploads.length === 1, WIDE, 'the first upload')
  letExit(home, 'lock-1')
  await backend.settled(run.id)
  assert.equal(run.status, 'failed')
  assert.match(backend.events(run.id).at(-1).error, /Couldn't send the result files: EACCES/)
})

test('closing the runner while files go up leaves the run for the next start to report, not as a failed upload', async t => {
  const { backend, home, start } = await setup(t)
  backend.holdTransfers('artifact')
  const { runner } = start()
  const run = backend.queueRun({ prompt: '[many]', folder: 'close-1' })
  await backend.until(() => backend.transfers.artifact.now > 0, WIDE, 'a file on its way')
  await eventually(() => home.readState().runs[run.id]?.state === 'uploading', 'the run to be uploading')
  await runner.close()
  await sleep(100)
  assert.equal(home.readState().runs[run.id].state, 'uploading')
})

test('a file cut off on its way is sent again, and done lists it', async t => {
  for (const [agent, cutUploads] of [['claude', 1], ['claude', 2], ['codex', 1]]) {
    const { backend, home, start } = await setup(t, { backend: { cutUploads } })
    start()
    const requests = () => backend.log.filter(l => l.route === 'POST /api/runner/runs/:/artifacts').length
    const run = backend.queueRun({ agent, prompt: '[linger]', folder: 'cut-1' })
    await eventually(() => requests() > 0, 'the first upload')
    letExit(home, 'cut-1')
    await backend.settled(run.id)
    assert.equal(run.status, 'done', backend.events(run.id).at(-1).error)
    assert.equal(requests(), cutUploads + 1)
    assert.deepEqual(run.uploads.map(u => u.path), ['late-1.md'])
    assert.deepEqual(backend.events(run.id).at(-1).files, [run.uploads[0].fileId])
  }
})
