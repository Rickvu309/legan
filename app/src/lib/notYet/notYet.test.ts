import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENT_IDS, AGENTS, can, holdsOutside, mayPick } from '../agent/computer.ts'
import { NOT_YET, notYet, type Missing } from './notYet.ts'

const GROK: AgentId = 'grok'
const missing = Object.keys(NOT_YET) as Missing[]

const does = (id: AgentId, ability: Missing) => ability === 'outsideText' ? holdsOutside(id) : can(id, ability)

test('an agent that can do something has no sentence about it, and one that can’t says who can', () => {
  for (const agent of AGENT_IDS) {
    for (const ability of missing) {
      const text = notYet(agent, ability)
      assert.equal(text === null, does(agent, ability), `${agent} ${ability}`)
      if (text === null) continue
      assert.ok(text.startsWith(`${AGENTS[agent].label} can’t `), text)
      for (const other of AGENT_IDS) if (other !== agent) assert.equal(text.includes(AGENTS[other].label), mayPick(other, ability) && does(other, ability), text)
    }
  }
})

test('what Grok Build doesn’t do yet is one plain sentence and the agents to choose', () => {
  assert.equal(notYet(GROK, 'factoryChat'), 'Grok Build can’t answer in the Factory’s chat yet. Choose Claude Code.')
  assert.equal(notYet(GROK, 'outsideText'), 'Grok Build can’t work with a file or text from someone else yet. Choose Claude Code.')
  assert.equal(notYet(GROK, 'builds'), 'Grok Build can’t build work orders yet. Choose Claude Code or Codex.')
})

test('an agent that only a person may choose is never offered', () => {
  const other = 'made-up' as AgentId
  assert.equal(notYet(other, 'builds'), 'Another agent can’t build work orders yet. Choose Claude Code or Codex.')
  for (const agent of [...AGENT_IDS, other]) for (const ability of missing) assert.doesNotMatch(notYet(agent, ability)?.split('. ')[1] ?? '', /Grok/)
})
