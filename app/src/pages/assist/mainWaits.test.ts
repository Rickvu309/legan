import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, RunState } from '../../../../shared/index.ts'
import { mainWaits } from './mainWaits.ts'

const says = (fromMain: AgentSession['fromMain'], state: RunState = 'running') =>
  mainWaits({ runs: [{ id: 'run', state }] as AgentSession['runs'], ...(fromMain !== undefined && { fromMain }) }).map(({ before, after }) => `${before}its main chat${after}`)

test('the chat of a sub-agent says how many messages of its main chat wait, and for what', () => {
  assert.deepEqual(says({ later: 1, next: 0 }), ['A message from its main chat waits until this work is done.'])
  assert.deepEqual(says({ later: 3, next: 0 }), ['3 messages from its main chat wait until this work is done.'])
  assert.deepEqual(says({ later: 0, next: 1 }), ['A message from its main chat waits for the next step.'])
  assert.deepEqual(says({ later: 0, next: 3 }), ['3 messages from its main chat wait for the next step.'])
  assert.deepEqual(says({ later: 2, next: 1 }), ['A message from its main chat waits for the next step.', '2 messages from its main chat wait until this work is done.'])
})

test('nothing is said when no message waits or the work has ended', () => {
  for (const none of [undefined, null, { later: 0, next: 0 }]) assert.deepEqual(says(none), [])
  for (const state of ['done', 'failed', 'stopped', 'lost', 'waiting_input'] as const) assert.deepEqual(says({ later: 1, next: 1 }, state), [])
  for (const state of ['queued', 'running', 'stopping'] as const) assert.equal(says({ later: 1, next: 0 }, state).length, 1)
})
