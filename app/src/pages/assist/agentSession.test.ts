import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { DOING, STATE_LABEL, addActivity, addRun, applyEvent, createSession, firstLine, isUnread, projectBrief, responseOf, sessionState, sourcesBrief, statusLine, thread } from '../../lib/agent/agentSession.ts'
import type { AgentId, AgentSession, Project, RunState, SessionActivity } from '../../../../shared/index.ts'
import type { transport as liveTransport } from '../../lib/agent/agentTransport.ts'
import type { AppState } from '../../lib/store.ts'
import { createRunner, nextPrompt, sessionFor } from './agentRunner.ts'
import { MARK, workList } from './workList.ts'
import { clearStart, forgetKept, keptStart, pendingOf, pendingStarts, setElsewhere, startKey, stopStart, stoppedStart } from './pendingWork.ts'

type StartArgs = Parameters<typeof liveTransport.start>[0]
type OnEvent = Parameters<typeof liveTransport.subscribe>[1]

const NOW = '2026-12-16T09:00:00.000Z'
const REQUEST = 'ADV-24: Viết bản ghi nhớ\n\nLưu vào memo.md'
const memo = () => createSession({ id: 'ses-1', issue: 'ADV-24', title: 'Viết bản ghi nhớ', now: NOW })
type AgentEvent = Parameters<typeof applyEvent>[2]
type Deps = Parameters<typeof createRunner>[0]
type Starts = Pick<AppState, 'pendingWork' | 'stoppedWork'> & Partial<Pick<AppState, 'composerDrafts'>>

const fold = <S extends Parameters<typeof applyEvent>[0]>(session: S, runId: string, events: AgentEvent[]): S => events.reduce((s, e) => applyEvent(s, runId, e, NOW), session)
const types = (session: Pick<AgentSession, 'activities'>) => session.activities.map(a => a.type)

test('a run moves from waiting to running to done, as actions, thoughts and a response', () => {
  let session = addRun(memo(), 'r1', { now: NOW })
  assert.equal(sessionState(session), 'pending')
  session = fold(session, 'r1', [
    { type: 'started', sessionId: 's-1' },
    { type: 'text', text: 'Tôi sẽ soạn memo.md.' },
    { type: 'step', id: 't1', tool: 'Write', label: 'Wrote memo.md', detail: '12 lines' },
  ])
  assert.equal(sessionState(session), 'active')
  session = fold(session, 'r1', [
    { type: 'stepDone', id: 't1', ok: true },
    { type: 'text', text: 'Đã lưu memo.md.' },
    { type: 'done', text: 'Đã lưu memo.md.', costUsd: 0.02, durationMs: 9000 },
  ])
  const [run] = session.runs
  assert.equal(run!.state, 'done')
  assert.equal(sessionState(session), 'complete')
  assert.equal(session.sessionId, 's-1')
  assert.deepEqual(types(session), ['thought', 'action', 'response'])
  assert.deepEqual(session.activities[1]!.action, { tool: 'Write', label: 'Wrote memo.md', detail: '12 lines', state: 'done' })
  assert.deepEqual([run!.costUsd, run!.durationMs, run!.endedAt], [0.02, 9000, NOW])
  assert.equal(responseOf(session, 'r1')!.body, 'Đã lưu memo.md.')
})

test('what is said about a result does not change how its run ended', () => {
  const why: SessionActivity = { id: 'r1-document', runId: 'r1', at: NOW, type: 'response', about: 'result', body: 'Not applied.' }
  for (const [event, state] of [[{ type: 'done', text: 'Xong.' }, 'complete'], [{ type: 'stopped' }, 'stopped'], [{ type: 'failed', error: 'No disk space.' }, 'error']] as [AgentEvent, string][]) {
    const session = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 's-1' }, event])
    assert.deepEqual([sessionState(session), sessionState(addActivity(session, why))], [state, state])
  }
})

test('a run its computer has not confirmed still reads as starting, in the thread state and the Work row, until it is confirmed', () => {
  const claimed = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 's-1' }])
  const unconfirmed = { ...claimed, runs: claimed.runs.map(r => ({ ...r, unconfirmed: true as const })) }
  assert.deepEqual([sessionState(unconfirmed), statusLine(unconfirmed)], ['pending', 'Starting…'])
  assert.deepEqual([sessionState(claimed), statusLine(claimed)], ['active', 'Working…'])
  const stopping = { ...unconfirmed, runs: unconfirmed.runs.map(r => ({ ...r, state: 'stopping' as const })) }
  assert.equal(sessionState(stopping), 'stopping')
})

test('a reply grows as it is typed and the file being written shows its text and line count until the step ends', () => {
  let session = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [
    { type: 'started', sessionId: 's-1' },
    { type: 'textDelta', id: 'text-1', text: 'Tôi sẽ ' },
    { type: 'textDelta', id: 'text-1', text: 'soạn' },
    { type: 'step', id: 'w1', tool: 'Write', label: 'Writing memo.md', detail: '' },
    { type: 'writeDelta', id: 'w1', text: '# Memo\n\nMột' },
  ])
  assert.deepEqual(session.activities.map(a => [a.id, a.type, a.body, a.action?.detail]), [['r1:text-1', 'thought', 'Tôi sẽ soạn', undefined], ['r1:w1', 'action', '# Memo\n\nMột', '3 lines']])
  session = fold(session, 'r1', [
    { type: 'text', id: 'text-1', text: 'Tôi sẽ soạn memo.md.' },
    { type: 'writeDelta', id: 'w1', text: '\nHai\n' },
    { type: 'stepDone', id: 'w1', ok: true, label: 'Wrote memo.md', detail: '4 lines' },
    { type: 'writeDelta', id: 'w1', text: 'late' },
    { type: 'textDelta', id: 'text-2', text: 'Xong.' },
    { type: 'text', id: 'text-2', text: 'Xong.' },
    { type: 'done', text: 'Xong.' },
  ])
  assert.deepEqual(session.activities.map(a => [a.id, a.type, a.body, a.action?.label]), [['r1:text-1', 'thought', 'Tôi sẽ soạn memo.md.', undefined], ['r1:w1', 'action', undefined, 'Wrote memo.md'], ['r1:text-2', 'response', 'Xong.', undefined]])
})

test('live line counts ignore trailing whitespace until more text arrives, even after restoring a snapshot', () => {
  const start = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [
    { type: 'started', sessionId: 's-1' },
    { type: 'step', id: 'w1', tool: 'Write', label: 'Writing memo.md' },
  ])
  const write = (session: AgentSession, text: string) => applyEvent(session, 'r1', { type: 'writeDelta', id: 'w1', text }, NOW)
  let session = start
  let body = ''
  for (const piece of ['', ' ', '\r', '\n', 'Một', '\n\n', '  ', '\u00a0', 'Hai\r\n', 'Ba\n\nBốn', '\n']) {
    const restored = structuredClone(session)
    session = write(session, piece)
    assert.deepEqual(session, write(restored, piece))
    body += piece
    const count = body.trimEnd() ? body.trimEnd().split('\n').length : 0
    assert.equal(session.activities[0]!.body, body)
    assert.equal(session.activities[0]!.action?.detail, count === 1 ? '1 line' : `${count} lines`)
  }
  const one = write(start, 'one')
  assert.equal(write(one, '\n\ntwo').activities[0]!.action?.detail, '3 lines')
  assert.equal(write(one, ' again').activities[0]!.action?.detail, '1 line')
  assert.equal(one.activities[0]!.body, 'one')
})

test('a write cut off by a stop drops its streamed text with the open step', () => {
  const session = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [
    { type: 'started', sessionId: 's-1' },
    { type: 'step', id: 'w1', tool: 'Write', label: 'Writing memo.md', detail: '' },
    { type: 'writeDelta', id: 'w1', text: '# Me' },
    { type: 'stopped' },
  ])
  assert.deepEqual(session.activities[0]!.action?.state, 'failed')
  assert.equal(session.activities[0]!.body, undefined)
})

test('the plan follows the latest plan event', () => {
  const session = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [
    { type: 'started', sessionId: 's' },
    { type: 'plan', items: [{ text: 'Đọc', state: 'completed' }, { text: 'Viết', state: 'inProgress' }] },
    { type: 'plan', items: [{ text: 'Đọc', state: 'completed' }, { text: 'Viết', state: 'completed' }] },
  ])
  assert.deepEqual(session.plan!.map(p => p.state), ['completed', 'completed'])
  assert.equal(types(session).length, 0)
})

test('illegal transitions are ignored', () => {
  const queued = addRun(memo(), 'r1', { now: NOW })
  assert.equal(applyEvent(queued, 'r1', { type: 'done', text: 'x' }).runs[0]!.state, 'queued')
  assert.equal(applyEvent(queued, 'r1', { type: 'step', id: 'a', tool: 'Read', label: 'Read a' }).activities.length, 0)
  const stopped = fold(queued, 'r1', [{ type: 'stopped' }])
  assert.equal(stopped.runs[0]!.state, 'stopped')
  for (const event of [{ type: 'started', sessionId: 's' }, { type: 'done', text: 'late' }, { type: 'failed', error: 'late' }, { type: 'text', text: 'late' }] as AgentEvent[]) {
    assert.deepEqual(applyEvent(stopped, 'r1', event), stopped)
  }
  assert.deepEqual(applyEvent(stopped, 'unknown-run', { type: 'started' }), stopped)
})

test('a failure is an error activity, a stop is a response, and both cut off open actions', () => {
  const failed = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'failed', error: 'No conversation found' }])
  assert.deepEqual([failed.runs[0]!.state, sessionState(failed)], ['failed', 'error'])
  assert.deepEqual(failed.activities.map(a => [a.type, a.body]), [['error', 'No conversation found']])
  assert.equal(responseOf(failed, 'r1'), undefined)
  const cut = fold(addRun(memo(), 'r2', { now: NOW }), 'r2', [
    { type: 'started', sessionId: 's' }, { type: 'step', id: 'a', tool: 'Read', label: 'Read a' }, { type: 'stopped' },
  ])
  assert.deepEqual(cut.activities.map(a => a.action?.state ?? a.signal), ['failed', 'stop'])
  assert.equal(sessionState(cut), 'stopped')
  assert.equal(responseOf(cut, 'r2'), undefined)
})

test('the state follows the last activity: a question awaits input, and work with no live run is stale', () => {
  const asked = addActivity(memo(), { id: 'q', at: NOW, type: 'elicitation', body: 'Connect this computer' })
  assert.equal(sessionState(asked), 'awaitingInput')
  assert.equal(sessionState(addActivity(asked, { id: 'p', at: NOW, type: 'prompt', body: 'Đã kết nối' })), 'pending')
  const working = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 's' }, { type: 'text', text: 'Đang đọc.' }])
  assert.equal(sessionState({ ...working, runs: working.runs.map(r => ({ ...r, state: 'done' })) }), 'stale')
})

test('a follow-up is the person\'s prompt for a new run, and the thread keeps activities in order', () => {
  let session = addActivity(memo(), { id: 'q', at: NOW, type: 'elicitation', body: 'Connect this computer' })
  session = fold(addRun(session, 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 's-1' }, { type: 'done', text: 'Xong.' }])
  session = addRun(session, 'r2', { ask: 'Thêm khuyến nghị', now: NOW })
  assert.equal(sessionState(session), 'pending')
  assert.deepEqual(thread(session).map(({ run, activities }) => [run?.id ?? null, activities.map(a => a.type)]), [
    [null, ['elicitation']], ['r1', ['response']], ['r2', ['prompt']],
  ])
  const quiet = addRun(memo(), 'r1', { now: NOW })
  assert.deepEqual(thread(quiet).map(s => [s.run!.id, s.activities.length]), [['r1', 0]])
})

test('the thread groups only adjacent activities and keeps unmatched ones together', () => {
  const run = addRun(memo(), 'r1', { now: NOW }).runs[0]!
  const ask: SessionActivity = { id: 'ask', runId: 'r1', at: NOW, type: 'prompt' }
  const step: SessionActivity = { id: 'step', runId: 'r1', at: NOW, type: 'thought' }
  const loose: SessionActivity = { id: 'loose', at: NOW, type: 'elicitation' }
  const unknown = { ...loose, id: 'unknown', runId: 'missing' }
  const reply: SessionActivity = { id: 'reply', runId: 'r1', at: NOW, type: 'response' }
  assert.deepEqual(thread({ runs: [run], activities: [ask, step, loose, unknown, reply] }), [
    { run, activities: [ask, step] },
    { run: null, activities: [loose, unknown] },
    { run, activities: [reply] },
  ])
})

test('the thread uses the first run with a matching id and appends each quiet run once in order', () => {
  const session = addRun(memo(), 'r1', { ask: 'Start', now: NOW })
  const first = session.runs[0]!
  const quiet = { ...first, id: 'r2' }
  const duplicate = { ...first }
  const segments = thread({ runs: [quiet, first, duplicate, quiet, first], activities: session.activities })
  assert.deepEqual(segments.map(s => s.activities), [session.activities, [], []])
  assert.equal(segments[0]!.run, first)
  assert.equal(segments[1]!.run, quiet)
  assert.equal(segments[2]!.run, duplicate)
})

test('resume sends only the new message; without a session Legan gets the request again', () => {
  const started = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 's-1' }, { type: 'done', text: 'Xong.' }])
  assert.equal(nextPrompt(memo(), undefined, 'claude', REQUEST), REQUEST)
  assert.equal(nextPrompt(started, 'Thêm khuyến nghị', 'claude', REQUEST), 'Thêm khuyến nghị')
  assert.equal(nextPrompt(memo(), 'Thêm khuyến nghị', 'claude', REQUEST), REQUEST + '\n\nThêm khuyến nghị')
  const asked = addRun(started, 'r2', { ask: 'Rút gọn', now: NOW })
  assert.equal(nextPrompt(asked, undefined, 'claude', REQUEST), 'Rút gọn')
})

test('each agent resumes its own session, and running with another agent switches the session to it', () => {
  let session = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [{ type: 'started', sessionId: 'claude-1' }, { type: 'done', text: 'Xong.' }])
  assert.equal(sessionFor(session, 'codex'), null)
  assert.equal(nextPrompt(session, 'Rút gọn', 'codex', REQUEST), REQUEST + '\n\nRút gọn')
  session = fold(addRun(session, 'r2', { ask: 'Rút gọn', agent: 'codex', now: NOW }), 'r2', [{ type: 'started', sessionId: 'codex-1' }])
  assert.deepEqual([session.agent, session.runs[1]!.agent, session.sessionId], ['codex', 'codex', 'codex-1'])
  assert.deepEqual([sessionFor(session, 'claude'), sessionFor(session, 'codex')], ['claude-1', 'codex-1'])
})

test('an action can be renamed when it ends, and a sandbox failure keeps its reason', () => {
  const session = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [
    { type: 'started', sessionId: 's' },
    { type: 'step', id: 'w', tool: 'web_search', label: 'Searched the web', detail: '' },
    { type: 'stepDone', id: 'w', ok: true, label: 'Searched the web for “giá thuê”', detail: '' },
    { type: 'failed', error: 'Codex couldn’t write files.', reason: 'sandbox' },
  ])
  assert.deepEqual(session.activities.map(a => a.action?.label ?? a.reason), ['Searched the web for “giá thuê”', 'sandbox'])
  assert.deepEqual([session.runs[0]!.state, session.runs[0]!.reason], ['failed', 'sandbox'])
})

function fakeTransport() {
  const calls: StartArgs[] = [], listeners = new Map<string | null, OnEvent>(), stopped: string[] = []
  return {
    calls, stopped,
    emit: (runId: string | null, event: AgentEvent) => listeners.get(runId)!(event),
    async start(args: StartArgs) { calls.push(args); return 'run-' + calls.length },
    subscribe(runId: string, onEvent: OnEvent) { listeners.set(runId, onEvent); return () => {} },
    async stop(runId: string) { stopped.push(runId) },
  }
}
const store = (sessions: AgentSession[], options: Pick<Deps, 'transport'> & Partial<Deps>) => {
  const settled: string[] = []
  const box = { sessions, settled }
  return Object.assign(box, { runner: createRunner({ read: () => box.sessions, write: fn => { box.sessions = fn(box.sessions) }, settled: (id, runId) => box.settled.push(runId), ...options }) })
}

test('the runner resumes the session for a follow-up, refuses a second live run and reports each end once', async () => {
  const transport = fakeTransport()
  const box = store([memo()], { transport, request: () => REQUEST })
  const first = await box.runner.start('ses-1')
  assert.equal(await box.runner.start('ses-1'), null)
  transport.emit(first, { type: 'started', sessionId: 'session-42' })
  transport.emit(first, { type: 'done', text: 'Xong.' })
  transport.emit(first, { type: 'failed', error: 'late' })
  assert.deepEqual(box.settled, [first])
  await box.runner.start('ses-1', { ask: 'Thêm khuyến nghị' })
  transport.emit('run-2', { type: 'started', sessionId: 'session-42' })
  await box.runner.stop('ses-1')
  assert.deepEqual(transport.stopped, ['run-2'])
  transport.emit('run-2', { type: 'stopped' })
  await box.runner.start('ses-1', { agent: 'codex' })
  assert.deepEqual(transport.calls, [
    { taskId: 'ADV-24', agent: 'claude', prompt: REQUEST, sessionId: null },
    { taskId: 'ADV-24', agent: 'claude', prompt: 'Thêm khuyến nghị', sessionId: 'session-42' },
    { taskId: 'ADV-24', agent: 'codex', prompt: REQUEST + '\n\nThêm khuyến nghị', sessionId: null },
  ])
  assert.deepEqual(box.sessions[0]!.runs.map(r => [r.state, r.agent]), [['done', 'claude'], ['stopped', 'claude'], ['queued', 'codex']])
  assert.deepEqual(box.settled, [first, 'run-2'])
})

test('the runner sends the model chosen for the run\'s agent, and none without a choice', async () => {
  const transport = fakeTransport()
  const box = store([memo()], { transport, model: agent => ({ claude: 'haiku' } as Partial<Record<AgentId, string>>)[agent] })
  const first = await box.runner.start('ses-1')
  assert.equal(transport.calls[0]!.model, 'haiku')
  assert.equal(box.sessions[0]!.runs[0]!.model, 'haiku')
  transport.emit(first, { type: 'started', sessionId: 's-1', model: 'claude-haiku-5-5' })
  transport.emit(first, { type: 'done', text: 'Xong.' })
  assert.equal(box.sessions[0]!.runs[0]!.model, 'claude-haiku-5-5')
  const second = await box.runner.start('ses-1', { agent: 'codex' })
  assert.ok(!('model' in transport.calls[1]!))
  transport.emit(second, { type: 'stopped' })
  await box.runner.start('ses-1', { agent: 'claude', model: undefined })
  assert.ok(!('model' in transport.calls[2]!))
  transport.emit('run-3', { type: 'stopped' })
  await box.runner.start('ses-1', { agent: 'claude', model: 'sonnet' })
  assert.equal(transport.calls[3]!.model, 'sonnet')
  assert.equal(box.sessions[0]!.runs[1]!.model, undefined)
})

test('a run the engine refuses shows its error in the session', async () => {
  const transport = { ...fakeTransport(), start: async () => { throw new Error('Legan is already working on this task.') } }
  const box = store([memo()], { transport })
  await box.runner.start('ses-1')
  assert.deepEqual([box.sessions[0]!.runs[0]!.state, box.sessions[0]!.activities[0]!.body, sessionState(box.sessions[0]!)], ['failed', 'Legan is already working on this task.', 'error'])
  assert.equal(box.settled.length, 1)
})

test('the run folder is the issue id; a session without an issue uses its own folder', async () => {
  const transport = fakeTransport()
  const box = store([createSession({ id: 'ses-9', title: 'Tóm tắt rủi ro', folder: 'work-m4x1', now: NOW }), createSession({ id: 'ses-2', now: NOW })], { transport })
  await box.runner.start('ses-9', { ask: 'Tóm tắt rủi ro' })
  await box.runner.start('ses-2', { ask: 'x' })
  assert.deepEqual(transport.calls.map(c => c.taskId), ['work-m4x1', 'ses-2'])
})

test('an issue in a project brings the project and the text of the documents Legan may use', async () => {
  const project = { id: 'abc', name: 'Thẩm định ABC', client: 'Quỹ Sếu Đồng', description: 'Mua 65% cổ phần.', files: [
    { name: 'BCTC 2025.pdf', usedByLegan: true, excerpt: ['Doanh thu 1.284 tỷ.'] },
    { name: 'Nháp.docx', usedByLegan: false, excerpt: ['Không dùng'] },
  ] as Project['files'] }
  const brief = projectBrief(project)
  assert.match(brief, /^Project: Thẩm định ABC \(client: Quỹ Sếu Đồng\)\nMua 65% cổ phần\./)
  assert.match(brief, /\n- BCTC 2025\.pdf\n  Doanh thu 1\.284 tỷ\.$/)
  assert.doesNotMatch(brief, /Nháp|Không dùng/)
  assert.equal(projectBrief(undefined), '')
  const transport = fakeTransport()
  const box = store([memo()], { transport, request: () => REQUEST + '\n\n' + brief })
  const first = await box.runner.start('ses-1')
  transport.emit(first, { type: 'started', sessionId: 's-1' })
  transport.emit(first, { type: 'done', text: 'Xong.' })
  await box.runner.start('ses-1', { ask: 'Rút gọn' })
  assert.deepEqual(transport.calls.map(c => c.prompt), [`${REQUEST}\n\n${brief}`, 'Rút gọn'])
})

test('sources picked in the composer go with the request, and the message keeps its files and connection', async () => {
  const brief = sourcesBrief({
    documents: [{ title: 'House style guide', lines: ['# Voice', 'Plain, warm and direct.'] }],
    issues: [{ id: 'FIN-32', title: 'Follow up on invoice 1042', description: 'Lotus Hotels\nDue Jan 20' }],
  })
  assert.equal(brief, [
    'Documents to use. Their text is below; they are not in this folder.',
    '- House style guide\n  # Voice\n  Plain, warm and direct.',
    'Issues to use:',
    '- FIN-32: Follow up on invoice 1042\n  Lotus Hotels\n  Due Jan 20',
  ].join('\n'))
  assert.equal(sourcesBrief({}), '')
  const work = createSession({ id: 'ses-2', title: 'Summarize this', sources: ['brand-voice'], now: NOW })
  assert.deepEqual(work.sources, ['brand-voice'])
  assert.equal('sources' in memo(), false)
  const transport = fakeTransport()
  const box = store([work], { transport, request: () => brief })
  await box.runner.start('ses-2', { ask: 'Summarize this', attach: { files: ['plan.txt'], connection: 'gdrive' } })
  assert.equal(transport.calls[0]!.prompt, brief + '\n\nSummarize this')
  const [prompt] = box.sessions[0]!.activities
  assert.deepEqual([prompt!.type, prompt!.body, prompt!.files, prompt!.connection], ['prompt', 'Summarize this', ['plan.txt'], 'gdrive'])
  const bare = addRun(memo(), 'r1', { ask: 'Rút gọn', attach: { files: [] }, now: NOW }).activities[0]!
  assert.equal('files' in bare || 'connection' in bare, false)
})

test('the status line follows the live step, then says how the session ended', () => {
  let session = addRun(memo(), 'r1', { now: NOW })
  assert.equal(statusLine(session), 'Starting…')
  session = fold(session, 'r1', [{ type: 'started', sessionId: 's-1' }])
  assert.equal(statusLine(session), 'Working…')
  session = fold(session, 'r1', [{ type: 'step', id: 't1', tool: 'Read', label: 'Read brief.md' }])
  assert.equal(statusLine(session), 'Read brief.md')
  session = fold(session, 'r1', [{ type: 'done', text: '## **Memo** is ready\n\nDetails follow.' }])
  assert.equal(statusLine(session), 'Memo is ready')
  const stopped = fold(addRun(session, 'r2', { now: NOW }), 'r2', [{ type: 'stopped' }])
  assert.equal(statusLine(stopped), 'Stopped')
  const asked = addActivity(session, { id: 'q', at: NOW, type: 'elicitation', body: 'Keep Jan 15?\nOr move it.' })
  assert.equal(statusLine(asked), 'Keep Jan 15?')
  assert.equal(firstLine('\n- [Brief](doc:1) has `3` notes'), 'Brief has 3 notes')
})

test('previews skip empty lines and stop after the first nonblank line, even when markup removes it', () => {
  assert.equal(firstLine(' \t\r\n\u00a0\n   ## **Viết** memo  \r\nmore\n'.repeat(100)), 'Viết memo')
  assert.equal(firstLine('\n  >  \r\nsecond'), '')
  assert.equal(firstLine('\u00a0\t\r\n '), '')
  assert.equal(firstLine('  single line   '), 'single line')
})

test('a session is unread when Legan said something after the person last looked', () => {
  const later = '2026-12-16T09:05:00.000Z'
  let session = fold(addRun(memo(), 'r1', { ask: 'Viết memo', now: NOW }), 'r1', [{ type: 'started', sessionId: 's-1' }])
  assert.equal(isUnread(session), false, 'the person’s own message and a live run are not news')
  session = applyEvent(session, 'r1', { type: 'done', text: 'Xong.' }, later)
  assert.equal(isUnread(session), true)
  assert.equal(isUnread({ ...session, seenAt: later }), false)
  assert.equal(isUnread({ ...session, seenAt: NOW }), true)
})

test('stopping a run this page never followed stops it here, as after a reload', async () => {
  const transport = fakeTransport()
  const running = fold(addRun(memo(), 'old-run', { now: NOW }), 'old-run', [{ type: 'started', sessionId: 's-1' }])
  const box = store([running], { transport })
  await box.runner.stop('ses-1')
  assert.deepEqual(transport.stopped, ['old-run'])
  assert.equal(box.sessions[0]!.runs[0]!.state, 'stopped')
  assert.equal(sessionState(box.sessions[0]!), 'stopped')
  assert.deepEqual(box.settled, ['old-run'])
})

const ENDINGS: Partial<Record<string, Pick<SessionActivity, 'type' | 'body' | 'signal'>>> = {
  done: { type: 'response', body: 'Done.' },
  failed: { type: 'error', body: 'It broke.' },
  stopped: { type: 'response', signal: 'stop', body: 'Stopped before finishing.' },
  waiting_input: { type: 'elicitation', body: 'Which date?' },
}
const serverRunStates = (): RunState[] => {
  const source = readFileSync(new URL('../../../../server/src/modules/runs/states.ts', import.meta.url), 'utf8')
  return [...source.match(/RUN_STATES = \[([^\]]+)\]/)![1]!.matchAll(/'([a-z_]+)'/g)].map(m => m[1] as RunState)
}

test('every run state the server can send has a label, a doing phrase and a row mark', () => {
  const states = serverRunStates()
  assert.ok(states.includes('stopping'))
  for (const state of states) {
    const run = { id: 'r1', state, startedAt: NOW, agent: 'claude' as const }
    const ending: SessionActivity[] = ENDINGS[state] ? [{ id: 'r1-end', runId: 'r1', at: NOW, ...ENDINGS[state] }] : []
    const session: AgentSession = { ...memo(), runs: [run], activities: [{ id: 'r1-ask', runId: 'r1', at: NOW, type: 'prompt', body: 'Viết memo' }, ...ending] }
    const shown = sessionState(session)
    assert.ok(STATE_LABEL[shown], `${state} → ${shown} has a label`)
    assert.ok(DOING[shown], `${state} → ${shown} has a doing phrase`)
    assert.ok(MARK[shown], `${state} → ${shown} has a row mark`)
  }
})

test('a stopping run says Stopping in the thread, the card and the badge', () => {
  const running = fold(addRun(memo(), 'r1', { ask: 'Viết memo', now: NOW }), 'r1', [{ type: 'started', sessionId: 's-1' }, { type: 'text', text: 'Đang soạn.' }])
  const stopping: AgentSession = { ...running, runs: running.runs.map(r => ({ ...r, state: 'stopping' })) }
  assert.equal(sessionState(stopping), 'stopping')
  assert.equal(statusLine(stopping), 'Stopping…')
})

test('Stop on a pending start says Stopping, then Stopped once the server agrees, and clears both maps when the session arrives', () => {
  const input = { title: 'Weekly stock report', message: 'Write it' }
  let state: Starts = { pendingWork: { 'ses-1': { input, at: NOW, sent: true } }, stoppedWork: {} }
  const apply = (change: (s: Starts) => Partial<Starts>) => { state = { ...state, ...change(state) } }
  const row = () => workList({ pending: pendingStarts(state) }).loose[0]!
  apply(stopStart('ses-1'))
  assert.equal(state.pendingWork!['ses-1'], undefined)
  assert.equal(pendingOf(state, 'ses-1')!.stopping, true)
  assert.deepEqual([row().id, row().status, row().subtitle], ['ses-1', 'stopping', 'Stopping…'])
  assert.equal(pendingStarts(state), pendingStarts({ ...state }))
  apply(stoppedStart('ses-1', NOW))
  assert.equal(pendingOf(state, 'ses-1')!.stoppedAt, NOW)
  assert.deepEqual([row().status, row().subtitle], ['stopped', 'Stopped'])
  state = { pendingWork: { 'ses-1': { input, at: NOW } }, stoppedWork: { 'ses-1': { input, at: NOW, stoppedAt: NOW } } }
  apply(clearStart('ses-1'))
  assert.deepEqual([state.pendingWork, state.stoppedWork], [{}, {}])
  assert.equal(pendingOf(state, 'ses-1'), null)
})

test('a start kept on the device comes back as not sent after a reload, under the request it was sent with, and goes once it is sent or cleared', () => {
  const input = { requestId: 'req-1', sessionId: 'ses-1', title: 'Weekly stock report', message: 'Write it' }
  const drafts = { work: 'half a thought', [startKey('ses-1')]: keptStart(input, NOW) }
  const waiting: Starts = { pendingWork: { 'ses-1': { input, at: NOW } }, stoppedWork: {}, composerDrafts: drafts }
  const row = (state: Starts) => workList({ pending: pendingStarts(state) }).loose.map(i => [i.id, i.title, i.status, i.subtitle])
  assert.deepEqual(row(waiting), [['ses-1', 'Weekly stock report', 'running', 'Sending…']])

  const reloaded: Starts = { composerDrafts: { ...drafts } }
  assert.deepEqual(pendingOf(reloaded, 'ses-1'), { input, at: NOW, unsent: true })
  assert.deepEqual(row(reloaded), [['ses-1', 'Weekly stock report', 'failed', 'Not sent']])

  for (const done of [forgetKept('ses-1'), clearStart('ses-1')]) {
    const after = { ...reloaded, ...done(reloaded) }
    assert.deepEqual([pendingOf(after, 'ses-1'), after.composerDrafts], [null, { work: 'half a thought' }])
  }
})

test('typing in a composer never changes the kept starts, so the Work list has nothing to draw again', () => {
  const kept = { [startKey('ses-1')]: keptStart({ requestId: 'req-1', sessionId: 'ses-1', message: 'Write it' }, NOW) }
  const state = (work: string): Starts => ({ composerDrafts: { ...kept, work } })
  const before = pendingStarts(state('a'))
  assert.equal(pendingStarts(state('ab')), before)
  assert.equal(pendingOf(state('abc'), 'ses-1'), before['ses-1'])
  assert.notEqual(pendingStarts({ composerDrafts: { work: 'abc' } }), before)
})

test('a kept start another tab is sending reads as sending until that tab is done', t => {
  t.after(() => setElsewhere('ses-1', false))
  const state: Starts = { composerDrafts: { [startKey('ses-1')]: keptStart({ requestId: 'req-1', sessionId: 'ses-1', title: 'Stock', message: 'Write it' }, NOW) } }
  const row = () => { const item = workList({ pending: pendingStarts(state) }).loose[0]!; return [item.status, item.subtitle] }
  assert.deepEqual(row(), ['failed', 'Not sent'])
  setElsewhere('ses-1', true)
  assert.deepEqual([pendingOf(state, 'ses-1')?.elsewhere, row()], [true, ['running', 'Sending…']])
  setElsewhere('ses-1', false)
  assert.deepEqual([pendingOf(state, 'ses-1')?.elsewhere, row()], [undefined, ['failed', 'Not sent']])
})

test('a kept start that cannot be read is left out', () => {
  for (const saved of ['', 'not json', '{}', JSON.stringify({ input: { message: 'x' }, at: NOW })]) assert.equal(pendingOf({ composerDrafts: { [startKey('ses-1')]: saved } }, 'ses-1'), null)
})

test('the live status names a suggestion that failed without saying it was saved', () => {
  const session = fold(addRun(memo(), 'r1', { now: NOW }), 'r1', [
    { type: 'started', sessionId: 's-1' },
    { type: 'step', id: 's', tool: 'mcp__legan__suggest_record', label: 'Writing a suggestion' },
    { type: 'stepDone', id: 's', ok: false, label: 'Suggested “Quiet hours”' },
  ])
  assert.equal(statusLine(session), 'The suggestion “Quiet hours” wasn’t saved.')
})

test('a colleague’s conversation says how its last run stands, without its steps, its title or its agent', () => {
  const at = (state: RunState, more: object = {}) => ({ id: 'ses-9', issue: null, document: null, project: null, createdAt: NOW, activities: [], runs: [{ id: 'r9', state, startedAt: NOW, endedAt: NOW, ...more }] }) as unknown as AgentSession
  const states: [RunState, ReturnType<typeof sessionState>][] = [['queued', 'pending'], ['running', 'active'], ['done', 'complete'], ['failed', 'error'], ['stopped', 'stopped'], ['waiting_input', 'awaitingInput'], ['lost', 'lost']]
  for (const [state, shown] of states) {
    assert.equal(sessionState(at(state)), shown, state)
    assert.doesNotMatch(statusLine(at(state)), /undefined/, state)
    assert.equal(isUnread(at(state)), false, state)
  }
  assert.equal(sessionState(at('stopped', { interrupted: true })), 'interrupted')
  assert.equal(statusLine(at('done')), STATE_LABEL.complete)
  const mixed = { ...at('failed'), activities: [{ id: 'a1', at: NOW, type: 'response', runId: 'r1', body: 'Mine' }] } as unknown as AgentSession
  assert.deepEqual([sessionState(mixed), statusLine(mixed)], ['error', STATE_LABEL.error])
  const [item] = workList({ sessions: [at('done')] }).loose
  assert.deepEqual([item?.title, item?.status], ['Untitled chat', 'done'])
})
