import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS } from '../agents/agentList.ts'
import { toolsGapAt } from './toolsGap.ts'

const LINUX = { os: 'Ubuntu 24.04', runnerVersion: '99.0.0', version: '99.0.0' }

test('every agent on the list says from which versions and systems it gets Legan’s tools, or that it gets none', () => {
  for (const agent of AGENT_IDS) {
    const from = AGENTS[agent].toolsFrom
    if (!from) {
      assert.deepEqual(toolsGapAt(agent, LINUX), { needs: 'other_agent' }, agent)
      continue
    }
    assert.equal(toolsGapAt(agent, { ...LINUX, runnerVersion: from.legan, version: from.agent }), null, agent)
    assert.deepEqual(toolsGapAt(agent, { ...LINUX, runnerVersion: '0.2.1' }), { needs: 'legan', version: from.legan }, agent)
    for (const version of ['0.0.1', null]) assert.deepEqual(toolsGapAt(agent, { ...LINUX, version }), { needs: 'agent', version: from.agent, has: version }, agent)
    assert.notEqual(AGENTS[agent].toolPrefix, null, agent)
  }
})

test('Codex gets no tools on Windows, and an unknown computer or agent gets none', () => {
  assert.deepEqual(toolsGapAt('codex', { ...LINUX, os: 'Windows 11' }), { needs: 'system', has: 'Windows', systems: ['Linux', 'macOS'] })
  assert.equal(toolsGapAt('claude', { ...LINUX, os: 'Windows 11' }), null)
  assert.equal(toolsGapAt('claude', { ...LINUX, os: null })?.needs, 'system')
  assert.deepEqual(toolsGapAt('someone', LINUX), { needs: 'other_agent' })
})

const RUNNER = new URL('../../../../runner/agents.mjs', import.meta.url).href
const { AGENTS: RUNNERS } = await import(RUNNER) as { AGENTS: Record<string, { tools(given: object, at: object): { off?: string } }> }
const GIVEN = { allow: ['mcp__legan__find_chats'], url: 'https://legan.example/api/runs/tools', key: 'made-up' }

test('Legan and its program on the computer agree on which systems an agent gets the tools', () => {
  for (const agent of AGENT_IDS) for (const [system, os] of [['linux', 'Ubuntu 24.04'], ['darwin', 'macOS 15'], ['win32', 'Windows 11']] as const) {
    const given = !RUNNERS[agent]?.tools(GIVEN, { servers: [], system, env: {} }).off
    assert.equal(toolsGapAt(agent, { ...LINUX, os }) === null, given, `${agent} on ${system}`)
  }
})
