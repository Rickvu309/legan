// Tasks: the run state machine, the conversation and what the runner sends to an engine.
import assert from 'node:assert/strict'
import test from 'node:test'
import { addRun, applyEvent, createTask, nextPrompt, nextTaskId, projectBrief, sessionFor, thread } from '../src/pages/tasks/model.js'
import { createRunner } from '../src/pages/tasks/runner.js'

const NOW = '2026-12-16T09:00:00.000Z'
const memo = () => createTask({ id: 'task-memo', title: 'Viết bản ghi nhớ', request: 'Lưu vào memo.md', now: NOW })
const fold = (task, runId, events) => events.reduce((t, e) => applyEvent(t, runId, e, NOW), task)

test('a run moves from waiting to running to done and keeps its steps and reply', () => {
  const task = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [
    { type: 'started', sessionId: 's-1' },
    { type: 'step', id: 't1', tool: 'Write', label: 'Wrote memo.md', detail: '12 lines' },
    { type: 'text', text: 'Đang soạn.' },
    { type: 'stepDone', id: 't1', ok: true },
    { type: 'done', text: 'Đã lưu memo.md.', costUsd: 0.02, durationMs: 9000 },
  ])
  const [run] = task.runs
  assert.equal(run.state, 'done')
  assert.equal(task.status, 'done')
  assert.equal(task.sessionId, 's-1')
  assert.deepEqual(run.steps.map(s => [s.label, s.state]), [['Wrote memo.md', 'done']])
  assert.deepEqual([run.costUsd, run.durationMs, run.endedAt], [0.02, 9000, NOW])
  assert.deepEqual(task.turns.map(t => [t.role, t.text]), [['legan', 'Đã lưu memo.md.']])
})

test('illegal transitions are ignored', () => {
  const queued = addRun(memo(), 'r1', { now: NOW })
  assert.equal(applyEvent(queued, 'r1', { type: 'done', text: 'x' }).runs[0].state, 'queued')
  assert.equal(applyEvent(queued, 'r1', { type: 'step', id: 'a', tool: 'Read', label: 'Read a' }).runs[0].steps.length, 0)
  const stopped = fold(queued, 'r1', [{ type: 'stopped' }])
  assert.equal(stopped.runs[0].state, 'stopped')
  for (const event of [{ type: 'started', sessionId: 's' }, { type: 'done', text: 'late' }, { type: 'failed', error: 'late' }, { type: 'text', text: 'late' }]) {
    assert.deepEqual(applyEvent(stopped, 'r1', event), stopped)
  }
  assert.deepEqual(applyEvent(stopped, 'unknown-run', { type: 'started' }), stopped)
})

test('a run that fails before it starts shows the error and cuts off open steps', () => {
  const failed = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'failed', error: 'No conversation found' }])
  assert.deepEqual([failed.runs[0].state, failed.runs[0].error, failed.status], ['failed', 'No conversation found', 'in_progress'])
  const cut = fold(addRun(memo(), 'r2', { now: NOW }), 'r2', [
    { type: 'started', sessionId: 's' }, { type: 'step', id: 'a', tool: 'Read', label: 'Read a' }, { type: 'stopped' },
  ])
  assert.deepEqual(cut.runs[0].steps.map(s => s.state), ['failed'])
})

test('a follow-up is the person\'s turn for a new run, and the thread pairs them', () => {
  let task = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 's-1' }, { type: 'done', text: 'Xong.' }])
  task = addRun(task, 'r2', { ask: 'Thêm khuyến nghị', now: NOW })
  assert.equal(task.status, 'in_progress')
  assert.deepEqual(thread(task).map(({ run, ask, reply }) => [run.id, ask?.text, reply?.text]), [['r1', undefined, 'Xong.'], ['r2', 'Thêm khuyến nghị', undefined]])
})

test('resume sends only the new message; without a session Legan gets the request again', () => {
  const started = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 's-1' }, { type: 'done', text: 'Xong.' }])
  assert.equal(nextPrompt(memo()), 'Viết bản ghi nhớ\n\nLưu vào memo.md')
  assert.equal(nextPrompt(started, 'Thêm khuyến nghị'), 'Thêm khuyến nghị')
  assert.equal(nextPrompt(memo(), 'Thêm khuyến nghị'), 'Viết bản ghi nhớ\n\nLưu vào memo.md\n\nThêm khuyến nghị')
  const asked = addRun(started, 'r2', { ask: 'Rút gọn', now: NOW })
  assert.equal(nextPrompt(asked), 'Rút gọn')
})

test('each agent resumes its own session, and running with another agent switches the task to it', () => {
  let task = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 'claude-1' }, { type: 'done', text: 'Xong.' }])
  assert.equal(sessionFor(task, 'codex'), null)
  assert.equal(nextPrompt(task, 'Rút gọn', 'codex'), 'Viết bản ghi nhớ\n\nLưu vào memo.md\n\nRút gọn')
  task = fold(addRun(task, 'r2', { ask: 'Rút gọn', agent: 'codex', now: NOW }), 'r2', [{ type: 'started', sessionId: 'codex-1' }])
  assert.deepEqual([task.agent, task.runs[1].agent, task.sessionId], ['codex', 'codex', 'codex-1'])
  assert.deepEqual([sessionFor(task, 'claude'), sessionFor(task, 'codex')], ['claude-1', 'codex-1'])
})

test('a step can be renamed when it ends, and a sandbox failure keeps its reason', () => {
  const task = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [
    { type: 'started', sessionId: 's' },
    { type: 'step', id: 'w', tool: 'web_search', label: 'Searched the web', detail: '' },
    { type: 'stepDone', id: 'w', ok: true, label: 'Searched the web for “giá thuê”', detail: '' },
    { type: 'failed', error: 'Codex couldn’t write files.', reason: 'sandbox' },
  ])
  assert.deepEqual(task.runs[0].steps.map(s => [s.label, s.state]), [['Searched the web for “giá thuê”', 'done']])
  assert.deepEqual([task.runs[0].state, task.runs[0].reason], ['failed', 'sandbox'])
})

function fakeTransport() {
  const calls = [], listeners = new Map()
  return {
    calls,
    emit: (runId, event) => listeners.get(runId)(event),
    async start(args) { calls.push(args); return 'run-' + calls.length },
    subscribe(runId, onEvent) { listeners.set(runId, onEvent); return () => {} },
    async stop() {},
  }
}

test('the runner resumes the session for a follow-up and refuses a second live run', async () => {
  const transport = fakeTransport()
  let tasks = [memo()]
  const runner = createRunner({ transport, read: () => tasks, write: fn => { tasks = fn(tasks) } })
  const first = await runner.start('task-memo')
  assert.equal(await runner.start('task-memo'), null)
  transport.emit(first, { type: 'started', sessionId: 'session-42' })
  transport.emit(first, { type: 'done', text: 'Xong.' })
  await runner.start('task-memo', { ask: 'Thêm khuyến nghị' })
  transport.emit('run-2', { type: 'started', sessionId: 'session-42' })
  transport.emit('run-2', { type: 'done', text: 'Đã thêm.' })
  await runner.start('task-memo', { agent: 'codex' })
  assert.deepEqual(transport.calls, [
    { taskId: 'task-memo', agent: 'claude', prompt: 'Viết bản ghi nhớ\n\nLưu vào memo.md', sessionId: null },
    { taskId: 'task-memo', agent: 'claude', prompt: 'Thêm khuyến nghị', sessionId: 'session-42' },
    { taskId: 'task-memo', agent: 'codex', prompt: 'Viết bản ghi nhớ\n\nLưu vào memo.md\n\nThêm khuyến nghị', sessionId: null },
  ])
  assert.deepEqual(tasks[0].runs.map(r => [r.state, r.agent]), [['done', 'claude'], ['done', 'claude'], ['queued', 'codex']])
  assert.equal(tasks[0].agent, 'codex')
})

test('the runner sends the model chosen for the run\'s agent, and none without a choice', async () => {
  const transport = fakeTransport()
  let tasks = [memo()]
  const runner = createRunner({ transport, read: () => tasks, write: fn => { tasks = fn(tasks) }, model: agent => ({ claude: 'haiku' })[agent] })
  const first = await runner.start('task-memo')
  assert.equal(transport.calls[0].model, 'haiku')
  assert.equal(tasks[0].runs[0].model, 'haiku')
  // The agent names the model it runs once it starts.
  transport.emit(first, { type: 'started', sessionId: 's-1', model: 'claude-haiku-5-5' })
  transport.emit(first, { type: 'done', text: 'Xong.' })
  assert.equal(tasks[0].runs[0].model, 'claude-haiku-5-5')
  const second = await runner.start('task-memo', { agent: 'codex' })
  assert.ok(!('model' in transport.calls[1]))
  transport.emit(second, { type: 'started', sessionId: 'c-1' })
  assert.equal(tasks[0].runs[1].model, undefined)
})

test('a run the engine refuses shows its error inline', async () => {
  let tasks = [memo()]
  const transport = { ...fakeTransport(), start: async () => { throw new Error('Legan is already working on this task.') } }
  const runner = createRunner({ transport, read: () => tasks, write: fn => { tasks = fn(tasks) } })
  await runner.start('task-memo')
  assert.deepEqual([tasks[0].runs[0].state, tasks[0].runs[0].error], ['failed', 'Legan is already working on this task.'])
})

test('new tasks count on from the highest T- number', () => {
  assert.equal(nextTaskId([]), 'T-1')
  assert.equal(nextTaskId([{ id: 'T-3' }, { id: 'T-23' }, { id: 'T-9' }]), 'T-24')
})

test('the runner works in the task folder, which outlives a reused id', async () => {
  const transport = fakeTransport()
  let tasks = [createTask({ id: 'T-24', folder: 'T-24-m4x1', title: 'Tóm tắt rủi ro', now: NOW })]
  const runner = createRunner({ transport, read: () => tasks, write: fn => { tasks = fn(tasks) } })
  await runner.start('T-24')
  assert.equal(transport.calls[0].taskId, 'T-24-m4x1')
})

test('a task in a project brings the project and the text of the documents Legan may use', async () => {
  const brief = projectBrief({ id: 'abc', name: 'Thẩm định ABC', client: 'Quỹ Sao Việt', description: 'Mua 65% cổ phần.', files: [
    { name: 'BCTC 2025.pdf', usedByLegan: true, excerpt: ['Doanh thu 1.284 tỷ.'] },
    { name: 'Nháp.docx', usedByLegan: false, excerpt: ['Không dùng'] },
  ] })
  assert.match(brief, /^Project: Thẩm định ABC \(client: Quỹ Sao Việt\)\nMua 65% cổ phần\./)
  assert.match(brief, /\n- BCTC 2025\.pdf\n  Doanh thu 1\.284 tỷ\.$/)
  assert.doesNotMatch(brief, /Nháp|Không dùng/)
  assert.equal(projectBrief(undefined), '')
  const transport = fakeTransport()
  let tasks = [memo()]
  const runner = createRunner({ transport, read: () => tasks, write: fn => { tasks = fn(tasks) }, brief: () => brief })
  const first = await runner.start('task-memo')
  transport.emit(first, { type: 'started', sessionId: 's-1' })
  transport.emit(first, { type: 'done', text: 'Xong.' })
  await runner.start('task-memo', { ask: 'Rút gọn' })
  assert.deepEqual(transport.calls.map(c => c.prompt), [`Viết bản ghi nhớ\n\nLưu vào memo.md\n\n${brief}`, 'Rút gọn'])
})
