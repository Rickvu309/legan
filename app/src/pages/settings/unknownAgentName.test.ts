import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, Computer, ThisComputer } from '../../../../shared/index.ts'
import { arrives } from '../../lib/remote/testing/arrives.test.ts'
import { getState, startStore } from '../../lib/store.ts'
import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import { AGENTS, AGENT_IDS, agentChoice, agentOf, isEnabled, modelName, modelOf, modelsOf, said, workTarget } from '../../lib/agent/computer.ts'

const QUILL = 'quill' as AgentId
const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }],
}
const setting = (agent: AgentId): ThisComputer => ({ status: 'online', name: null, os: null, worker: null, agent, agents: {}, enabled: {}, models: {} })

test('an agent the page doesn’t know has a name for any id, and the known ones keep theirs', () => {
  startStore([])
  for (const id of ['quill', 'constructor', 'toString', '__proto__', 'hasOwnProperty', '']) {
    assert.equal(AGENTS[id as AgentId].label, 'Another agent', id)
    assert.equal(AGENT_NAME[id as AgentId], 'Another agent', id)
    assert.deepEqual(AGENTS[id as AgentId].models, [], id)
  }
  assert.deepEqual(AGENT_IDS, ['claude', 'codex', 'grok'])
  assert.deepEqual(AGENT_IDS.map(id => [AGENTS[id].label, AGENT_NAME[id]]), [['Claude Code', 'Claude Code'], ['Codex', 'Codex'], ['Grok Build', 'Grok Build']])
})

test('a sentence without the agent’s name says another agent in small letters', () => {
  for (const [before, after] of [
    ['Running with Another agent.', 'Running with another agent.'],
    ['Another agent isn’t installed on Studio Mac.', 'Another agent isn’t installed on Studio Mac.'],
    ['The Another agent sign-in on Studio Mac has expired.', 'Another agent’s sign-in on Studio Mac has expired.'],
    ['Studio Mac is too old to lend its Another agent account to a build.', 'Studio Mac is too old to lend another agent’s account to a build.'],
    ['Another agent default', 'Another agent’s default'],
    ['The Quill sign-in on Studio Mac has expired.', 'The Quill sign-in on Studio Mac has expired.'],
  ] as const) assert.equal(said(before), after)
})

test('an id that every object has is no answer about a computer', () => {
  for (const id of ['constructor', 'toString', '__proto__'] as unknown as AgentId[]) {
    assert.deepEqual(agentOf({ agents: {} }, id), { version: null, state: 'unknown' })
    assert.equal(isEnabled({ enabled: {} }, id), true)
    assert.deepEqual(modelsOf({ agents: {} }, id), [])
    assert.deepEqual(modelOf({ agents: {}, models: {} }, id), { value: 'default', label: 'Another agent’s default', description: 'Used until you pick one.' })
    assert.equal(agentChoice({ ...setting('claude'), agents: {} }, id), null)
  }
})

test('an agent the page doesn’t know is called by the name its computer sent', async () => {
  const seen = (name: string): Computer => ({ ...LAPTOP, agents: [...LAPTOP.agents, { id: 'quill', name, version: '1.0.0', model: null }] })
  const records = (computer: Computer) => [{ collection: 'computers', id: computer.id, data: computer }]
  for (const [name, says, usual] of [['Quill', 'Quill', 'Quill default'], ['', 'Another agent', 'Another agent’s default']] as const) await arrives({ before: records(LAPTOP), now: records(seen(name)) }, how => {
    assert.deepEqual([AGENTS[QUILL].label, AGENT_NAME[QUILL]], [says, says], how)
    assert.equal(modelName('default', QUILL), usual, how)
    assert.deepEqual(Object.keys(workTarget(setting('claude'), getState().computers).target.agents), ['claude', 'codex', 'grok'], how)
  })
})

test('a saved choice of an agent the page doesn’t know stays, and a person can’t choose that agent anew', async () => {
  const reports = { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'quill', name: 'Quill', version: '1.0.0', model: null }] }
  const records = (computer: Computer, agent: AgentId) => [{ collection: 'computers', id: computer.id, data: computer }, { collection: 'storeValues', id: 'computer', data: { value: { agent, models: { claude: 'opus' } } } }]
  await arrives({ before: records(LAPTOP, 'claude'), now: records(reports, QUILL) }, how => {
    const { computer, computers } = getState()
    assert.equal(computer.agent, QUILL, how)
    assert.deepEqual(workTarget(computer, computers).agentIds, ['claude', QUILL], how)
    assert.deepEqual(workTarget(computer, computers).target.agent, QUILL, how)
    assert.deepEqual(workTarget({ ...computer, agent: 'claude' }, computers).agentIds, ['claude'], how)
    assert.deepEqual(modelsOf(workTarget(computer, computers).target, QUILL), [], how)
  })
})
