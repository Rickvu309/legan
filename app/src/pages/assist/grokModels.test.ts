import assert from 'node:assert/strict'
import test from 'node:test'
import type { Computer } from '../../../../shared/index.ts'
import { modelOf, modelsOf, recordAgents, workTarget } from '../../lib/agent/computer.ts'
import { modelStill } from './pick.ts'
import { modelRan, runModel } from './runModel.ts'

const STUDIO: Computer = {
  id: 'studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-18T03:29:00.000Z', runnerVersion: '0.2.1', updateAvailable: false,
  agents: [
    { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null },
    { id: 'codex', name: 'Codex', version: '0.177.3', model: null, models: ['gpt-6-luna'] },
    { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null, models: ['model-one', 'model-two'] },
  ],
}
const told = (models?: string[]): Computer => ({ ...STUDIO, agents: STUDIO.agents.map(({ models: _models, ...agent }) => ({ ...agent, ...(models && agent.id === 'grok' && { models }) })) })
const targetOn = (computer: Computer) => ({ agent: 'grok' as const, agents: recordAgents(computer) })
const values = (computer: Computer) => modelsOf(targetOn(computer), 'grok').map(({ value, label }) => [value, label])

test('Grok Build offers its own default first, then the models the computer reports, by the names it reports', () => {
  assert.deepEqual(values(STUDIO), [['default', 'Grok Build default'], ['model-one', 'model-one'], ['model-two', 'model-two']])
  assert.deepEqual(values(told()), [['default', 'Grok Build default']])
})

test('a computer with all three agents ready offers all three', () => {
  const setting = { status: 'online' as const, name: null, os: null, worker: null, agent: 'grok' as const, agents: {}, enabled: {}, models: {}, machine: 'studio' }
  assert.deepEqual(workTarget(setting, [STUDIO]).agentIds, ['claude', 'codex', 'grok'])
})

test('a saved model that Grok Build no longer reports falls back to its own default, not to the default of Codex', () => {
  const saved = { ...targetOn(STUDIO), models: { grok: 'model-gone' } }
  assert.equal(modelOf(saved, 'grok').label, 'Grok Build default')
  assert.deepEqual(runModel({ target: saved, agentIds: ['claude', 'codex', 'grok'] }), { agent: 'grok', model: 'default', from: 'computer' })
})

test('a model of Grok Build stays with Grok Build, also when a computer has not told its models', () => {
  assert.equal(modelStill(targetOn(STUDIO), 'grok', 'model-one'), 'model-one')
  assert.equal(modelStill(targetOn(STUDIO), 'grok', 'gpt-6-luna'), null)
  assert.equal(modelStill(targetOn(told()), 'grok', 'model-one'), 'model-one')
  assert.equal(modelStill(targetOn(told()), 'grok', 'haiku'), null)
  assert.equal(modelStill(targetOn(told(['model-one'])), 'codex', 'model-one'), null)
})

test('a job of Grok Build names the model that answered as the computer reported it', () => {
  assert.equal(modelRan({ agent: 'grok', model: 'model-one' }, null), 'model-one')
  assert.equal(modelRan({ agent: 'grok' }, null), null)
})
