import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setupAgent } from './testing/agent.ts'

test('a Factory chat gets the Factory’s tools at their own address, with their own key', async () => {
  const { tools } = await (await setupAgent()).start()
  assert.ok(tools)
  const { token, ...rest } = tools
  assert.deepEqual(rest, { path: '/api/factory/tools', allow: ['mcp__legan__read_record', 'mcp__legan__find_records', 'mcp__legan__suggest_text', 'mcp__legan__suggest_record', 'mcp__legan__take_back'] })
  assert.match(token, /^fact_[\w-]{43}$/)
})
