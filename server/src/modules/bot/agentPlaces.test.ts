import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readiness } from './computers.ts'

const on = (...agents: string[]) => [{ name: 'Laptop', os: 'Ubuntu 24.04', status: 'online' as const, lastSeenAt: null, pausedAt: null, agents: agents.map(id => ({ id, name: id, version: '99.0.0', model: null })) }]
const is = (...agents: string[]) => readiness(on(...agents), false).is

test('the Bot answers with Claude Code, says so to a person who has another listed agent, and waits for a person with none', () => {
  assert.deepEqual([is('claude'), is('codex'), is(), is('third')], ['ready', 'codex_only', 'off', 'off'])
  assert.deepEqual([is('codex', 'claude'), is('third', 'codex'), is('third', 'claude')], ['ready', 'codex_only', 'ready'])
})
