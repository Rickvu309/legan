import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunView } from '../runs/index.ts'
import { untilItStarts } from './reply.ts'

const says = (agent: string, mode: string) => untilItStarts({ state: 'queued', queuedCause: 'agent_not_ready', mode, agent } as RunView)?.split(' is not ready')[0]

test('a message that waits names its agent, also one that is not listed', () => {
  for (const mode of ['work', 'outside']) assert.deepEqual(['claude', 'codex', 'third'].map(agent => says(agent, mode)), ['Claude Code', 'Codex', 'third'], mode)
})
