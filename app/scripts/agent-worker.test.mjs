// The local worker boundary: recorded Claude Code and Codex streams become agent session activities, and the HTTP worker
// runs, streams, stops and serves files for one issue's folder.
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { addRun, applyEvent, createSession, responseOf, sessionState } from '../src/pages/assist/agentSession.js'
import { SANDBOX_ERROR, createCodexParser } from '../worker/codex-json.mjs'
import { claudeArgs, codexArgs, createWorker } from '../worker/legan-worker.mjs'
import { FIXTURE_CWD } from '../worker/record-fixture.mjs'
import { createStreamParser } from '../worker/stream-json.mjs'

const fixture = name => readFileSync(new URL(`../worker/fixtures/${name}.jsonl`, import.meta.url), 'utf8')
const NOW = '2026-12-16T09:00:00.000Z'
// The worker's default models, whatever this shell sets.
delete process.env.LEGAN_CLAUDE_MODEL
delete process.env.LEGAN_CODEX_MODEL

function replay(session, runId, name, agent = 'claude', model) {
  const parse = (agent === 'codex' ? createCodexParser : createStreamParser)({ cwd: FIXTURE_CWD })
  const events = fixture(name).trim().split('\n').flatMap(parse)
  return { events, task: events.reduce((s, e) => applyEvent(s, runId, e, NOW), addRun(session, runId, { agent, model, now: NOW })) }
}
const createTask = ({ title, agent = 'claude' }) => createSession({ id: 'ses-1', issue: 'MKT-1', title, agent, now: NOW })
const actions = (session, runId) => session.activities.filter(a => a.type === 'action' && (!runId || a.runId === runId)).map(a => a.action)
const reply = session => session.activities.findLast(a => a.type === 'response' || a.type === 'thought')?.body

test('a recorded run becomes a finished session with readable actions', () => {
  const { events, task } = replay(createTask({ id: 'task-fixture', title: 'Ghi chú', now: NOW }), 'r1', 'write-and-read', 'claude', 'haiku')
  const [run] = task.runs
  assert.equal(run.state, 'done')
  // The run asked for haiku; Claude Code names the model it ran.
  assert.deepEqual(events[0], { type: 'started', sessionId: 'f9382518-ce39-4b93-b00d-a84824b00004', model: 'claude-haiku-5-5' })
  assert.equal(run.model, 'claude-haiku-5-5')
  assert.equal(task.sessionId, 'f9382518-ce39-4b93-b00d-a84824b00004')
  assert.deepEqual(actions(task).map(s => [s.tool, s.label, s.detail, s.state]), [
    ['Write', 'Wrote note.md', '3 lines', 'done'],
    ['Read', 'Read note.md', '', 'done'],
  ])
  assert.ok(run.costUsd > 0 && run.durationMs > 0)
  assert.equal(sessionState(task), 'complete')
  const answer = responseOf(task, 'r1').body
  assert.match(answer, /note\.md/)
  assert.doesNotMatch(answer, /\/home\/user/)
})

test('a resumed run continues the same session and edits the file', () => {
  const first = replay(createTask({ id: 'task-fixture', title: 'Ghi chú', now: NOW }), 'r1', 'write-and-read').task
  const { task } = replay(first, 'r2', 'resume-and-edit')
  assert.deepEqual(task.runs.map(r => r.state), ['done', 'done'])
  assert.equal(task.sessionId, first.sessionId)
  assert.deepEqual(actions(task, 'r2').map(s => s.label), ['Edited note.md'])
})

test('Claude Code errors fail the run with their message, once', () => {
  const model = replay(createTask({ id: 'task-fixture', title: 'x', now: NOW }), 'r1', 'unknown-model')
  assert.deepEqual(model.events.map(e => e.type), ['started', 'failed'])
  assert.equal(model.task.runs[0].error, 'API Error: 400 unknown provider for model not-a-model')
  assert.deepEqual(model.task.activities.map(a => a.type), ['error'])
  const session = replay(createTask({ id: 'task-fixture', title: 'x', now: NOW }), 'r1', 'missing-session')
  assert.equal(session.task.runs[0].state, 'failed')
  assert.match(session.task.runs[0].error, /No conversation found/)
})

test('labels name files inside the task folder and never show other paths', () => {
  const parse = createStreamParser({ cwd: '/home/user/.legan/tasks/t1' })
  const step = (name, input) => parse(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name, input }] } }))[0]
  assert.equal(step('Read', { file_path: '/home/user/.legan/tasks/t1/docs/hop-dong.md' }).label, 'Read docs/hop-dong.md')
  assert.equal(step('Read', { file_path: '/etc/hosts' }).label, 'Read hosts')
  assert.equal(step('WebSearch', { query: 'giá thuê văn phòng Hà Nội 2026' }).label, 'Searched the web for “giá thuê văn phòng Hà Nội 2026”')
  assert.equal(step('WebFetch', { url: 'https://www.thuvienphapluat.vn/van-ban' }).label, 'Opened thuvienphapluat.vn')
  assert.deepEqual([step('Glob', { pattern: '*.md', path: '/home/user/.legan/tasks/t1' })].map(s => [s.label, s.detail]), [['Looked for files', '*.md']])
})

test('a plan from Claude Code\'s TodoWrite or Codex\'s todo list becomes the session plan, not an action', () => {
  const claude = createStreamParser({ cwd: '/home/user/.legan/tasks/t1' })
  const todos = [{ content: 'Đọc nghị định', status: 'completed' }, { content: 'Viết tóm tắt', status: 'in_progress' }, { content: 'Lưu tệp', status: 'pending' }]
  const events = claude(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'p', name: 'TodoWrite', input: { todos } }] } }))
  assert.deepEqual(events, [{ type: 'plan', items: [
    { text: 'Đọc nghị định', state: 'completed' }, { text: 'Viết tóm tắt', state: 'inProgress' }, { text: 'Lưu tệp', state: 'pending' },
  ] }])
  const codex = createCodexParser({ cwd: '/home/user/.legan/tasks/t1' })
  const list = { id: 'l', type: 'todo_list', items: [{ text: 'Đọc', completed: true }, { text: 'Viết', completed: false }] }
  assert.deepEqual(codex(JSON.stringify({ type: 'item.updated', item: list })), [{ type: 'plan', items: [{ text: 'Đọc', state: 'completed' }, { text: 'Viết', state: 'pending' }] }])
  const session = [{ type: 'started', sessionId: 's' }, ...events].reduce((s, e) => applyEvent(s, 'r1', e, NOW), addRun(createTask({ title: 'x' }), 'r1', { now: NOW }))
  assert.equal(session.plan.length, 3)
  assert.equal(session.activities.length, 0)
  assert.ok(claudeArgs({}).at(claudeArgs({}).indexOf('--tools') + 1).split(',').includes('TodoWrite'))
})

test('the worker resumes with the session id and never offers a shell', () => {
  const args = claudeArgs({ model: 'haiku', sessionId: 'session-42' })
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2), ['--resume', 'session-42'])
  assert.equal(args[args.indexOf('--model') + 1], 'haiku')
  assert.doesNotMatch(args[args.indexOf('--tools') + 1], /Bash/)
  assert.ok(!claudeArgs({}).includes('--resume'))
})

test('a recorded Codex answer becomes a finished run with its reply and token count', () => {
  const { task } = replay(createTask({ id: 'task-fixture', title: 'Gia hạn', agent: 'codex', now: NOW }), 'r1', 'codex-answer', 'codex', 'gpt-5-codex')
  const [run] = task.runs
  // Codex doesn't name its model, so the run keeps the one it asked for.
  assert.deepEqual([run.state, run.agent, run.model, sessionState(task)], ['done', 'codex', 'gpt-5-codex', 'complete'])
  assert.equal(task.sessionId, '01a27d0b-9e00-7483-9b3b-68167cd22470')
  assert.deepEqual(actions(task).map(s => [s.label, s.detail, s.state]), [
    ['Searched the web for “bộ luật dân sự 2015 Điều 473 thời hạn thuê Điều 481”', 'vbpl.vn', 'done'],
    ['Searched the web for “bộ luật dân sự 2015 Điều 473 thời hạn thuê Điều 481”', 'vbpl.vn', 'done'],
  ])
  assert.deepEqual(run.tokens, { input: 57398, output: 334 })
  assert.equal(run.costUsd, undefined)
  assert.match(responseOf(task, 'r1').body, /^- \*\*Chi phí thuê\*\*/)
  const resumed = replay(task, 'r2', 'codex-resume', 'codex').task
  assert.deepEqual([resumed.runs[1].state, resumed.runs[1].sessionId], ['done', task.sessionId])
})

test('Codex without a working sandbox fails the run with the reason, and keeps its reply', () => {
  const blocked = replay(createTask({ id: 'task-fixture', title: 'Ghi chú', agent: 'codex', now: NOW }), 'r1', 'codex-write-blocked', 'codex').task
  const [run] = blocked.runs
  assert.deepEqual([run.state, run.reason, run.error], ['failed', 'sandbox', SANDBOX_ERROR])
  assert.deepEqual(actions(blocked).map(s => [s.label, s.state]), Array(3).fill(['Created note.md', 'failed']))
  // The reply stays as Legan's last thought, before the error.
  assert.match(reply({ ...blocked, activities: blocked.activities.filter(a => a.type !== 'error') }), /Chưa thể lưu `note.md`/)
  assert.equal(sessionState(blocked), 'error')
  // A command the sandbox can't start leaves no item, only the reply naming bwrap.
  const command = replay(createTask({ id: 'task-fixture', title: 'wc', agent: 'codex', now: NOW }), 'r1', 'codex-command-blocked', 'codex').task
  assert.deepEqual([command.runs[0].state, command.runs[0].reason], ['failed', 'sandbox'])
  // A reply about a regulatory sandbox is not a sandbox failure.
  const parse = createCodexParser({ cwd: FIXTURE_CWD })
  parse(JSON.stringify({ type: 'item.completed', item: { id: 'a', type: 'agent_message', phase: 'final_answer', text: 'Cơ chế sandbox pháp lý cho fintech…' } }))
  assert.equal(parse(JSON.stringify({ type: 'turn.completed', usage: {} }))[0].type, 'done')
})

test('Codex errors fail the run with their message', () => {
  const { task } = replay(createTask({ id: 'task-fixture', title: 'x', agent: 'codex', now: NOW }), 'r1', 'codex-unknown-model', 'codex')
  assert.deepEqual([task.runs[0].state, task.runs[0].error], ['failed', "The 'no-such-model' model is not supported when using Codex with a ChatGPT account."])
  const parse = createCodexParser({ cwd: '/home/user/.legan/tasks/t1' })
  const command = { id: 'c', type: 'command_execution', command: "/bin/bash -lc 'wc -c a.txt'", status: 'completed', exit_code: 1 }
  assert.deepEqual(parse(JSON.stringify({ type: 'item.completed', item: command })).map(e => [e.type, e.label, e.detail, e.ok]), [
    ['step', 'Ran a command', 'wc -c a.txt', undefined], ['stepDone', 'Ran a command', 'wc -c a.txt', false],
  ])
})

test('Codex runs in its workspace sandbox and resumes the thread', () => {
  const first = codexArgs({})
  assert.deepEqual(first.slice(0, 1), ['exec'])
  assert.ok(!first.includes('-m'))
  const named = codexArgs({ model: 'gpt-5-codex-mini' })
  assert.equal(named[named.indexOf('-m') + 1], 'gpt-5-codex-mini')
  assert.equal(first[first.indexOf('--sandbox') + 1], 'workspace-write')
  assert.ok(first.includes('approval_policy="never"') && first.at(-1) === '-')
  const resume = codexArgs({ sessionId: '01a27d0b-9e00-7483-9b3b-68167cd22470', model: 'gpt-5' })
  assert.deepEqual(resume.slice(0, 2), ['exec', 'resume'])
  assert.deepEqual(resume.slice(-2), ['01a27d0b-9e00-7483-9b3b-68167cd22470', '-'])
  assert.ok(resume.includes('sandbox_mode="workspace-write"') && resume[resume.indexOf('-m') + 1] === 'gpt-5')
  for (const args of [first, resume]) assert.ok(!args.some(a => /danger|bypass/.test(a)))
})

// A stand-in for the claude binary: prints a recorded stream (with this folder as cwd), writes the file,
// and waits when asked to, so Stop has something to stop. Both stand-ins keep their arguments in .args.
function fakeClaude(dir) {
  const bin = join(dir, 'claude')
  writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
fs.writeFileSync('.args', JSON.stringify(process.argv.slice(2)))
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  if (prompt.includes('wait')) { console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'slow' })); setInterval(() => {}, 1000); return }
  fs.writeFileSync('note.md', '# Ghi chú\\n')
  const lines = ${JSON.stringify(fixture('write-and-read'))}.split(${JSON.stringify(FIXTURE_CWD)}).join(process.cwd())
  process.stdout.write(lines)
})
`)
  chmodSync(bin, 0o755)
  return bin
}

// A stand-in for codex: reports its version and replays the recorded answer.
function fakeCodex(dir) {
  const bin = join(dir, 'codex')
  writeFileSync(bin, `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('codex-cli 0.177.3'); process.exit(0) }
require('node:fs').writeFileSync('.args', JSON.stringify(process.argv.slice(2)))
process.stdin.resume().on('end', () => process.stdout.write(${JSON.stringify(fixture('codex-answer'))}))
`)
  chmodSync(bin, 0o755)
  return bin
}

// A worker with both stand-ins on a free port, gone when the test ends.
// cli(taskId, flag) is the value of that flag in the arguments the task's agent was started with.
async function serve(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-worker-test-'))
  const worker = createWorker({ root: join(dir, 'tasks'), commands: { claude: fakeClaude(dir), codex: fakeCodex(dir) }, defaultAgent: 'codex' })
  const server = createServer((req, res) => worker.handle(req, res))
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => { worker.close(); server.close(); rmSync(dir, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    base,
    post: (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    stream: async runId => {
      const text = await (await fetch(`${base}/runs/${runId}/events`)).text()
      return text.trim().split('\n\n').map(chunk => JSON.parse(chunk.split('\ndata: ')[1]))
    },
    cli: (taskId, flag) => {
      const args = JSON.parse(readFileSync(join(dir, 'tasks', taskId, '.args'), 'utf8'))
      return args.includes(flag) ? args[args.indexOf(flag) + 1] : null
    },
  }
}

test('the worker runs a task, streams its events, serves its files and stops a run', async t => {
  const { base, post, stream } = await serve(t)
  const { computer, ...probe } = await (await fetch(base + '/probe')).json()
  assert.deepEqual(probe, {
    available: true,
    agents: [
      { id: 'claude', name: 'Claude Code', model: 'sonnet', available: true, version: '2.1.347' },
      { id: 'codex', name: 'Codex', model: null, available: true, version: '0.177.3' },
    ],
    defaultAgent: 'codex',
    worker: 'dev',
  })
  assert.equal(computer.name, hostname())
  assert.equal((await post('/runs', { taskId: '../escape', prompt: 'x' })).status, 400)
  assert.equal((await post('/runs', { taskId: 'task-a', prompt: 'x', agent: 'toString' })).status, 400)
  assert.equal((await fetch(base + '/probe', { headers: { origin: 'https://evil.example' } })).status, 403)

  const { runId } = await (await post('/runs', { taskId: 'task-a', prompt: 'Viết ghi chú' })).json()
  const events = await stream(runId)
  assert.deepEqual(events.map(e => e.type), ['started', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])
  assert.equal(events[1].label, 'Wrote note.md')
  const files = await (await fetch(base + '/tasks/task-a/files')).json()
  assert.deepEqual(files.map(f => f.name), ['note.md'])
  assert.equal(await (await fetch(base + '/tasks/task-a/file?name=note.md')).text(), '# Ghi chú\n')
  assert.equal((await fetch(base + '/tasks/task-a/file?name=' + encodeURIComponent('../../claude'))).status, 404)

  const codex = (await (await post('/runs', { taskId: 'task-c', prompt: 'Gia hạn', agent: 'codex' })).json()).runId
  assert.deepEqual((await stream(codex)).map(e => e.type), ['started', 'text', 'step', 'stepDone', 'step', 'stepDone', 'text', 'done'])

  const slow = (await (await post('/runs', { taskId: 'task-b', prompt: 'wait', sessionId: 'session-42' })).json()).runId
  assert.equal((await post('/runs', { taskId: 'task-b', prompt: 'again' })).status, 409)
  const ended = stream(slow)
  await new Promise(ok => setTimeout(ok, 300))
  await post(`/runs/${slow}/stop`, {})
  assert.deepEqual((await ended).map(e => e.type), ['started', 'stopped'])
})

test('a run uses the model it names, refuses one its agent does not offer, and otherwise runs the default', async t => {
  const { post, stream, cli } = await serve(t)
  for (const [agent, model] of [['claude', 'gpt-5-codex'], ['codex', 'haiku'], ['claude', 'claude-opus-5-5'], ['claude', 7]]) {
    const refused = await post('/runs', { taskId: 'task-m', prompt: 'x', agent, model })
    assert.equal(refused.status, 400, `${agent} with ${model}`)
    assert.equal(typeof (await refused.json()).error, 'string')
  }
  // Claude Code gets the model and its started event names the one it runs.
  const haiku = await post('/runs', { taskId: 'task-h', prompt: 'Viết ghi chú', model: 'haiku' })
  assert.equal(haiku.status, 200)
  assert.equal((await stream((await haiku.json()).runId))[0].model, 'claude-haiku-5-5')
  assert.equal(cli('task-h', '--model'), 'haiku')
  // Codex gets the model, and started names it because Codex doesn't.
  const mini = (await (await post('/runs', { taskId: 'task-m', prompt: 'Gia hạn', agent: 'codex', model: 'gpt-5-codex-mini' })).json()).runId
  assert.equal((await stream(mini))[0].model, 'gpt-5-codex-mini')
  assert.equal(cli('task-m', '-m'), 'gpt-5-codex-mini')
  // Without a model, each runs the default the probe reports: sonnet for Claude Code, Codex's own for Codex.
  const sonnet = (await (await post('/runs', { taskId: 'task-s', prompt: 'Viết ghi chú' })).json()).runId
  await stream(sonnet)
  assert.equal(cli('task-s', '--model'), 'sonnet')
  const own = (await (await post('/runs', { taskId: 'task-o', prompt: 'Gia hạn', agent: 'codex' })).json()).runId
  assert.equal((await stream(own))[0].model, undefined)
  assert.equal(cli('task-o', '-m'), null)
})

// Codex's Linux sandbox is bubblewrap. When AppArmor stops it, the probe says so before any task runs.
test('the probe reports a Codex whose sandbox cannot start', { skip: process.platform !== 'linux' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-worker-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const codex = join(dir, 'codex')
  writeFileSync(codex, `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('codex-cli 0.177.3'); process.exit(0) }
if (process.argv.includes('sandbox')) { console.error('bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted'); process.exit(1) }
`)
  chmodSync(codex, 0o755)
  const worker = createWorker({ root: join(dir, 'tasks'), commands: { claude: null, codex } })
  const server = createServer((req, res) => worker.handle(req, res))
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => { worker.close(); server.close() })
  const probe = await (await fetch(`http://127.0.0.1:${server.address().port}/probe`)).json()
  assert.deepEqual(probe.agents[1], { id: 'codex', name: 'Codex', model: null, available: true, version: '0.177.3', problem: 'sandbox' })
  assert.equal(probe.defaultAgent, 'codex')
})
