import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { readiness } from './computers.ts'

const on = (...agents: string[]) => [{ name: 'Laptop', os: 'Ubuntu 24.04', status: 'online' as const, lastSeenAt: null, pausedAt: null, agents: agents.map(id => ({ id, name: id, version: '99.0.0', model: null })) }]
const is = (...agents: string[]) => readiness(on(...agents), false).is

test('the Bot answers with Claude Code, says so to a person who has another listed agent, and waits for a person with none', () => {
  assert.deepEqual([is('claude'), is('codex'), is(), is('third')], ['ready', 'other_only', 'off', 'off'])
  assert.deepEqual([is('codex', 'claude'), is('third', 'codex'), is('third', 'claude')], ['ready', 'other_only', 'ready'])
})

test('a person whose only agent works on documents and nothing else hears the same as with Codex', t => {
  const abilities = { ...AGENTS.codex.can }
  t.after(() => Object.assign(AGENTS.codex.can, abilities))
  Object.assign(AGENTS.codex.can, Object.fromEntries(Object.keys(abilities).map(ability => [ability, ability === 'documents'])))
  assert.equal(is('codex'), 'other_only')
})

test('the Bot does not take an agent that a person has to choose for its conversation', t => {
  const abilities = { ...AGENTS.codex.can }
  t.after(() => { Object.assign(AGENTS.claude, { byChoice: false }); Object.assign(AGENTS.codex.can, abilities) })
  Object.assign(AGENTS.claude, { byChoice: true })
  Object.assign(AGENTS.codex.can, { botConversation: true })
  assert.equal(is('claude'), 'other_only')
})
