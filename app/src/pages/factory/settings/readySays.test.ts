import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../../shared/index.ts'
import { readySays } from './readySays.ts'

test('Claude Code is ready for chats and work orders, and Codex for work orders', () => {
  assert.deepEqual([readySays('claude', true), readySays('claude', false)], ['Ready for chats and work orders.', 'Ready for chats.'])
  assert.deepEqual([readySays('codex', true), readySays('codex', false)], ['Ready for work orders.', ''])
})

test('an agent that takes no chats and no work orders says so, and names the ones that do', () => {
  for (const builds of [true, false]) assert.equal(readySays('another' as AgentId, builds), 'Doesn’t work in the Factory yet. Use Claude Code or Codex.')
})
