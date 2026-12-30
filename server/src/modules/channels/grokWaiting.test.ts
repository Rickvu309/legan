import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunView } from '../runs/index.ts'
import { whoMay } from '../runs/reach.ts'
import { untilItStarts } from './reply.ts'

const waiting = (mode: 'work' | 'outside') => untilItStarts({ state: 'queued', queuedCause: 'agent_not_ready', queuedReason: null, mode, agent: 'grok' as string } as RunView, whoMay('grok', agent => agent === 'claude'))

test('a reply about work that waits for Grok Build names Grok Build', () => {
  assert.match(waiting('work') ?? '', /^Grok Build is not ready on any online computer/)
  assert.doesNotMatch(waiting('work') ?? '', /undefined/)
})

test('a reply about work with text from someone else says that Grok Build can’t do it, and who can', () => {
  assert.equal(waiting('outside'), 'Grok Build is not ready on any online computer. Grok Build can’t do this work now, because it includes a file or text from someone else. Send it again with Claude Code.')
})
