import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunView } from '../runs/index.ts'
import { untilItStarts } from './reply.ts'

const waiting = (mode: 'work' | 'outside') => untilItStarts({ state: 'queued', queuedCause: 'agent_not_ready', queuedReason: null, mode, agent: 'grok' as string } as RunView)

test('a reply about work that waits for Grok Build names Grok Build', () => {
  assert.match(waiting('work') ?? '', /^Grok Build is not ready on any online computer/)
  assert.doesNotMatch(waiting('work') ?? '', /undefined/)
})

test('a reply never says that only Grok Build may do work with text from someone else', () => {
  assert.doesNotMatch(waiting('outside') ?? '', /undefined|Only Grok Build/)
})
