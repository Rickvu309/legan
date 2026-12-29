import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, Computer, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, agentChoice, demoComputer, workTarget } from '../../lib/agent/computer.ts'
import { choiceOn } from './modelChoice.ts'
import { modelRows, onComputer, runModel } from './runModel.ts'

const TWO: readonly AgentId[] = ['claude', 'codex']
const HAS: readonly (readonly AgentId[])[] = [TWO, ['claude'], ['codex'], []]
const desk = (ids: readonly AgentId[]): Computer => ({
  id: 'desk', name: 'Desk', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: ids.map(id => ({ id, name: AGENTS[id].label, version: AGENTS[id].version, model: null })),
})

test('with a computer that reports only Claude Code and Codex, no menu lists a third agent and no work takes one', () => {
  for (const usual of TWO) for (const ids of HAS) {
    const saved: ThisComputer = { ...demoComputer(), agents: {}, enabled: {}, models: {}, machine: 'desk', agent: usual }
    const found = workTarget(saved, [desk(ids)])
    const { target, agentIds } = found
    const what = `${usual} on ${ids.join()}`
    assert.deepEqual(agentIds, ids, what)
    const menu = choiceOn(found, null)
    const taken = [menu.agent, runModel({ target, agentIds }).agent, onComputer(agentIds, { agent: usual, model: null }).agent, agentChoice(target, null)?.agent ?? usual]
    assert.deepEqual(taken, Array(4).fill(ids.includes(usual) ? usual : ids[0] ?? usual), what)
    assert.doesNotMatch(JSON.stringify([menu.usual, menu.runs, menu.agentIds.map(id => [AGENTS[id].label, modelRows(target, id, menu.runsWith, menu.runs)])]), /grok/i, what)
  }
})
