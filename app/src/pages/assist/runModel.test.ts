import assert from 'node:assert/strict'
import test from 'node:test'
import { runModel } from './runModel.ts'
import type { AgentId, SessionRun } from '../../../../shared/index.ts'

type Input = Parameters<typeof runModel>[0]
type Picked = { agent?: AgentId; model?: string }
type TestSession = { id: string; agent: AgentId; model?: string; activities: never[]; runs: Pick<SessionRun, 'id' | 'agent' | 'startedAt' | 'model'>[] }

const target: Input['target'] = { agent: 'claude', models: { claude: 'sonnet' }, agents: {} }
const both: AgentId[] = ['claude', 'codex']
const session = (fields: Picked = {}, run: Picked = {}): TestSession => ({ id: 's1', agent: 'claude', runs: [{ id: 'r1', agent: 'claude', startedAt: '2026-12-18T10:00:00Z', ...run }], activities: [], ...fields })

test('with nothing chosen, the computer default model is used', () => {
  assert.deepEqual(runModel({ target, agentIds: both }), { agent: 'claude', model: 'sonnet', from: 'computer' })
})

test('the Work composer pick is the default when the item has no runs', () => {
  assert.deepEqual(runModel({ target, agentIds: both, pick: { agent: 'claude', model: 'haiku' } }), { agent: 'claude', model: 'haiku', from: 'work' })
  assert.deepEqual(runModel({ target, agentIds: both, pick: { agent: 'codex', model: null } }), { agent: 'codex', model: null, from: 'work' })
})

test("an issue's runs decide over the Work pick", () => {
  const issueSession = session({ model: 'opus' })
  assert.deepEqual(runModel({ target, agentIds: both, issue: { id: 'MKT-1' }, issueSession, pick: { agent: 'claude', model: 'haiku' } }), { agent: 'claude', model: 'opus', from: 'issue' })
})

test("an issue's build pick made after its last run wins, an older one does not", () => {
  const issueSession = session({}, { model: 'claude-opus-4' })
  const newer = { id: 'MKT-1', build: { agent: 'claude', model: 'haiku', at: '2026-12-18T11:00:00Z' } }
  const older = { id: 'MKT-1', build: { agent: 'claude', model: 'haiku', at: '2026-12-18T09:00:00Z' } }
  assert.equal(runModel({ target, agentIds: both, issue: newer, issueSession }).model, 'haiku')
  assert.equal(runModel({ target, agentIds: both, issue: older, issueSession }).model, 'opus')
})

test('a conversation keeps its own model, then its run, then what was asked', () => {
  assert.equal(runModel({ target, agentIds: both, session: session({ model: 'haiku' }, { model: 'opus' }) }).model, 'haiku')
  assert.equal(runModel({ target, agentIds: both, session: session({}, { model: 'claude-opus-4-1' }) }).model, 'opus')
  assert.equal(runModel({ target, agentIds: both, session: session(), record: { requestedModel: 'haiku' } }).model, 'haiku')
  assert.deepEqual(runModel({ target, agentIds: both, session: session() }), { agent: 'claude', model: 'sonnet', from: 'session' })
})

test('an agent that is not ready falls back to the ready one', () => {
  assert.deepEqual(runModel({ target, agentIds: ['codex'], pick: { agent: 'claude', model: 'opus' } }), { agent: 'codex', model: null, from: 'work' })
})

test('a recorded model id matches its own model, longest name first, as the model names do', () => {
  const codex = (s: string) => runModel({ target, agentIds: both, session: { ...session({ agent: 'codex' }, { agent: 'codex', model: s }) } }).model
  assert.equal(codex('gpt-5-codex-mini-2025-11'), 'gpt-5-codex-mini')
  assert.equal(codex('gpt-5-codex-2025-11'), 'gpt-5-codex')
  assert.equal(runModel({ target, agentIds: both, session: session({ model: 'Claude Haiku' }) }).model, 'haiku')
})
