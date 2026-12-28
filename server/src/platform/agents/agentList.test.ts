import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS, can, isAgent, listed, nameOf } from './agentList.ts'

test('the list names Claude Code and Codex, in this order', () => {
  assert.deepEqual(AGENT_IDS, ['claude', 'codex'])
  assert.deepEqual(AGENT_IDS.map(nameOf), ['Claude Code', 'Codex'])
})

test('Codex lacks what only Claude Code can do', () => {
  const abilities = Object.keys(AGENTS.claude.can) as (keyof typeof AGENTS.claude.can)[]
  assert.deepEqual(abilities.filter(ability => !can('claude', ability)), [])
  assert.deepEqual(abilities.filter(ability => !can('codex', ability)), ['slideTools', 'outsideText', 'hub', 'buildsWithoutCommands', 'agentTests', 'factoryChat', 'botConversation'])
})

test('an agent that is missing or not on the list can do nothing', () => {
  for (const agent of [null, undefined, '', 'third', 'Claude', 'constructor', 'toString', '__proto__']) {
    assert.equal(isAgent(agent), false, String(agent))
    assert.equal(listed(agent), null, String(agent))
    for (const ability of Object.keys(AGENTS.claude.can) as (keyof typeof AGENTS.claude.can)[]) assert.equal(can(agent, ability), false, `${String(agent)} ${ability}`)
  }
  assert.equal(nameOf('third'), 'third')
})
