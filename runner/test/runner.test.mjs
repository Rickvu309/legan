// The runner against the fake backend, with the fake claude and codex commands.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive } from '../home.mjs'
import { calls } from './fake-agents.mjs'
import { eventually, setup, sleep, types } from './harness.mjs'

const seqs = events => events.map(e => e.seq)
const range = n => Array.from({ length: n }, (_, i) => i + 1)
const started = (backend, runId) => backend.until(() => backend.events(runId).some(e => e.type === 'started'), 10000, 'started')

test('a claimed run downloads its inputs, sends ordered events, and uploads its files before done', async t => {
  const { backend, home, start, dir } = await setup(t)
  const { lines } = start()
  const brief = backend.addFile('brief.md', 'thuê văn phòng\n')
  const run = backend.queueRun({ prompt: '[summarize] the brief', folder: 'issue-7', inputs: [{ fileId: brief, path: 'brief.md' }] })
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.deepEqual(types(events), ['started', 'text', 'done'])
  assert.deepEqual(seqs(events), range(3))
  // The machine reported Claude Code and Codex as usable, and the run as its own while it ran.
  const machine = [...backend.machines.values()][0]
  assert.deepEqual(machine.agents.map(a => [a.id, a.version]), [['claude', '2.1.347'], ['codex', '0.177.3']])
  // The input landed in inputs/, the agent read it, and only the file it made went up. The input did not go back.
  const folder = join(home.tasks, 'issue-7')
  assert.equal(readFileSync(join(folder, 'inputs/brief.md'), 'utf8'), 'thuê văn phòng\n')
  assert.deepEqual(run.uploads.map(u => u.path), ['summary.md'])
  assert.equal(backend.files.get(run.uploads[0].fileId).bytes.toString(), 'Summary: THUÊ VĂN PHÒNG\n')
  assert.deepEqual(events.at(-1).files, [run.uploads[0].fileId])
  const uploadAt = backend.log.findIndex(l => l.route === 'artifact')
  const doneAt = backend.log.findIndex(l => l.route === 'event' && l.type === 'done')
  assert.ok(uploadAt >= 0 && uploadAt < doneAt, 'the file went up before done')
  // The agent got the wrapped request and the worker's arguments.
  const [call] = calls(dir)
  assert.equal(call.cwd, folder)
  assert.equal(call.args[call.args.indexOf('--model') + 1], 'sonnet')
  assert.match(readFileSync(join(folder, '.prompt'), 'utf8'), /LEGAN_QUESTION:[\s\S]*\[summarize\] the brief$/)
  // A second run in the same folder sends only what changed: the agent rewrote note.md with the same text.
  const first = backend.queueRun({ prompt: 'write a note', folder: 'issue-7' })
  await backend.settled(first.id)
  const again = backend.queueRun({ prompt: 'write a note', folder: 'issue-7' })
  await backend.settled(again.id)
  assert.deepEqual([first.uploads.map(u => u.path), again.uploads.map(u => u.path)], [['note.md'], []])
  assert.deepEqual(backend.events(again.id).at(-1).files, [])
  assert.ok(!lines.join('\n').includes('THUÊ'), 'logs never carry file contents')
  await eventually(() => Object.keys(home.readState().runs).length === 0, 'the state file to forget the settled runs')
})

test('a Codex run uses the workspace-write sandbox and names the model it was given', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  const run = backend.queueRun({ agent: 'codex', model: 'gpt-5-codex-mini', prompt: 'Gia hạn', folder: 'issue-c' })
  await backend.settled(run.id)
  const events = backend.events(run.id)
  assert.deepEqual(types(events), ['started', 'text', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.equal(events[0].model, 'gpt-5-codex-mini')
  assert.deepEqual(events.at(-1).tokens, { input: 57398, output: 334 })
  const [call] = calls(dir, 'codex')
  assert.equal(call.args[call.args.indexOf('--sandbox') + 1], 'workspace-write')
  assert.equal(call.args[call.args.indexOf('-m') + 1], 'gpt-5-codex-mini')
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
  for (const run of [escape, model, input]) {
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
  // The agent ignores SIGTERM, so only the SIGKILL after the grace period ends it.
  assert.ok(Date.now() - asked >= 600, 'stopped waited for SIGKILL')
  assert.equal(aliveAtStopped, false)
  const events = backend.events(run.id)
  assert.deepEqual(types(events).at(-1), 'stopped')
  assert.deepEqual(seqs(events), range(events.length))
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

test('a question ends the run, and the answer resumes the same agent session', async t => {
  const { backend, start, dir } = await setup(t)
  start()
  const asking = backend.queueRun({ prompt: '[ask] first', folder: 'q1' })
  await backend.settled(asking.id)
  const events = backend.events(asking.id)
  assert.deepEqual(types(events), ['started', 'text', 'question'])
  assert.equal(events.at(-1).text, 'Which year should the summary cover?')
  assert.equal(asking.status, 'waiting_input')
  assert.deepEqual(asking.uploads, [])
  // The answer is a new run that resumes the session the question's run started.
  const answer = backend.queueRun({ prompt: '2026, thanks', folder: 'q1', resumeSessionId: events[0].sessionId })
  await backend.settled(answer.id)
  assert.equal(answer.status, 'done')
  const resumed = calls(dir)[1].args
  assert.equal(resumed[resumed.indexOf('--resume') + 1], events[0].sessionId)
  // draft.md, written before the question, goes up with the answer's result.
  assert.deepEqual(answer.uploads.map(u => u.path).sort(), ['draft.md', 'note.md'])
})

test('events cut off by a dropped connection are sent again with the same seqs, never lost or doubled', async t => {
  const { backend, start } = await setup(t)
  start()
  // The first post is saved and then cut off, the next one is cut off before it is saved.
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
  await backend.until(() => run.refused > 0, 5000, 'the 409')
  await backend.until(() => !alive(pid), 5000, 'the agent to end')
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
  assert.equal(await ended, 'revoked')
  const machine = [...backend.machines.values()][0]
  const polls = machine.polls
  await sleep(500)
  assert.equal(machine.polls, polls)
  await backend.until(() => !alive(calls(dir)[0].pid), 5000, 'the agent to end')
  assert.ok(lines.some(l => /no longer linked to Legan/.test(l) && /device token/.test(l)))
  assert.ok(lines.some(l => /pair <code> --server/.test(l)))
})

test('events the server never answered survive a restart and go out once', async t => {
  const { backend, home, start, config } = await setup(t)
  // A runner that died with a done queued but unsent leaves the run in settling.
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
