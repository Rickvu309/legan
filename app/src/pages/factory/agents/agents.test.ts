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
  proposals: [], suggestions: [], testCases: [], testRuns: [], testResults: [], feedback: [], themes: [], sessions: [], chats: [], documents: [], ...changes,
})
const session = (id: string, state: AgentSession['runs'][number]['state'], last: AgentSession['activities'][number]['type']): AgentSession => ({
  id, issue: null, document: null, project: 'invoices', title: id, agent: 'claude', createdAt: '2027-01-02T00:00:00Z', plan: null, sessionId: null,
  runs: [{ id: `${id}-r`, state, startedAt: '2027-01-02T00:00:00Z', agent: 'claude' }], activities: [{ id: `${id}-a`, at: '2027-01-02T00:00:00Z', type: last, body: 'x' }],
})

test('a build that asks comes first, and one that waits for a computer is listed but not counted as running', () => {
  const { waiting, working, running } = agentLists(facts())
  assert.deepEqual(waiting.map(one => [one.key, one.to]), [['WO-13', '/factory/invoices/agents/wo-wor-13']])
  assert.deepEqual(working.map(one => one.key).toSorted(), ['WO-12', 'WO-16', 'WO-9'])
  assert.equal(running, 2)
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
