import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentChat, AgentRun, AgentSession, Blueprint, FactorySuggestion, Feedback, FeedbackTheme, GuidanceNote, Requirement, RunState, TestCase, TestResult, TestRun, TestStatus, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { data } from '../demo.ts'
import { DEMO_BUILT } from '../kit/fleet.ts'
import { buildingNow, buildsIn, leftOff, needsYou, starters, summary, thingsIn, tracks, waitingIn, type HomeFacts } from './home.ts'

const all = data()
const only = <T extends { key: string }>(list: readonly T[], ...keys: string[]): T[] => keys.map(key => list.find(one => one.key === key)!)
const demo = {
  ...all,
  requirements: only(all.requirements, 'REQ-1', 'REQ-2', 'REQ-3'), blueprints: only(all.blueprints, 'BP-1', 'BP-2'),
  workOrders: only(all.workOrders, 'WO-1', 'WO-2'), workAttempts: all.workAttempts.filter(one => one.order === 'wor-1'),
}
const facts = (changes: Partial<HomeFacts> = {}): HomeFacts => ({
  every: { requirements: changes.requirements ?? demo.requirements, orders: changes.orders ?? demo.workOrders, testRuns: changes.testRuns ?? [] }, lessons: [],
  project: 'invoices', requirements: demo.requirements, blueprints: demo.blueprints, orders: demo.workOrders, attempts: demo.workAttempts, deliveries: [], revisions: demo.factoryRevisions,
  proposals: [], suggestions: [], testCases: [], testRuns: [], testResults: [], feedback: [], themes: [], sessions: [], runs: [], chats: [], documents: [], ...changes,
})
const order = demo.workOrders[1]!

test('what waits for the person says the next step and comes newest first', () => {
  assert.deepEqual(needsYou(facts()).map(one => [one.key, one.step]), [['WO-1', 'Build it again'], ['WO-2', 'Build it'], ['BP-2', 'Approve revision 2']])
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
  const testCases = [{ id: 'c' } as TestCase]
  const run = (n: number): TestRun => ({ id: `t${n}`, key: `TR-${n}`, project: 'invoices', title: `Run ${n}`, body: [], createdAt: `2027-01-0${n}T00:00:00Z`, cases: ['c'], attempt: null, completedAt: null })
  const result = (n: number, status: TestStatus, more: Partial<TestResult> = {}): TestResult => ({ id: `r${n}`, project: 'invoices', run: `t${n}`, case: 'c', status, step: null, note: '', files: [], tested: { title: 'Reminder', preconditions: '', steps: [] }, recordedAt: `2027-01-0${n}T00:00:00Z`, at: `2027-01-0${n}T00:00:00Z`, ...more })
  const fix: WorkOrder = { ...order, id: 'w1', stage: 'delivered' }
  const waiting = (...testResults: TestResult[]) => needsYou(facts({ orders: [fix], blueprints: [], testCases, testRuns: [run(1), run(2)], testResults })).map(one => [one.key, one.step])
  assert.deepEqual(waiting(result(1, 'failed'), result(2, 'passed')), [])
  assert.deepEqual(waiting(result(1, 'passed'), result(2, 'failed')), [['TR-2', 'Look at 1 failed test']])
  assert.deepEqual(waiting(result(2, 'failed', { workOrder: 'w1' })), [])
})

test('a delivered order whose accepted commit is gone asks for a check, until that can’t be mended', () => {
  const delivered: WorkOrder = { ...order, stage: 'delivered', latestDelivery: 'd1' }
  const step = (state: 'open' | 'merged', lost?: true) => needsYou(facts({ orders: [delivered], blueprints: [], deliveries: [{ id: 'd1', order: order.id, pullRequest: { state, ...(lost && { lost }) } } as WorkDelivery] })).map(one => one.step)
  assert.deepEqual(step('open', true), ['Check the accepted commit'])
  assert.deepEqual(step('open'), [])
  assert.deepEqual(step('merged', true), [])
})

test('an open pull request asks for the first problem, and a quiet state asks for nothing', () => {
  const delivered: WorkOrder = { ...order, stage: 'delivered', latestDelivery: 'd1' }
  const step = (pull: Record<string, unknown>) => needsYou(facts({ orders: [delivered], blueprints: [], deliveries: [{ id: 'd1', order: order.id, pullRequest: { state: 'open', ...pull } } as WorkDelivery] })).map(one => one.step)
  assert.deepEqual(step({ lost: true, merge: 'conflicts', review: 'changes_requested' }), ['Check the accepted commit'])
  assert.deepEqual(step({ merge: 'conflicts', checks: { state: 'failed', passed: 0, failed: 1, waiting: 0, failing: [] }, review: 'changes_requested' }), ['Resolve the conflicts'])
  assert.deepEqual(step({ checks: { state: 'failed', passed: 1, failed: 1, waiting: 0, failing: [] }, review: 'changes_requested' }), ['See the failed checks'])
  assert.deepEqual(step({ review: 'changes_requested' }), ['See the requested changes'])
  const said = '2027-01-05T10:00:00.000Z'
  assert.deepEqual(step({ comments: [said], review: 'changes_requested', checks: { state: 'failed', passed: 0, failed: 1, waiting: 0, failing: [] } }), ['Comments on GitHub'])
  assert.deepEqual(step({ comments: [said], merge: 'conflicts' }), ['Resolve the conflicts'])
  assert.deepEqual(step({ comments: [said], commentsRead: said }), [])
  assert.deepEqual(step({ state: 'merged', comments: [said] }), [])
  assert.deepEqual(step({ state: 'closed', lost: true }), ['Check the accepted commit'])
  assert.deepEqual(step({ state: 'merged', lost: true }), [])
  for (const pull of [
    {}, { draft: true }, { merge: 'clean' }, { merge: 'unknown' }, { review: 'approved' }, { review: 'required' }, { review: 'none' },
    { checks: { state: 'none' } }, { checks: { state: 'unreadable' } }, { checks: { state: 'waiting', passed: 0, failed: 0, waiting: 1, failing: [] } },
    { checks: { state: 'passed', passed: 4, failed: 0, waiting: 0, failing: [] } }, { state: 'closed', merge: 'conflicts' },
  ]) assert.deepEqual(step(pull), [], JSON.stringify(pull))
})

test('accepted work outside GitHub leads to its branch and not to a delivery', () => {
  const step = (repository: string, stage: WorkOrder['stage'] = 'accepted') => needsYou(facts({ orders: [{ ...order, stage, repository }], blueprints: [] })).map(one => one.step)
  assert.deepEqual(step('git.example/k/p'), ['See the branch'])
  assert.deepEqual(step('git.example/k/p', 'delivery_failed'), ['See the branch'])
  assert.deepEqual(step('github.com/k/p'), ['Deliver it'])
})

test('a running build names its computer and is not also waiting', () => {
  const running: WorkOrder = { ...order, stage: 'running', latestAttempt: 'wor-1:1' }
  const now = facts({ orders: [running], blueprints: [] })
  assert.deepEqual(buildingNow(now).map(one => one.step), [`Building on ${DEMO_BUILT.machineName}`])
  assert.deepEqual(needsYou(now), [])
})

test('a build that waits for the plan or a computer says so, and one the computer is about to take is starting', () => {
  const attempt: WorkAttempt = { ...demo.workAttempts[0]!, state: 'queued', hold: { id: 'hld_1', waits: 'go_on', resetsAt: null } }
  const orders: WorkOrder[] = [{ ...demo.workOrders[0]!, stage: 'queued', latestAttempt: attempt.id }]
  const step = (queuedCause: AgentRun['queuedCause']) => buildingNow(facts({ orders, attempts: [attempt], runs: [{ id: attempt.run, state: 'queued', queuedCause } as AgentRun] })).map(one => one.step)
  assert.deepEqual([step('plan_limit'), step('chosen_offline'), step(null)], [['Waiting for the AI account'], ['Waiting for a computer'], ['Starting']])
})

test('a claimed build is starting until its first step arrives', () => {
  const attempt: WorkAttempt = { ...demo.workAttempts[0]!, state: 'running' }
  const orders: WorkOrder[] = [{ ...demo.workOrders[0]!, stage: 'running', latestAttempt: attempt.id }]
  const step = (...types: string[]) => buildingNow(facts({ orders, attempts: [attempt], runs: [{ id: attempt.run, state: 'running' } as AgentRun], sessions: [{ id: attempt.session, runs: [], activities: types.map((type, i) => ({ id: `s${i}`, runId: attempt.run, type })) } as unknown as AgentSession] })).map(one => one.step)
  assert.deepEqual([step('prompt'), step('prompt', 'action'), step('prompt', 'action', 'prompt')], [['Starting'], [`Building on ${attempt.target.machineName}`], ['Starting']])
})

test('a build that asks leads straight to the answer field', () => {
  const attempt: WorkAttempt = { ...demo.workAttempts[0]!, state: 'waiting_input' }
  const orders: WorkOrder[] = [{ ...demo.workOrders[0]!, stage: 'needs_input', latestAttempt: attempt.id }]
  assert.deepEqual(needsYou(facts({ orders, attempts: [attempt], blueprints: [] })).map(one => [one.step, one.to, one.answer]), [['Answer the agent', '/work-order/WO-1', `/work-order/WO-1?attempt=${attempt.n}&answer=1`]])
})

test('an order in a stage this page doesn’t know is not said to be building', () => {
  const attempt: WorkAttempt = { ...demo.workAttempts[0]!, state: 'running' }
  const rows = (stage: string, attempts: WorkAttempt[]) => buildingNow(facts({ orders: [{ ...demo.workOrders[0]!, stage: stage as WorkOrder['stage'], latestAttempt: attempt.id }], attempts }))
  const moving = { ...attempt, state: 'stopping' as const, moving: { state: 'starting' as const, machine: 'studio', computer: 'Studio Mac', agent: 'claude' as const, waits: { why: 'no_word' as const, text: 'Not yet.' } } }
  assert.deepEqual(rows('running', [moving]).map(one => one.step), ['Waiting to move to Studio Mac'])
  const steps = (stage: string) => [[attempt], [{ ...attempt, state: 'stopping' as const }], []].map(attempts => rows(stage, attempts).map(one => one.step))
  assert.deepEqual(steps('newer_stage'), [['Other'], ['Other'], ['Other']])
  assert.deepEqual(steps('running'), [[`Building on ${attempt.target.machineName}`], ['Stopping'], ['Building']])
  assert.equal(buildsIn(rows('newer_stage', [attempt])), 0)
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

test('ideas skip requirements covered by a draft and choose the first written one left', () => {
  const [first, second, bare] = demo.requirements as [Requirement, Requirement, Requirement]
  const draft = { ...demo.blueprints[0]!, approved: null, requirements: [first.id, second.id, first.id] }
  const next = { ...first, id: 'other', key: 'REQ-9', title: 'Next' }
  const requirements = [bare, first, second, next, { ...next, id: 'more', key: 'REQ-10', title: 'Later' }]
  assert.deepEqual(starters(facts({ requirements, blueprints: [draft], orders: [] })).map(one => one.label), ['Plan Next', `Write criteria for ${bare.title}`])
})

test('ideas skip pinned and edited blueprints before the first approved one without an order', () => {
  const [approved, edited] = demo.blueprints as [Blueprint, Blueprint]
  const next = { ...approved, id: 'new', key: 'BP-3' }
  const blueprints = [approved, edited, next, { ...next, id: 'later', key: 'BP-4' }]
  const orders: WorkOrder[] = [{ ...order, id: 'draft', pins: null, stage: 'draft' }, { ...order, stage: 'canceled' }]
  const ideas = starters(facts({ blueprints, orders }))
  assert.match(ideas[0]!.prompt, /^Split BP-3, /)
  assert.deepEqual(ideas.slice(1).map(one => one.label), [`Write criteria for ${demo.requirements[2]!.title}`, 'What is holding us up?'])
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
  assert.deepEqual(counts, { 'work-orders': 2, blueprints: 1 })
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
  const rows = needsYou(facts({ orders: [fix], deliveries: [merged], blueprints: [], testCases: [{ id: 'c1' }, { id: 'c2' }] as TestCase[], testRuns: [run], testResults: [failed('c1'), failed('c2')], feedback: [item('a'), item('b'), item('c', { status: 'dismissed' })] }))
  assert.deepEqual(rows.map(one => [one.title, one.to, one.count]), [['2 new pieces of feedback', '/factory/invoices/feedback', 2], ['2 test cases are ready to test again', '/test-run/TR-9', 2]])
  assert.deepEqual(waitingIn(rows), { feedback: 2, tests: 2 })
  assert.equal(thingsIn(rows), 4)
})

test('test cases, feedback and themes are among what was opened last', () => {
  const theme = { id: 'thm', key: 'THM-1', project: 'invoices', title: 'Paid late', body: [], type: 'bug', status: 'new', priority: 'none', assignee: null, labels: [], requirements: [], workOrders: [], createdAt: '2027-01-02T00:00:00Z' } satisfies FeedbackTheme
  const found = leftOff(facts({ themes: [theme] }), [{ kind: 'theme', id: 'thm', at: '2027-01-13T00:00:00Z' }], new Set())
  assert.deepEqual(found.map(one => [one.title, one.to]), [['Paid late', '/theme/THM-1']])
})

test('a work order that is ready to build waits for the person, unless another one has to be merged first', () => {
  const [, ready] = demo.workOrders as [WorkOrder, WorkOrder]
  const steps = (orders: WorkOrder[]) => needsYou(facts({ orders, blueprints: [] })).map(one => [one.key, one.step])
  assert.deepEqual(steps([ready]), [['WO-2', 'Build it']])
  const first: WorkOrder = { ...ready, id: 'first', key: 'WO-9', stage: 'running' }
  assert.deepEqual(steps([first, { ...ready, blockedBy: ['first'] }]), [])
  assert.deepEqual(steps([{ ...first, stage: 'canceled' }, { ...ready, blockedBy: ['first'] }]), [['WO-2', 'Build it']])
})

const failedIn = (run: TestRun, workOrder: string | null): TestResult => ({ id: 'r', project: 'invoices', run: run.id, case: 'c', status: 'failed', step: null, note: '', files: [], tested: { title: '', preconditions: '', steps: [] }, workOrder, recordedAt: '2027-01-02T00:00:00Z' })
const testRun: TestRun = { id: 't', key: 'TR-1', project: 'invoices', title: 'Run', body: [], createdAt: '2027-01-01T00:00:00Z', cases: ['c'], attempt: null, completedAt: null }
const failure = (fix: Partial<WorkOrder> | null, more: Partial<HomeFacts> = {}) => {
  const orders = fix ? [{ ...order, id: 'fix', stage: 'ready' as const, ...fix }] : []
  const live = orders.filter(one => !one.archivedAt)
  return needsYou(facts({ orders: live, blueprints: [], testCases: [{ id: 'c' } as TestCase], testRuns: [testRun], testResults: [failedIn(testRun, fix && 'fix')], every: { requirements: [], orders, testRuns: [testRun] }, ...more })).filter(one => one.module === 'tests').map(one => [one.key, one.step])
}

test('a failed test comes back when its fix was canceled or put away unfinished', () => {
  const back = [['TR-1', 'Look at 1 failed test']]
  assert.deepEqual(failure(null), back)
  assert.deepEqual(failure({}), [])
  assert.deepEqual(failure({ stage: 'canceled' }), back)
  assert.deepEqual(failure({ stage: 'review', archivedAt: '2027-01-03T00:00:00Z' }), back)
  assert.deepEqual(failure({ stage: 'delivered', archivedAt: '2027-01-03T00:00:00Z' }), [])
})

test('a failed test leaves when its case is archived, and stays when only its run is', () => {
  assert.deepEqual(failure(null, { testCases: [] }), [])
  assert.deepEqual(failure(null, { testRuns: [] }), [['TR-1', 'Look at 1 failed test']])
})

test('a lesson that waits for a yes opens the review it came from', () => {
  const note = (id: string, attempt: string, state: GuidanceNote['state'] = 'proposed'): GuidanceNote => ({ id, project: 'invoices', text: `Lesson ${id}`, order: 'wor-1', attempt, review: 'v', state, at: '2027-01-13T00:00:00Z', decidedAt: null })
  const [first] = demo.workAttempts as [WorkAttempt]
  const attempts = [first, { ...first, id: 'wor-1:2', n: 2 }]
  const orders = [{ ...demo.workOrders[0]!, latestAttempt: 'wor-1:2', stage: 'running' as const }]
  const rows = needsYou(facts({ orders, attempts, blueprints: [], lessons: [note('a', 'wor-1:1'), note('b', 'wor-1:2'), note('c', 'wor-1:2', 'kept')] }))
  assert.deepEqual(rows.map(one => [one.title, one.to, one.step]), [['Lesson a', '/work-order/WO-1/review?attempt=1', 'Keep this lesson?'], ['Lesson b', '/work-order/WO-1/review', 'Keep this lesson?']])
})

test('a stop you pressed says so, and one you did not press does not', () => {
  const [first] = demo.workAttempts as [WorkAttempt]
  const step = (state: RunState, reason: string | null = null, interrupted = false) => {
    const session = { id: first.session, runs: [{ id: 'r', state, startedAt: '', agent: 'claude', ...(interrupted && { interrupted: true }) }] } as unknown as AgentSession
    return needsYou(facts({ orders: [{ ...demo.workOrders[0]!, stage: 'failed' }], blueprints: [], attempts: [{ ...first, state, reason }], sessions: [session] }))[0]?.step
  }
  assert.equal(step('stopped'), 'You stopped it. Build it again')
  for (const reason of ['factory_off', 'build_not_open']) assert.equal(step('stopped', reason), 'See what went wrong')
  assert.equal(step('stopped', null, true), 'See what went wrong')
  assert.equal(step('failed'), 'See what went wrong')
})

test('only what is building counts as being built', () => {
  const [first] = demo.workAttempts as [WorkAttempt]
  const count = (stage: WorkOrder['stage'], state: RunState) => buildsIn(buildingNow(facts({ orders: [{ ...demo.workOrders[0]!, stage }], attempts: [{ ...first, state }] })))
  assert.deepEqual([count('running', 'running'), count('running', 'stopping'), count('queued', 'queued'), count('delivering', 'done')], [1, 0, 0, 0])
})

test('a blueprint whose requirement was archived as it was approved reads approved on Home too', () => {
  const requirements = demo.requirements.filter(one => one.id !== 'rqm-1')
  const archived = demo.requirements.map(one => one.id === 'rqm-1' ? { ...one, archivedAt: '2027-01-13T00:00:00Z' } : one)
  const now = facts({ requirements, blueprints: [demo.blueprints[0]!], orders: [], every: { requirements: archived, orders: [], testRuns: [] } })
  assert.deepEqual(needsYou(now), [])
  assert.equal(starters(now)[1]?.label ?? starters(now)[0]?.label, `Split up ${demo.blueprints[0]!.title}`)
})

test('a work order in line asks for nothing, unless only the person can end its wait', () => {
  const steps = (why: NonNullable<WorkOrder['line']>['why']) => needsYou(facts({ orders: [{ ...order, line: { press: 'p', at: '', why } }], blueprints: [] })).map(one => one.step)
  assert.deepEqual(steps({ kind: 'reviews', count: 3 }), [])
  assert.deepEqual(steps({ kind: 'merge', orders: ['x'] }), [])
  assert.deepEqual(steps({ kind: 'not_merged', order: 'x' }), ['See why it waits'])
  assert.deepEqual(steps({ kind: 'refused', reason: 'r', text: 'No.' }), ['See why it can’t start'])
})

test('accepted work that only a new build can deliver asks for a build', () => {
  const step = (reason: string) => needsYou(facts({ orders: [{ ...order, stage: 'delivery_failed', repository: 'github.com/k/p', latestDelivery: 'd1' }], blueprints: [], deliveries: [{ id: 'd1', order: order.id, state: 'failed', reason, pullRequest: null } as WorkDelivery] })).map(one => one.step)
  assert.deepEqual(step('gh_signed_out'), ['Deliver it again'])
  assert.deepEqual(step('commit_missing'), ['Build it again'])
  assert.deepEqual(step('machine_revoked'), ['Build it again'])
})
