import assert from 'node:assert/strict'
import test from 'node:test'
import { modelRan, runModel, touched, pickFor } from './runModel.ts'
import { AGENTS, modelsOf } from '../../lib/agent/computer.ts'
import type { AgentId, SessionRun } from '../../../../shared/index.ts'

type Input = Parameters<typeof runModel>[0]
type Picked = { agent?: AgentId; model?: string }
type TestSession = { id: string; agent: AgentId; model?: string; activities: never[]; runs: Pick<SessionRun, 'id' | 'agent' | 'startedAt' | 'model'>[] }

const target: Input['target'] = { agent: 'claude', models: { claude: 'sonnet' }, agents: { codex: { version: '0.177.3', state: 'ready', models: ['gpt-6.3-astra', 'gpt-6.2-sol'] } } }
const both: AgentId[] = ['claude', 'codex']
const session = (fields: Picked = {}, run: Picked = {}): TestSession => ({ id: 's1', agent: 'claude', runs: [{ id: 'r1', agent: 'claude', startedAt: '2026-12-18T10:00:00Z', ...run }], activities: [], ...fields })

test('with nothing chosen, the computer default model is used', () => {
  assert.deepEqual(runModel({ target, agentIds: both }), { agent: 'claude', model: 'sonnet', from: 'computer' })
})

test('the Work composer pick is the default when the item has no runs', () => {
  assert.deepEqual(runModel({ target, agentIds: both, pick: { agent: 'claude', model: 'haiku' } }), { agent: 'claude', model: 'haiku', from: 'work' })
  assert.deepEqual(runModel({ target, agentIds: both, pick: { agent: 'codex', model: null } }), { agent: 'codex', model: 'default', from: 'work', usualModel: true })
  assert.deepEqual(touched(runModel({ target, agentIds: both, pick: { agent: 'claude', model: 'haiku', usualModel: true } })), { agent: 'claude', model: 'haiku', usualModel: true })
  assert.deepEqual(touched(runModel({ target, agentIds: both, pick: { agent: 'claude', model: 'haiku' } })), { agent: 'claude', model: 'haiku' })
})

test("an issue's runs decide over the Work pick", () => {
  const issueSession = session({ model: 'opus' })
  assert.deepEqual(runModel({ target, agentIds: both, issue: { id: 'ADV-1' }, issueSession, pick: { agent: 'claude', model: 'haiku' } }), { agent: 'claude', model: 'opus', from: 'issue' })
})

test("an issue shows the model that was asked for when the one its last run reported is not known", () => {
  const issueSession = session({}, { model: 'a-name-legan-does-not-know' })
  assert.deepEqual(runModel({ target, agentIds: both, issue: { id: 'ADV-1' }, issueSession, record: { requestedModel: 'haiku' } }), { agent: 'claude', model: 'haiku', from: 'issue' })
  assert.equal(runModel({ target, agentIds: both, issue: { id: 'ADV-1' }, issueSession: session({ model: 'opus' }, { model: 'haiku' }), record: { requestedModel: 'haiku' } }).model, 'opus')
})

test("an issue's build pick made after its last run wins, an older one does not", () => {
  const issueSession = session({}, { model: 'claude-opus-4' })
  const newer = { id: 'ADV-1', build: { agent: 'claude', model: 'haiku', at: '2026-12-18T11:00:00Z' } }
  const older = { id: 'ADV-1', build: { agent: 'claude', model: 'haiku', at: '2026-12-18T09:00:00Z' } }
  assert.equal(runModel({ target, agentIds: both, issue: newer, issueSession }).model, 'haiku')
  assert.equal(runModel({ target, agentIds: both, issue: older, issueSession }).model, 'opus')
})

test('a conversation keeps its own model, then its run, then what was asked', () => {
  assert.equal(runModel({ target, agentIds: both, session: session({ model: 'haiku' }, { model: 'opus' }) }).model, 'haiku')
  assert.equal(runModel({ target, agentIds: both, session: session({}, { model: 'claude-opus-4-1' }) }).model, 'opus')
  assert.equal(runModel({ target, agentIds: both, session: session(), record: { requestedModel: 'haiku' } }).model, 'haiku')
  assert.deepEqual(runModel({ target, agentIds: both, session: session() }), { agent: 'claude', model: 'sonnet', from: 'session' })
})

const THROUGH_HUB = { kind: 'chat', source: 'claude/hub/desk', label: 'the hub on Desktop', reason: 'your_setting', computer: 'same_source' } as const

test('a conversation through a hub names a model only when a person chose one', () => {
  const ran = session({}, { model: 'claude-sonnet-5-6' })
  const goesOn: Input['target'] = { ...target, models: {}, agents: { ...target!.agents, claude: { version: '2.1.347', state: 'ready', model: null } } }
  const model = (requestedModel: string | null, one = ran) => runModel({ target: goesOn, agentIds: both, session: one, record: { requestedModel, choice: THROUGH_HUB } }).model
  assert.deepEqual([model(null), model('sonnet'), model(null, { ...ran, model: 'opus' })], [null, 'sonnet', 'opus'])
  assert.equal(runModel({ target: goesOn, agentIds: both, issue: { id: 'LEG-1' }, issueSession: ran, record: { requestedModel: null, choice: THROUGH_HUB } }).model, null)
  assert.equal(runModel({ target, agentIds: both, session: ran, record: { requestedModel: null, choice: { ...THROUGH_HUB, source: 'claude/mark/one' } } }).model, 'sonnet')
})

test('a conversation that ran through a hub and goes on with the own account names the model set on the computer, not the one the hub used', () => {
  const ran = session({}, { model: 'claude-opus-5-6' })
  assert.equal(runModel({ target, agentIds: both, session: ran, record: { requestedModel: null, choice: THROUGH_HUB } }).model, 'sonnet')
})

test('a job names the model that answered, also a hub’s own, and none when the hub had no account for it', () => {
  const through = { requestedModel: null, choice: THROUGH_HUB }
  assert.equal(modelRan({ model: 'claude-sonnet-5-6' }, through), 'Claude Sonnet')
  assert.equal(modelRan({ model: 'qwen3:30b' }, through), 'qwen3:30b')
  assert.equal(modelRan({ model: 'claude-sonnet-5-6', reason: 'hub_no_account' }, through), null)
  assert.equal(modelRan({ model: 'claude-sonnet-5-6', reason: 'hub_no_account' }, { ...through, requestedModel: 'sonnet' }), 'Claude Sonnet')
  assert.deepEqual([modelRan({ model: 'qwen3:30b' }, null), modelRan({}, through), modelRan(null, null)], [null, null, null])
})

test('a picked agent stays when it is not ready, and only work without a pick goes to the ready one', () => {
  assert.deepEqual(runModel({ target, agentIds: ['codex'], pick: { agent: 'claude', model: 'opus' } }), { agent: 'claude', model: 'opus', from: 'work' })
  assert.deepEqual(runModel({ target, agentIds: ['codex'] }), { agent: 'codex', model: 'default', from: 'computer' })
})

test('a recorded model id matches its own model, longest name first, as the model names do', () => {
  const codex = (s: string) => runModel({ target, agentIds: both, session: { ...session({ agent: 'codex' }, { agent: 'codex', model: s }) } }).model
  assert.equal(codex('gpt-6.2-sol-2026-11'), 'gpt-6.2-sol')
  assert.equal(codex('gpt-6.3-astra'), 'gpt-6.3-astra')
  assert.equal(runModel({ target, agentIds: both, session: session({ model: 'Claude Haiku' }) }).model, 'haiku')
})

test('Codex offers its own default first, then only the models the computer reports', () => {
  assert.deepEqual(modelsOf(target, 'codex').map(m => [m.value, m.label]), [['default', 'Codex default'], ['gpt-6.3-astra', 'GPT-6.3 Astra'], ['gpt-6.2-sol', 'GPT-6.2 Sol']])
  assert.deepEqual(modelsOf({}, 'codex').map(m => m.value), ['default'], 'a runner that reports no models')
  assert.deepEqual(modelsOf(target, 'claude'), AGENTS.claude.models)
})

test('a saved Codex model the computer does not offer falls back to Codex’s own default, everywhere a choice is kept', () => {
  const refused = 'gpt-5-codex'
  const saved = { ...target, agent: 'codex' as const, models: { codex: refused } }
  const at = '2026-12-18T11:00:00Z'
  assert.equal(runModel({ target: saved, agentIds: both }).model, 'default')
  assert.equal(runModel({ target: saved, agentIds: both, pick: { agent: 'codex', model: refused } }).model, 'default')
  assert.equal(runModel({ target: saved, agentIds: both, issue: { id: 'ADV-1', build: { agent: 'codex', model: refused, at } } }).model, 'default')
  assert.equal(runModel({ target: saved, agentIds: both, session: session({ agent: 'codex', model: refused }, { agent: 'codex', model: 'default' }) }).model, 'default')
})

test('a person who picked Codex default keeps it over the model saved in settings', () => {
  const saved = { ...target, models: { codex: 'gpt-6.2-sol' } }
  assert.equal(runModel({ target: saved, agentIds: both, session: session({ agent: 'codex', model: 'default' }, { agent: 'codex' }) }).model, 'default')
  assert.equal(runModel({ target: saved, agentIds: ['codex'] }).model, 'gpt-6.2-sol')
})

test('only what the person changed for this work counts as touched', () => {
  const issueSession = session({}, { model: 'claude-opus-4' })
  const build = (at: string) => ({ id: 'ADV-1', build: { agent: 'claude', model: 'haiku', at } })
  assert.equal(touched(runModel({ target, agentIds: both })), null)
  assert.deepEqual(touched(runModel({ target, agentIds: both, pick: { agent: 'claude', model: 'sonnet' } })), { agent: 'claude', model: 'sonnet' })
  assert.deepEqual(touched(runModel({ target, agentIds: ['codex'], pick: { agent: 'claude', model: 'opus' } })), { agent: 'claude', model: 'opus' })
  assert.equal(touched(runModel({ target, agentIds: ['codex'] })), null)
  assert.equal(touched(runModel({ target, agentIds: both, issue: { id: 'ADV-1' }, issueSession })), null)
  assert.equal(touched(runModel({ target, agentIds: both, issue: build('2026-12-18T09:00:00Z'), issueSession })), null)
  assert.deepEqual(touched(runModel({ target, agentIds: both, issue: build('2026-12-18T11:00:00Z'), issueSession })), { agent: 'claude', model: 'haiku' })
})

test('the question before sending carries the same choice as the start, and none when a conversation already has its program', () => {
  const at = '2026-12-18T11:00:00Z'
  const issueSession = session({ agent: 'claude' }, { agent: 'claude' })
  const build = (agent: string, when = at) => ({ id: 'ADV-1', build: { agent, model: 'm', at: when } })
  assert.equal(pickFor({}), null)
  assert.deepEqual(pickFor({ pick: { agent: 'codex', model: null, machine: 'laptop' } }), { agent: 'codex', model: null, machine: 'laptop' })
  assert.deepEqual(pickFor({ issue: build('codex'), pick: { agent: 'claude', model: null } }), { agent: 'codex', model: 'm' })
  assert.deepEqual(pickFor({ issue: build('codex'), issueSession }), { agent: 'codex', model: 'm' })
  assert.equal(pickFor({ issue: build('claude'), issueSession }), null)
  assert.equal(pickFor({ issue: build('codex', '2020-01-01T00:00:00Z'), issueSession }), null)
})
