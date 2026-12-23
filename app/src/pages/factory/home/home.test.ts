import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentChat, AgentSession, Blueprint, FactorySuggestion, Feedback, FeedbackTheme, Requirement, TestResult, TestRun, TestStatus, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { data } from '../demo.ts'
import { DEMO_BUILT } from '../kit/fleet.ts'
import { buildingNow, leftOff, needsYou, starters, summary, thingsIn, tracks, waitingIn, type HomeFacts } from './home.ts'

const all = data()
const only = <T extends { key: string }>(list: readonly T[], ...keys: string[]): T[] => keys.map(key => list.find(one => one.key === key)!)
const demo = {
  ...all,
  requirements: only(all.requirements, 'REQ-1', 'REQ-2', 'REQ-3'), blueprints: only(all.blueprints, 'BP-1', 'BP-2'),
  workOrders: only(all.workOrders, 'WO-1', 'WO-2'), workAttempts: all.workAttempts.filter(one => one.order === 'wor-1'),
}
const facts = (changes: Partial<HomeFacts> = {}): HomeFacts => ({
  project: 'invoices', requirements: demo.requirements, blueprints: demo.blueprints, orders: demo.workOrders, attempts: demo.workAttempts, deliveries: [], revisions: demo.factoryRevisions,
  proposals: [], suggestions: [], testCases: [], testRuns: [], testResults: [], feedback: [], themes: [], sessions: [], chats: [], documents: [], ...changes,
})
const order = demo.workOrders[1]!

test('what waits for the person says the next step and comes newest first', () => {
  assert.deepEqual(needsYou(facts()).map(one => [one.key, one.step]), [['WO-1', 'Build it again'], ['BP-2', 'Approve revision 2']])
})

test('a blueprint that can’t be approved yet does not ask for approval', () => {
  const draft: Blueprint = { ...demo.blueprints[1]!, approved: null, requirements: [] }
  assert.deepEqual(needsYou(facts({ blueprints: [draft], orders: [] })), [])
})

test('open suggestions count once per record, and suggested records lead to their list', () => {
  const one: FactorySuggestion = { id: 's1', project: 'invoices', session: 'x', run: 'r', kind: 'requirement', of: 'rqm-1', why: '', state: 'open', record: null, made: null, at: '2027-01-13T00:00:00Z', updatedAt: '2027-01-13T00:00:00Z', decidedAt: null, changes: [
    { id: 'a', state: 'open', decidedAt: null, part: 'title', before: 'a', after: 'b' }, { id: 'b', state: 'accepted', decidedAt: null, part: 'title', before: 'a', after: 'b' },
  ] }
  const added: FactorySuggestion = { ...one, id: 's2', of: null, changes: [], record: { title: 'New', body: [], criteria: [] } }
  const rows = needsYou(facts({ suggestions: [one, added], orders: [], blueprints: [] }))
  assert.deepEqual(rows.map(row => [row.to, row.step]), [['/requirement/REQ-1', 'Look at 1 suggestion'], ['/factory/invoices/requirements', 'Accept or reject']])
})

test('only the newest result of a test case counts as failed, and one with a fix doesn’t', () => {
  const run = (n: number): TestRun => ({ id: `t${n}`, key: `TR-${n}`, project: 'invoices', title: `Run ${n}`, body: [], createdAt: `2027-01-0${n}T00:00:00Z`, cases: ['c'], attempt: null, completedAt: null })
  const result = (n: number, status: TestStatus, more: Partial<TestResult> = {}): TestResult => ({ id: `r${n}`, project: 'invoices', run: `t${n}`, case: 'c', status, step: null, note: '', files: [], tested: { title: 'Reminder', preconditions: '', steps: [] }, recordedAt: `2027-01-0${n}T00:00:00Z`, at: `2027-01-0${n}T00:00:00Z`, ...more })
  const waiting = (...testResults: TestResult[]) => needsYou(facts({ orders: [], blueprints: [], testRuns: [run(1), run(2)], testResults })).map(one => [one.key, one.step])
  assert.deepEqual(waiting(result(1, 'failed'), result(2, 'passed')), [])
  assert.deepEqual(waiting(result(1, 'passed'), result(2, 'failed')), [['TR-2', 'Look at 1 failed test']])
  assert.deepEqual(waiting(result(2, 'failed', { workOrder: 'w1' })), [])
})

test('a running build names its computer and is not also waiting', () => {
  const running: WorkOrder = { ...order, stage: 'running', latestAttempt: 'wor-1:1' }
  const now = facts({ orders: [running], blueprints: [] })
  assert.deepEqual(buildingNow(now).map(one => one.step), [`Building on ${DEMO_BUILT.machineName}`])
  assert.deepEqual(needsYou(now), [])
})

test('a requirement leads through its blueprint and work orders to the pull request', () => {
  const delivered: WorkOrder = { ...order, stage: 'delivered', latestDelivery: 'd1' }
  const delivery = { id: 'd1', order: order.id, startedAt: '2027-01-12T00:00:00Z', pullRequest: { url: 'https://github.com/a/b/pull/7', number: 7, title: '', branch: '', head: '', state: 'merged', seenAt: '' } } as WorkDelivery
  const line = tracks(facts({ orders: [demo.workOrders[0]!, delivered], deliveries: [delivery] })).find(one => one.requirement.key === 'REQ-1')!
  assert.equal(line.blueprint?.record.key, 'BP-1')
  assert.deepEqual([line.orders?.lead.key, line.orders?.delivered, line.orders?.all], ['WO-1', 1, 2])
  assert.equal(line.pull?.request.number, 7)
  assert.deepEqual(tracks(facts()).find(one => one.requirement.key === 'REQ-3'), { requirement: demo.requirements[2], blueprint: null, orders: null, pull: null, at: '2027-01-12T03:00:00.000Z' })
})

test('where the person left off skips what is already shown, builds, and records that are gone', () => {
  const session = (id: string): AgentSession => ({ id, issue: null, document: null, project: 'invoices', title: id, agent: 'claude', createdAt: '2027-01-02T00:00:00Z', activities: [], runs: [], plan: null, sessionId: null })
  const attempts = [{ ...demo.workAttempts[0]!, session: 'build' }] as WorkAttempt[]
  const rows = leftOff(facts({ sessions: [session('build'), session('chat')], attempts }), [{ kind: 'requirement', id: 'rqm-1', at: '2027-01-03T00:00:00Z' }, { kind: 'blueprint', id: 'gone', at: '2027-01-03T00:00:00Z' }, { kind: 'blueprint', id: 'bpr-2', at: '2027-01-03T00:00:00Z' }], new Set(['bpr-2']))
  assert.deepEqual(rows.map(one => one.id), ['chat', 'rqm-1'])
})

test('the ideas follow what the project lacks', () => {
  assert.deepEqual(starters(facts({ requirements: [], blueprints: [], orders: [] })).map(one => one.label), ['Draft the first requirements'])
  const unplanned: Requirement = { ...demo.requirements[0]!, id: 'other', key: 'REQ-9' }
  assert.equal(starters(facts({ requirements: [unplanned] }))[0]?.label, `Plan ${unplanned.title}`)
})

test('one line says what waits and what is being built', () => {
  assert.equal(summary(0, 0), 'Nothing needs you right now.')
  assert.equal(summary(1, 2), '1 thing needs you, and 2 work orders are being built.')
})

test('a chat with an answer is there to go on with, and an empty one is not', () => {
  const chat = (id: string, changes: Partial<AgentChat> = {}): AgentChat => ({ id, kind: 'chat', title: id, prompt: '', issue: null, team: null, project: 'invoices', status: 'ready', startedAt: '', createdAt: '2027-01-02T00:00:00Z', messages: [{ id: 'm', role: 'user', text: 'Hi' }], sources: [], ...changes })
  const rows = leftOff(facts({ chats: [chat('done'), chat('busy', { busy: true }), chat('empty', { messages: [] })] }), [], new Set())
  assert.deepEqual(rows.map(one => [one.id, one.step, one.to]), [['done', '', '/factory/invoices/agents/done'], ['busy', 'Working', '/factory/invoices/agents/busy']])
})

test('the counts in the sidebar add up to what Home lists', () => {
  const rows = needsYou(facts())
  const counts = waitingIn(rows)
  assert.deepEqual(counts, { 'work-orders': 1, blueprints: 1 })
  assert.equal(Object.values(counts).reduce((sum, n) => sum + n, 0), rows.length)
})

test('splitting is offered only for a blueprint that is approved as it is now', () => {
  assert.ok(!starters(facts()).some(one => one.label.startsWith('Split')))
  assert.ok(starters(facts({ requirements: demo.requirements.map(one => one.id === 'rqm-2' ? { ...one, criteria: demo.factoryRevisions.find(kept => kept.id === 'rqm-2:1')!.criteria } : one) })).some(one => one.label === 'Split up Late payment report'))
})

test('records opened just now do not push the chats out', () => {
  const chats = [1, 2, 3, 4].map(n => ({ id: `chat-${n}`, kind: 'chat', title: '', prompt: '', issue: null, team: null, project: 'invoices', status: 'ready', startedAt: '', createdAt: `2026-01-0${n}T00:00:00Z`, messages: [{ id: 'm', role: 'user', text: '' }], sources: [] }) satisfies AgentChat)
  const visits = demo.requirements.map(one => ({ kind: 'requirement' as const, id: one.id, at: '2027-01-13T00:00:00Z' }))
  assert.deepEqual(leftOff(facts({ chats }), visits, new Set()).map(one => one.id), ['chat-4', 'chat-3', 'chat-2', 'rqm-1', 'rqm-2'])
})

test('new feedback and tests to run again are one row each and count for all they stand for', () => {
  const item = (id: string, changes: Partial<Feedback> = {}): Feedback => ({ id, key: id, project: 'invoices', title: id, body: [], type: 'bug', status: 'new', source: '', from: '', receivedAt: '2027-01-12T00:00:00Z', theme: null, labels: [], files: [], createdAt: '2027-01-12T00:00:00Z', ...changes })
  const fix: WorkOrder = { ...order, id: 'fix', stage: 'delivered', latestDelivery: 'fixed' }
  const merged = { id: 'fixed', order: 'fix', startedAt: '2027-01-12T00:00:00Z', pullRequest: { url: '', number: 57, title: '', branch: '', head: '', state: 'merged', seenAt: '2027-01-12T00:00:00Z' } } as WorkDelivery
  const run: TestRun = { id: 'run', key: 'TR-9', project: 'invoices', title: 'Run', body: [], createdAt: '2027-01-11T00:00:00Z', cases: ['c1', 'c2'], attempt: null, completedAt: null }
  const failed = (id: string): TestResult => ({ id: `${id}-result`, project: 'invoices', run: 'run', case: id, status: 'failed', step: null, note: '', files: [], workOrder: 'fix', tested: { title: '', preconditions: '', steps: [] }, after: [], recordedAt: '2027-01-11T01:00:00Z' })
  const rows = needsYou(facts({ orders: [fix], deliveries: [merged], blueprints: [], testRuns: [run], testResults: [failed('c1'), failed('c2')], feedback: [item('a'), item('b'), item('c', { status: 'dismissed' })] }))
  assert.deepEqual(rows.map(one => [one.title, one.to, one.count]), [['2 new pieces of feedback', '/factory/invoices/feedback', 2], ['2 test cases are ready to test again', '/test-run/TR-9', 2]])
  assert.deepEqual(waitingIn(rows), { feedback: 2, tests: 2 })
  assert.equal(thingsIn(rows), 4)
})

test('test cases, feedback and themes are among what was opened last', () => {
  const theme = { id: 'thm', key: 'THM-1', project: 'invoices', title: 'Paid late', body: [], type: 'bug', status: 'new', priority: 'none', assignee: null, labels: [], requirements: [], workOrders: [], createdAt: '2027-01-02T00:00:00Z' } satisfies FeedbackTheme
  const found = leftOff(facts({ themes: [theme] }), [{ kind: 'theme', id: 'thm', at: '2027-01-13T00:00:00Z' }], new Set())
  assert.deepEqual(found.map(one => [one.title, one.to]), [['Paid late', '/theme/THM-1']])
})
