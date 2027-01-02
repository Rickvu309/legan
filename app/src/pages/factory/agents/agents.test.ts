import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession } from '../../../../../shared/index.ts'
import { data } from '../demo.ts'
import type { HomeFacts } from '../home/home.ts'
import { agentLists, buildOf } from './agents.ts'

const { workOrders, workAttempts, requirements, blueprints, factoryRevisions } = data()
const facts = (changes: Partial<HomeFacts> = {}): HomeFacts => ({
  every: { requirements, orders: changes.orders ?? workOrders, testRuns: [] }, lessons: [],
  project: 'invoices', requirements, blueprints, orders: workOrders, attempts: workAttempts, deliveries: [], revisions: factoryRevisions,
  proposals: [], suggestions: [], testCases: [], testRuns: [], testResults: [], feedback: [], themes: [], sessions: [], runs: [], chats: [], documents: [], ...changes,
})
const session = (id: string, state: AgentSession['runs'][number]['state'], last: AgentSession['activities'][number]['type']): AgentSession => ({
  id, issue: null, document: null, project: 'invoices', title: id, agent: 'claude', createdAt: '2027-01-02T00:00:00Z', plan: null, sessionId: null,
  runs: [{ id: `${id}-r`, state, startedAt: '2027-01-02T00:00:00Z', agent: 'claude' }], activities: [{ id: `${id}-a`, at: '2027-01-02T00:00:00Z', type: last, body: 'x' }],
})

test('a build that asks comes first, and one that waits for a computer is listed but not counted as running', () => {
  const { waiting, working, running } = agentLists(facts())
  assert.deepEqual(waiting.map(one => [one.key, one.to]), [['WO-13', '/factory/invoices/agents/wo-wor-13?attempt=1&answer=1']])
  assert.deepEqual(working.map(one => one.key).toSorted(), ['WO-12', 'WO-16', 'WO-9'])
  assert.equal(running, 2)
})

test('an order in a stage this page doesn’t know is listed and not counted as running, and one being delivered counts', () => {
  const at = (stage: string) => {
    const { working, running } = agentLists(facts({ orders: workOrders.filter(one => one.key === 'WO-9').map(one => ({ ...one, stage: stage as typeof one.stage })) }))
    return [working.map(one => one.key), running]
  }
  assert.deepEqual([at('newer_stage'), at('delivering'), at('running'), at('queued')], [[['WO-9'], 0], [['WO-9'], 1], [['WO-9'], 1], [['WO-9'], 0]])
})

test('chats sort into asking, working and recent, and a build’s own session is never a second row', () => {
  const lists = agentLists(facts({ orders: [], sessions: [session('ask', 'waiting_input', 'elicitation'), session('busy', 'running', 'prompt'), session('old', 'done', 'response'), session('wo-wor-9', 'running', 'prompt')] }))
  assert.deepEqual([lists.waiting, lists.working, lists.recent].map(rows => rows.map(one => one.id)), [['ask'], ['busy'], ['old']])
  assert.equal(lists.running, 1)
})

test('a build’s session leads to its work order, and a chat’s does not', () => {
  assert.equal(buildOf(facts(), 'wo-wor-9')?.order.key, 'WO-9')
  assert.equal(buildOf(facts(), 'ask'), null)
})

test('looking up a build scans sessions once and keeps the order’s full attempt history', () => {
  const orders = workOrders.slice(0, 3)
  const order = orders[2]!
  const first = { ...workAttempts[0]!, order: order.id }
  const retry = { ...first, id: 'retry', session: 'retry', n: 2 }
  let reads = 0
  const attempts = [first, { ...first, id: 'other', order: orders[1]!.id, session: 'other' }, retry].map(attempt => ({
    ...attempt,
    get session() {
      reads++
      return attempt.session
    },
  }))
  const build = buildOf({ orders, attempts }, 'retry')
  assert.equal(build?.order, order)
  assert.deepEqual(build?.attempts, [attempts[0], attempts[2]])
  assert.ok(reads <= attempts.length)
  reads = 0
  assert.equal(buildOf({ orders, attempts }, 'chat'), null)
  assert.ok(reads <= attempts.length)
  assert.equal(buildOf({ orders: [], attempts }, 'retry'), null)
})
