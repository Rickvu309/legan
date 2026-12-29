import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readableSources } from './own-sources.ts'

const addressOf = (agent: string) => ({ id: `at-${agent}`, agent, name: 'My address', kind: 'key', host: 'ai.example.com', model: null, rev: 1, problem: null })

test('an AI address reported for Grok Build is left out, and those for Claude Code and Codex are kept', () => {
  assert.deepEqual(readableSources(['claude', 'codex', 'grok'].map(addressOf))?.map(({ agent }) => agent), ['claude', 'codex'])
})
