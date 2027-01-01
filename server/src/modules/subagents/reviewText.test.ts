import assert from 'node:assert/strict'
import { test } from 'node:test'
import { namedText } from './text.ts'

const writtenBy = { by: 'connection', agent: { id: 'grant-helper', name: 'Helper' } } as const

test('probe: another chat hears that a connected agent wrote it', () => {
  const last = { runId: 'r', message: 'The third', answer: 'Done', writer: writtenBy, quotes: false, state: 'done', agent: 'claude', reason: null, resetsAt: null }
  const { text } = namedText({ last, earlier: null } as unknown as Parameters<typeof namedText>[0], () => 'Claude Code')
  assert.doesNotMatch(text, /Legan itself/)
})
