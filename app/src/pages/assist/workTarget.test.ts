import assert from 'node:assert/strict'
import test from 'node:test'
import { demoComputer, workTarget } from '../../lib/agent/computer.ts'
import type { Computer, ThisComputer } from '../../../../shared/index.ts'

const settings = (c: Partial<ThisComputer>) => c as ThisComputer
const claudeOnly = { id: 'mach_1', name: 'Studio Mac', status: 'online', agents: [{ id: 'claude', version: '2.1.4', model: 'sonnet' }] } as Computer

test('a synced computer offers only the agents it reports ready', () => {
  const { chosen, target, agentIds } = workTarget(settings({ agent: 'codex', enabled: { claude: true, codex: true } }), [claudeOnly])
  assert.equal(chosen!.id, 'mach_1')
  assert.deepEqual(agentIds, ['claude'])
  assert.equal(target.agents.claude!.model, 'sonnet')
})

test('an agent with a problem or switched off is not offered', () => {
  const record = { ...claudeOnly, agents: [...claudeOnly.agents, { id: 'codex', version: '0.71.0', problem: 'signed_out' }] } as Computer
  assert.deepEqual(workTarget(settings({ enabled: { claude: true, codex: true } }), [record]).agentIds, ['claude'])
  assert.deepEqual(workTarget(settings({ enabled: { claude: false } }), [claudeOnly]).agentIds, [])
})

test('no computer offers no agent', () => {
  assert.deepEqual(workTarget(settings({}), []).agentIds, [])
})

test('the demo computer, not synced, still offers both agents', () => {
  const { synced, agentIds } = workTarget(demoComputer(), undefined)
  assert.equal(synced, false)
  assert.deepEqual(agentIds, ['claude', 'codex'])
})
