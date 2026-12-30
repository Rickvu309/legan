import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS, AGENTS } from './platform/agents/agentList.ts'
import { LATEST_RUNNER_VERSION } from './modules/machines/index.ts'
import { toolsGapAt } from './platform/holders/toolsGap.ts'

const RUNNER = new URL('../../runner/agents.mjs', import.meta.url).href
const { AGENTS: RUNNERS } = await import(RUNNER) as { AGENTS: Record<string, { tools(given: object, at: object): { off?: string } }> }
const GIVEN = { allow: ['mcp__legan__find_chats'], url: 'https://legan.example/api/runs/tools', key: 'made-up' }
const SYSTEMS = { linux: 'Ubuntu 24.04', darwin: 'macOS 15', win32: 'Windows 11' }

for (const agent of AGENT_IDS) test(`Legan and its program on the computer agree on where ${AGENTS[agent].name} gets the tools`, () => {
  const version = AGENTS[agent].toolsFrom?.agent ?? '99.0.0'
  for (const [system, os] of Object.entries(SYSTEMS)) {
    const given = !RUNNERS[agent]?.tools(GIVEN, { servers: [], system, env: {} }).off
    assert.equal(toolsGapAt(agent, { os, runnerVersion: LATEST_RUNNER_VERSION, version }) === null, given, system)
  }
})
