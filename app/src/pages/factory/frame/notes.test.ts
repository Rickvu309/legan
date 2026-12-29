import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../../../lib/store.ts'
import { notesOf } from './notes.ts'

const state = {
  inbox: [
    { id: 'build-a', session: 'build-of-a' }, { id: 'build-b', session: 'build-of-b' }, { id: 'chat-a', session: 'chat-of-a' }, { id: 'chat-b', session: 'chat-of-b' },
    { id: 'issue', session: 'chat-of-a', issue: 'LEG-1' }, { id: 'archived', session: 'build-of-a', archived: true }, { id: 'unknown', session: 'gone' },
  ],
  workOrders: [{ id: 'w1', key: 'WO-1', project: 'a' }, { id: 'w2', key: 'WO-2', project: 'b' }],
  workAttempts: [{ order: 'w1', session: 'build-of-a' }, { order: 'w2', session: 'build-of-b' }],
  agentSessions: [{ id: 'chat-of-a', project: 'a' }, { id: 'chat-of-b', project: 'b' }],
} as unknown as AppState

const found = (project: string) => notesOf(state, project).map(({ note, to }) => [note.id, to])

test('the bell of a project shows its own news only, of work orders as of chats', () => {
  assert.deepEqual(found('a'), [['build-a', '/work-order/WO-1'], ['chat-a', '/factory/a/agents/chat-of-a']])
  assert.deepEqual(found('b'), [['build-b', '/work-order/WO-2'], ['chat-b', '/factory/b/agents/chat-of-b']])
  assert.deepEqual(notesOf({ ...state, workAttempts: undefined, workOrders: undefined }, 'a').map(({ note }) => note.id), ['chat-a'])
})
